import { createLut } from '@rullino/core';
import { describe, expect, it } from 'vitest';
import { addStep, availableFilters, controlsFor, emptyModel, fromDocument, moveStep, paramValue, removeStep, setEnabled, setGeometry, setMask, setParam, toDocument, toSteps } from './model';

describe('controlsFor', () => {
  it('describes the schema params the UI can show: sliders, switches and menus, with labels and defaults', () => {
    const c = controlsFor('grayscale');
    expect(c.map((x) => [x.key, x.kind])).toEqual([['method', 'select'], ['amount', 'slider']]);
    const amount = c.find((x) => x.key === 'amount')!;
    expect(amount).toMatchObject({ min: 0, max: 1, default: 1, label: 'Amount' });
    expect(c.find((x) => x.key === 'method')).toMatchObject({ options: expect.objectContaining({ luminance: expect.any(String) }), default: 'luminance' });
  });

  it('describes curves, colours, kernels and looks, and the group a param belongs to', () => {
    expect(controlsFor('curves').map((c) => [c.key, c.kind])).toEqual([['rgb', 'curve'], ['red', 'curve'], ['green', 'curve'], ['blue', 'curve']]);
    expect(controlsFor('colorGrading')[0]).toMatchObject({ key: 'shadows', kind: 'color', group: 'Shadows', default: [0.2, 0.45, 0.6] });
    expect(controlsFor('convolve')[0]).toMatchObject({ kind: 'kernel', size: 5 });
    expect(controlsFor('applyLut')[0]).toMatchObject({ kind: 'look', default: '', options: expect.objectContaining({ 'look:noir': 'Noir' }) });
  });

  it('leaves out image params, which are computed elsewhere, and such a filter is not offered', () => {
    expect(controlsFor('patch').some((c) => c.key === 'image' || c.key === 'patch')).toBe(false);
    expect(availableFilters().map((f) => f.id)).not.toContain('patch');
  });

  it('refuses an unknown filter', () => {
    expect(() => controlsFor('nope')).toThrow(/unknown filter "nope"/);
  });
});

describe('the editor model', () => {
  it('adds, changes, moves and removes steps without touching the previous model', () => {
    const a = emptyModel();
    const b = addStep(addStep(a, 'exposure'), 'contrast');
    expect(a.steps).toHaveLength(0);
    expect(b.steps.map((s) => s.filter)).toEqual(['exposure', 'contrast']);
    const c = setParam(b, b.steps[0]!.uid, 'ev', 0.7);
    expect(b.steps[0]!.params).toEqual({});
    expect(c.steps[0]!.params).toEqual({ ev: 0.7 });
    const d = moveStep(c, c.steps[1]!.uid, -1);
    expect(d.steps.map((s) => s.filter)).toEqual(['contrast', 'exposure']);
    expect(moveStep(d, d.steps[0]!.uid, -1)).toBe(d); // already first: nothing changes
    expect(removeStep(d, d.steps[0]!.uid).steps.map((s) => s.filter)).toEqual(['exposure']);
  });

  it('a param at its default is dropped, so documents stay short', () => {
    const m = addStep(emptyModel(), 'exposure');
    const set = setParam(m, m.steps[0]!.uid, 'ev', 0.5);
    expect(setParam(set, set.steps[0]!.uid, 'ev', 0).steps[0]!.params).toEqual({});
  });

  it('rejects an unknown param and clamps a number to the schema range', () => {
    const m = addStep(emptyModel(), 'exposure');
    expect(() => setParam(m, m.steps[0]!.uid, 'stops', 1)).toThrow(/unknown parameter "stops"/);
    expect(setParam(m, m.steps[0]!.uid, 'ev', 99).steps[0]!.params).toEqual({ ev: 5 });
  });

  it('round-trips through an edit document (version 3, one chain) and reads older ones', () => {
    let m = addStep(emptyModel(), 'exposure');
    m = setParam(m, m.steps[0]!.uid, 'ev', 0.3);
    const doc = toDocument(m);
    expect(doc).toMatchObject({ version: 3 });
    expect(fromDocument(doc).steps.map((s) => [s.filter, s.params])).toEqual([['exposure', { ev: 0.3 }]]);
    expect(fromDocument({ version: 2, steps: [{ filter: 'contrast', params: { amount: 0.2 } }] }).steps[0]).toMatchObject({ filter: 'contrast', params: { amount: 0.2 } });
  });

  it('keeps what the editor does not edit (geometry, output) when it reads a document and writes it back', () => {
    const doc = { version: 2, steps: [{ filter: 'exposure', params: { ev: 0.1 } }], geometry: { rotate: 90, straighten: 0, crop: { x: 0, y: 0, width: 1, height: 1 } }, output: { format: 'jpeg', quality: 0.8 } };
    const out = toDocument(fromDocument(doc)) as unknown as { nodes: { geometry: unknown }[]; output: unknown };
    expect(out.nodes[0]!.geometry).toMatchObject({ rotate: 90 });
    expect(out.output).toMatchObject({ format: 'jpeg', quality: 0.8 });
  });

  it('refuses a graph the editor cannot show, by name', () => {
    expect(() => fromDocument({ version: 3, inputs: { a: {}, b: {} }, nodes: [{ id: 'o', kind: 'mix', from: ['a', 'b'] }] })).toThrow(/graph/);
  });

  it('lists the filters on offer, switches steps off and reads that back, and names a step that does not exist', () => {
    expect(availableFilters().map((f) => f.id)).toContain('exposure');
    let m = addStep(emptyModel(), 'invert');
    const uid = m.steps[0]!.uid;
    m = setEnabled(m, uid, false);
    expect(toSteps(m)[0]).toMatchObject({ enabled: false });
    expect(fromDocument(toDocument(m)).steps[0]!.enabled).toBe(false);
    expect(() => setEnabled(m, 99, true)).toThrow(/no step 99/);
    expect(setParam(addStep(emptyModel(), 'posterize'), 1, 'levels', 3.4).steps[0]!.params).toEqual({ levels: 3 }); // an int is rounded
    expect(() => addStep(emptyModel(), 'nope')).toThrow(/unknown filter/);
  });
});

describe('a document read and written back', () => {
  const chain = (doc: unknown) => (doc as { nodes: { steps: unknown[] }[] }).nodes[0]!.steps;

  it('survives a round trip: curves, colours, kernels, looks and masks of every kind', () => {
    const steps = [
      { filter: 'curves', params: { red: [[0, 0.1], [1, 0.9]] } },
      { filter: 'gradientMap', params: { shadows: [0.1, 0.2, 0.3] } },
      { filter: 'convolve', params: { kernel: Array.from({ length: 25 }, (_, i) => (i === 12 ? 3 : i === 7 ? -2 : 0)) } },
      { filter: 'applyLut', params: { look: { ref: 'look:noir' } } },
      { filter: 'exposure', params: { ev: 1 }, mask: { kind: 'linear', from: [0, 0], to: [0, 1], opacity: 0.5 } },
      { filter: 'exposure', params: { ev: 1 }, mask: { kind: 'raster', width: 2, height: 1, data: 'AP8=', invert: true } },
    ];
    expect(chain(toDocument(fromDocument({ version: 2, steps })))).toEqual(steps);
  });
});

describe('params that are not a number, a switch or a menu', () => {
  const one = (filter: string) => addStep(emptyModel(), filter);

  it('takes curves, colours and kernels, refuses malformed ones, and drops one equal to the default', () => {
    const curve = setParam(one('curves'), 1, 'red', [[0, 0.2], [1, 1]]);
    expect(paramValue(curve.steps[0]!, 'red')).toEqual([[0, 0.2], [1, 1]]);
    expect(paramValue(curve.steps[0]!, 'blue')).toEqual([[0, 0], [1, 1]]);
    expect(setParam(curve, 1, 'red', [[0, 0], [1, 1]]).steps[0]!.params).toEqual({});
    expect(() => setParam(curve, 1, 'red', [[0, 0]])).toThrow(/red/);
    expect(setParam(one('gradientMap'), 1, 'shadows', [2, 0, 0]).steps[0]!.params).toEqual({ shadows: [1, 0, 0] });
    expect(() => setParam(one('convolve'), 1, 'kernel', [1])).toThrow(/kernel/);
  });

  it('takes a look by its name, writes it by name, and "" is no look', () => {
    const m = setParam(one('applyLut'), 1, 'look', 'look:noir');
    expect(paramValue(m.steps[0]!, 'look')).toBe('look:noir');
    expect(toDocument(m)).toMatchObject({ nodes: [{ steps: [{ filter: 'applyLut', params: { look: { ref: 'look:noir' } } }] }] });
    expect(paramValue(setParam(m, 1, 'look', '').steps[0]!, 'look')).toBe('');
    expect(() => setParam(m, 1, 'look', 'look:nope')).toThrow(/unknown look "look:nope"/);
  });
});

describe('LUTs the page adds', () => {
  const mine = createLut(2, new Float32Array(24).fill(0.5));
  const luts = { 'lut:mine': mine };

  it('are set, shown, written and read by their name; without the list they are refused', () => {
    const m = setParam(addStep(emptyModel(), 'applyLut'), 1, 'look', 'lut:mine', luts);
    expect(m.steps[0]!.params.look).toBe(mine);
    expect(paramValue(m.steps[0]!, 'look', luts)).toBe('lut:mine');
    const doc = toDocument(m, luts);
    expect(doc).toMatchObject({ nodes: [{ steps: [{ params: { look: { ref: 'lut:mine' } } }] }] });
    expect(fromDocument(doc, luts).steps[0]!.params.look).toBe(mine);
    expect(() => setParam(m, 1, 'look', 'lut:mine')).toThrow(/unknown look/);
    expect(() => fromDocument(doc)).toThrow(/unknown LUT/);
    expect(() => setParam(m, 1, 'look', 'toString', luts)).toThrow(/unknown look/);
  });

  it('sit next to the looks, which keep their names', () => {
    const m = setParam(addStep(emptyModel(), 'applyLut'), 1, 'look', 'look:noir', { 'look:noir': mine });
    expect(m.steps[0]!.params.look).not.toBe(mine);
  });
});

describe('masks and geometry', () => {
  const linear = { kind: 'linear', from: [0, 0], to: [1, 0] } as const;

  it('sets, replaces and removes the mask of a step, refusing an impossible one', () => {
    const m = setMask(addStep(emptyModel(), 'exposure'), 1, linear);
    expect(toSteps(m)[0]!.mask).toEqual(linear);
    expect(setMask(m, 1, undefined).steps[0]).not.toHaveProperty('mask');
    expect(() => setMask(m, 1, { ...linear, to: [0, 0] })).toThrow(/distinct/);
  });

  it('a filter that needs a mask gets one when added, and keeps it', () => {
    const m = addStep(emptyModel(), 'inpaint');
    expect(m.steps[0]!.mask).toMatchObject({ kind: 'radial' });
    expect(() => setMask(m, 1, undefined)).toThrow(/needs a mask/);
  });

  it('sets the geometry, and the identity leaves none in the document', () => {
    const identity = { rotate: 0, flipH: false, flipV: false, straighten: 0, crop: { x: 0, y: 0, width: 1, height: 1 } } as const;
    const m = setGeometry(emptyModel(), { ...identity, rotate: 90 });
    expect(toDocument(m)).toMatchObject({ nodes: [{ geometry: { rotate: 90 } }] });
    expect(setGeometry(m, identity)).not.toHaveProperty('geometry');
    expect(() => setGeometry(m, { ...identity, straighten: 80 })).toThrow(/straighten/);
  });
});
