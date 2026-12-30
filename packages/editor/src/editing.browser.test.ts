import axe from 'axe-core';
import { createLut } from '@rullino/core';
import { cdp } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { defineRullinoEditor, type RullinoEditor } from './element';
import { DEFAULT_STRINGS } from './strings';
import { at, press } from './test-utils';

// What the user does beyond adding effects: undo, compare, curves and colours, crop, masks. And the axe audit.

defineRullinoEditor();

interface Doc {
  nodes: [{ steps: { filter: string; params: Record<string, unknown>; mask?: Record<string, unknown> & { data?: string } }[]; geometry?: { rotate: number; straighten: number; crop: { x: number; y: number; width: number; height: number } } }];
}

/** Left half dark, right half light, so turns and masks show. */
const picture = (w = 60, h = 40) => {
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(i % w < w / 2 ? [40, 40, 40, 255] : [160, 160, 160, 255], i * 4);
  return img;
};

const make = async (steps: unknown[] = []) => {
  const el = document.createElement('rullino-editor') as RullinoEditor;
  document.body.append(el);
  el.image = picture();
  el.document = { version: 2, steps };
  await el.whenRendered();
  const $ = <T extends Element = HTMLElement>(s: string) => {
    const found = el.shadowRoot!.querySelector<T>(s);
    if (!found) throw new Error(`no ${s}`);
    return found;
  };
  const changes: Doc[] = [];
  el.addEventListener('change', (e) => changes.push((e as CustomEvent).detail.document));
  const canvas = $<HTMLCanvasElement>('canvas');
  return {
    el,
    $,
    changes,
    canvas,
    node: () => (el.document as Doc).nodes[0],
    /** The red byte at normalised (u, v) of the preview. */
    pixel: (u: number, v: number) => canvas.getContext('2d')!.getImageData(Math.floor(u * canvas.width), Math.floor(v * canvas.height), 1, 1).data[0]!,
    input: (s: string, value: string, types = ['input', 'change']) => {
      const n = $<HTMLInputElement>(s);
      n.value = value;
      for (const t of types) n.dispatchEvent(new Event(t, { bubbles: true }));
    },
    click: (s: string) => $<HTMLButtonElement>(s).click(),
  };
};
afterEach(() => document.body.replaceChildren());

describe('undo and redo', () => {
  it('one drag of a slider is one step; undo and redo tell the page and redraw', async () => {
    const e = await make([{ filter: 'exposure', params: {} }]);
    const before = e.pixel(0.9, 0.5);
    expect([e.$<HTMLButtonElement>('#undo').disabled, e.$<HTMLButtonElement>('#redo').disabled]).toEqual([true, true]);
    for (const v of ['0.5', '1', '1.5']) e.input('[name=ev]', v, ['input']);
    e.input('[name=ev]', '2');
    await e.el.whenRendered();
    expect(e.pixel(0.9, 0.5)).toBeGreaterThan(before + 20);
    e.click('#undo');
    await e.el.whenRendered();
    expect(e.pixel(0.9, 0.5)).toBe(before);
    expect(e.changes.at(-1)!.nodes[0].steps[0]!.params).toEqual({});
    expect([e.$<HTMLInputElement>('[name=ev]').value, e.$<HTMLButtonElement>('#undo').disabled]).toEqual(['0', true]);
    e.click('#redo');
    expect(e.node().steps[0]!.params).toEqual({ ev: 2 });
  });

  it('Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y work inside the element, but not in a number field', async () => {
    const e = await make();
    e.el.addStep('convolve');
    const key = (target: Element, k: string, shiftKey = false) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true, shiftKey, bubbles: true, composed: true, cancelable: true }));
    key(e.$('[name=kernel-0]'), 'z');
    expect(e.node().steps).toHaveLength(1);
    key(e.$('#add'), 'z');
    expect(e.node().steps).toHaveLength(0);
    key(e.$('#add'), 'Z', true);
    expect(e.node().steps).toHaveLength(1);
    key(e.$('#add'), 'z');
    key(e.$('#add'), 'y');
    key(e.$('#add'), 'b');
    expect(e.node().steps).toHaveLength(1);
  });

  it('a document set by the page is not undoable, and undo with nothing to undo is silent', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.el.undo();
    e.el.redo();
    expect(e.node().steps).toHaveLength(1);
    expect(e.changes).toHaveLength(0);
  });
});

describe('compare', () => {
  it('shows the original while pressed, without touching the document, until the next edit', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    const edited = e.pixel(0.1, 0.5);
    e.click('#compare');
    await e.el.whenRendered();
    expect(e.pixel(0.1, 0.5)).toBe(40);
    expect([e.$('#compare').getAttribute('aria-pressed'), e.node().steps.length, e.changes.length]).toEqual(['true', 1, 0]);
    e.click('#compare');
    await e.el.whenRendered();
    expect(e.pixel(0.1, 0.5)).toBe(edited);
    e.click('#compare');
    e.el.addStep('exposure');
    expect(e.$('#compare').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('widgets for the richer params', () => {
  it('colours, kernels and looks land in the document', async () => {
    const e = await make([{ filter: 'gradientMap', params: {} }, { filter: 'convolve', params: {} }, { filter: 'applyLut', params: {} }]);
    expect(e.$<HTMLInputElement>('[name=shadows]').value).toBe('#140a40');
    e.input('[name=shadows]', '#ff0000');
    e.input('[name=kernel-0]', '0.5');
    e.input('[name=kernel-1]', ''); // half typed: ignored
    e.input('[name=look]', 'look:noir', ['change']);
    const [map, conv, lut] = e.node().steps;
    expect(map!.params).toEqual({ shadows: [1, 0, 0] });
    expect((conv!.params.kernel as number[]).slice(0, 2)).toEqual([0.5, 0]);
    expect(lut!.params).toEqual({ look: { ref: 'look:noir' } });
    await e.el.whenRendered();
    expect(e.$('[part=status]').textContent).toBe(DEFAULT_STRINGS.ready);
  });

  const CUBE = `LUT_3D_SIZE 2\n${'1 1 1\n'.repeat(8)}`; // everything white

  it('a LUT file becomes a choice of the menu, is drawn, and is in the document by name with its table in `luts`', async () => {
    const e = await make([{ filter: 'applyLut', params: {} }]);
    const load = (name: string, text: string) => {
      const files = new DataTransfer();
      files.items.add(new File([text], name));
      const input = e.$<HTMLInputElement>('#s1-look-file');
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    load('white.cube', CUBE);
    await e.el.whenRendered();
    expect(e.node().steps[0]!.params).toEqual({ look: { ref: 'lut:white' } });
    expect(e.el.luts['lut:white']!.size).toBe(2);
    expect(e.$<HTMLSelectElement>('[name=look]').selectedOptions[0]!.textContent).toBe('white');
    expect(e.pixel(0.1, 0.5)).toBe(255);
    load('white.cube', CUBE.replaceAll('1 1 1', '0 0 0')); // same name, another table: both stay
    await e.el.whenRendered();
    expect(e.node().steps[0]!.params).toEqual({ look: { ref: 'lut:white 2' } });
    expect(e.pixel(0.1, 0.5)).toBe(0);
    e.el.undo();
    await e.el.whenRendered();
    expect(e.pixel(0.1, 0.5)).toBe(255);
    load('broken.cube', 'nonsense');
    await e.el.whenRendered();
    expect(e.$('[part=status]').textContent).toMatch(/broken\.cube/);
    expect(e.node().steps[0]!.params).toEqual({ look: { ref: 'lut:white' } });
  });

  it('the page adds LUTs by name, before the documents that use them', async () => {
    const e = await make();
    const doc = { version: 2, steps: [{ filter: 'applyLut', params: { look: { ref: 'lut:brand' } } }] };
    expect(() => (e.el.document = doc)).toThrow(/unknown LUT/);
    e.el.addLut('lut:brand', createLut(2, new Float32Array(24).fill(1)));
    e.el.document = doc;
    await e.el.whenRendered();
    expect(e.pixel(0.1, 0.5)).toBe(255);
    expect(() => e.el.addLut('look:noir', e.el.luts['lut:brand']!)).toThrow(/look:/);
    expect(() => e.el.addLut('lut:brand', e.el.luts['lut:brand']!)).not.toThrow();
    expect(() => e.el.addLut('lut:brand', createLut(2, new Float32Array(24)))).toThrow(/already/);
  });

  it('a curve is dragged as one undo step, each channel on its own tab, which survives a rebuild', async () => {
    const e = await make([{ filter: 'curves', params: {} }]);
    e.click('#s1-tab-red');
    const svg = e.$<SVGSVGElement>('.curve-editor');
    const g = press(svg, ...at(svg, 0.5, 0.5));
    g.move(...at(svg, 0.5, 0.3));
    g.move(...at(svg, 0.5, 0.2));
    g.up();
    expect(e.node().steps[0]!.params).toEqual({ red: [[0, 0], [0.5, 0.8], [1, 1]] });
    e.el.addStep('invert'); // rebuilds the panels
    expect(e.$('#s1-tab-red').getAttribute('aria-pressed')).toBe('true');
    expect(e.el.shadowRoot!.querySelectorAll('.curve-point')).toHaveLength(3);
    e.el.undo();
    e.el.undo();
    expect(e.node().steps[0]!.params).toEqual({});
  });

  it('params in a group fold together, and what the user opened stays open', async () => {
    const e = await make([{ filter: 'colorGrading', params: {} }]);
    const group = () => e.$<HTMLDetailsElement>('#d-1-Shadows').parentElement as HTMLDetailsElement;
    expect([group().open, group().querySelectorAll('input').length]).toEqual([false, 2]);
    group().open = true;
    await new Promise((r) => setTimeout(r, 50)); // `toggle` is asynchronous
    e.el.addStep('invert');
    expect(group().open).toBe(true);
    group().open = false;
    await new Promise((r) => setTimeout(r, 50));
    e.el.addStep('invert');
    expect(group().open).toBe(false);
  });
});

describe('crop and rotate', () => {
  it('turns, flips, straightens and resets', async () => {
    const e = await make();
    e.click('#g-right');
    await e.el.whenRendered();
    expect([e.canvas.width, e.canvas.height]).toEqual([40, 60]);
    e.click('#g-left');
    e.click('#g-h');
    await e.el.whenRendered();
    expect([e.pixel(0.1, 0.5), e.pixel(0.9, 0.5)]).toEqual([160, 40]);
    e.click('#g-v');
    e.input('#g-straighten', '5');
    expect(e.node().geometry).toMatchObject({ rotate: 0, flipH: true, flipV: true, straighten: 5 });
    e.click('#g-reset');
    expect(e.node().geometry).toBeUndefined();
  });

  it('crops on the picture: the whole frame shows meanwhile, the document has the crop, one drag is one undo', async () => {
    const e = await make();
    e.click('#g-crop');
    await e.el.whenRendered();
    const svg = e.$<SVGSVGElement>('.crop-overlay');
    const g = press(e.$('[data-handle=br]'), ...at(svg, 1, 1));
    g.move(...at(svg, 0.8, 0.8));
    g.move(...at(svg, 0.5, 0.5));
    g.up();
    await e.el.whenRendered();
    expect(e.node().geometry!.crop.width).toBeCloseTo(0.5, 2);
    expect(e.canvas.width).toBe(60);
    // The straighten slider was drawn before the drag: it must not bring the old crop back.
    e.input('#g-straighten', '1');
    expect(e.node().geometry!.crop.width).toBeCloseTo(0.5, 2);
    e.el.undo();
    e.click('#g-crop'); // done
    await e.el.whenRendered();
    expect([e.canvas.width, e.canvas.height]).toEqual([30, 20]);
    expect(e.el.shadowRoot!.querySelector('[data-handle]')).toBeNull();
    e.el.undo();
    expect(e.node().geometry).toBeUndefined();
  });

  it('perspective: four corners on the uncropped picture fill the frame, one drag is one undo, and Reset removes it', async () => {
    const e = await make([]);
    e.input('#g-aspect', '1:1', ['change']);
    e.click('#g-perspective');
    await e.el.whenRendered();
    expect([e.canvas.width, e.canvas.height]).toEqual([60, 40]); // no crop meanwhile
    const svg = e.$<SVGSVGElement>('.crop-overlay');
    const drag = (handle: string, from: [number, number], to: [number, number]) => {
      const g = press(e.$(`[data-handle=${handle}]`), ...at(svg, ...from));
      g.move(...at(svg, ...to));
      g.up();
    };
    // The right half becomes the whole picture: all light.
    drag('p0', [0, 0], [0.55, 0]);
    drag('p3', [0, 1], [0.55, 1]);
    const quad = (e.node().geometry as unknown as { perspective: number[][] }).perspective;
    expect(quad.map((p) => p.map((v) => Math.round(v * 100) / 100))).toEqual([[0.55, 0], [1, 0], [1, 1], [0.55, 1]]);
    await e.el.whenRendered();
    expect(e.pixel(0.1, 0.5)).toBe(40); // the picture as it is, while the corners are placed
    e.click('#g-perspective');
    await e.el.whenRendered();
    expect(e.el.shadowRoot!.querySelector('[data-handle]')).toBeNull();
    expect(e.pixel(0.1, 0.5)).toBe(160);
    e.el.undo();
    expect((e.node().geometry as unknown as { perspective: number[][] }).perspective[3]).toEqual([0, 1]);
    e.click('#g-reset');
    expect(e.node().geometry).toBeUndefined();
  });

  it('crop and perspective take turns on the picture', async () => {
    const e = await make([]);
    e.click('#g-perspective');
    await e.el.whenRendered();
    e.click('#g-crop');
    await e.el.whenRendered();
    const handles = [...e.el.shadowRoot!.querySelectorAll<SVGElement>('circle[data-handle]')].map((h) => h.dataset.handle);
    expect(handles).toEqual(['tl', 'tr', 'br', 'bl']);
    expect([e.$('#g-crop'), e.$('#g-perspective')].map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  });

  it('proportions fit the crop at once', async () => {
    const e = await make();
    e.input('#g-aspect', '1:1', ['change']);
    await e.el.whenRendered();
    expect([e.canvas.width, e.canvas.height]).toEqual([40, 40]);
    e.input('#g-aspect', 'free', ['change']);
    expect(e.node().geometry!.crop.height).toBe(1);
  });
});

describe('masks', () => {
  it('a gradient restricts the step, is moved on the picture, and its sliders keep where it was moved', async () => {
    const e = await make([{ filter: 'exposure', params: { ev: 2 } }]);
    e.input('#m1-kind', 'radial', ['change']);
    await e.el.whenRendered();
    expect(e.$('#m1-edit').getAttribute('aria-pressed')).toBe('true');
    const svg = e.$<SVGSVGElement>('.mask-overlay');
    const g = press(e.$('[data-handle=center]'), ...at(svg, 0.5, 0.5));
    g.move(...at(svg, 0.2, 0.3));
    g.up();
    e.input('#m1-feather', '0.1');
    e.input('#m1-opacity', '0.5');
    const mask = e.node().steps[0]!.mask as unknown as { center: number[]; feather: number; opacity: number };
    expect(mask.center[0]).toBeCloseTo(0.2, 2);
    expect(mask).toMatchObject({ kind: 'radial', feather: 0.1, opacity: 0.5 });
    await e.el.whenRendered();
    expect(e.pixel(0.95, 0.95)).toBe(160); // outside: untouched
    const invert = e.$<HTMLInputElement>('#m1-invert');
    invert.checked = true;
    invert.dispatchEvent(new Event('change'));
    await e.el.whenRendered();
    expect(e.pixel(0.95, 0.95)).toBeGreaterThan(160);
    e.input('#m1-kind', 'linear', ['change']); // the inversion and opacity carry over
    expect(e.node().steps[0]!.mask).toMatchObject({ kind: 'linear', invert: true, opacity: 0.5 });
    e.click('#m1-edit');
    expect(e.el.shadowRoot!.querySelector('[data-handle]')).toBeNull();
    e.input('#m1-kind', 'none', ['change']);
    expect(e.node().steps[0]!.mask).toBeUndefined();
  });

  it('a brush paints where the pointer goes, tells the page once per stroke, erases and clears', async () => {
    const e = await make([{ filter: 'exposure', params: { ev: 2 } }]);
    e.input('#m1-kind', 'brush', ['change']);
    e.input('#m1-size', '0.1');
    e.input('#m1-hardness', '1');
    await e.el.whenRendered();
    const told = e.changes.length;
    const svg = e.$<SVGSVGElement>('.mask-overlay');
    const stroke = () => {
      const g = press(svg, ...at(svg, 0.6, 0.5));
      g.move(...at(svg, 0.7, 0.5));
      g.move(...at(svg, 0.9, 0.5));
      g.up();
    };
    stroke();
    expect(e.changes).toHaveLength(told + 1);
    expect(e.node().steps[0]!.mask).toMatchObject({ kind: 'raster', width: 60, height: 40 });
    await e.el.whenRendered();
    expect(e.pixel(0.75, 0.5)).toBeGreaterThan(180);
    expect(e.pixel(0.75, 0.95)).toBe(160);
    e.click('#m1-tool-erase');
    stroke();
    await e.el.whenRendered();
    expect(e.pixel(0.75, 0.5)).toBe(160);
    e.el.undo();
    await e.el.whenRendered();
    expect(e.pixel(0.75, 0.5)).toBeGreaterThan(180);
    e.click('#m1-clear');
    await e.el.whenRendered();
    expect(e.pixel(0.75, 0.5)).toBe(160);
  });

  const clickAt = (e: Awaited<ReturnType<typeof make>>, u: number, v: number, init: PointerEventInit = {}) => {
    const svg = e.$<SVGSVGElement>('.mask-overlay');
    press(svg, ...at(svg, u, v), init).up();
  };

  it('shapes: a rectangle, an ellipse and a lasso select what they enclose, Alt takes away', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.input('#m1-kind', 'brush', ['change']);
    await e.el.whenRendered();
    const svg = e.$<SVGSVGElement>('.mask-overlay');
    const drag = (points: [number, number][], init: PointerEventInit = {}) => {
      const g = press(svg, ...at(svg, ...points[0]!), init);
      for (const p of points.slice(1)) g.move(...at(svg, ...p));
      g.up();
    };
    const plain = 160;
    e.click('#m1-tool-rect');
    expect(e.$('#m1-tool-rect').getAttribute('aria-pressed')).toBe('true');
    drag([[0.55, 0.1], [0.95, 0.9]]);
    await e.el.whenRendered();
    const inverted = e.pixel(0.75, 0.5);
    expect(inverted).not.toBe(plain);
    expect(e.pixel(0.75, 0.97)).toBe(plain);
    e.click('#m1-tool-ellipse');
    drag([[0.65, 0.3], [0.85, 0.7]], { altKey: true });
    await e.el.whenRendered();
    expect([e.pixel(0.75, 0.5), e.pixel(0.57, 0.15)]).toEqual([plain, inverted]);
    e.click('#m1-clear');
    e.click('#m1-tool-lasso');
    drag([[0.55, 0.05], [0.95, 0.05], [0.95, 0.95], [0.55, 0.05]]);
    await e.el.whenRendered();
    expect([e.pixel(0.9, 0.3), e.pixel(0.6, 0.9)]).toEqual([inverted, plain]);
  });

  it('wand: a click selects what looks alike in the original as framed, Alt takes it away, each one undo step', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.click('#g-right'); // 40x60 now, the light half at the bottom
    e.input('#m1-kind', 'brush', ['change']);
    e.click('#m1-tool-wand');
    await e.el.whenRendered();
    const before = [e.pixel(0.5, 0.75), e.pixel(0.5, 0.25)];
    expect(before).toEqual([160, 40]);
    clickAt(e, 0.5, 0.75);
    await e.el.whenRendered();
    const after = [e.pixel(0.5, 0.75), e.pixel(0.5, 0.25)];
    expect([after[0] !== 160, after[1]]).toEqual([true, 40]);
    clickAt(e, 0.5, 0.25); // adds the other half
    clickAt(e, 0.5, 0.75, { altKey: true }); // started before the first has finished: from its result
    await e.el.whenRendered();
    expect([e.pixel(0.5, 0.75), e.pixel(0.5, 0.25) !== 40]).toEqual([160, true]);
    e.el.undo();
    e.el.undo();
    await e.el.whenRendered();
    expect([e.pixel(0.5, 0.75), e.pixel(0.5, 0.25)]).toEqual(after);
  });

  it('wand: the tolerance and "connected only" are kept, and a result for a mask that is gone is dropped', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.input('#m1-kind', 'brush', ['change']);
    e.click('#m1-tool-wand');
    await e.el.whenRendered();
    e.input('#m1-tolerance', '1');
    clickAt(e, 0.25, 0.5); // everything is alike
    await e.el.whenRendered();
    expect(e.pixel(0.75, 0.5)).not.toBe(160);
    e.el.undo();
    clickAt(e, 0.25, 0.5);
    e.input('#m1-kind', 'none', ['change']);
    await e.el.whenRendered();
    expect(e.node().steps[0]!.mask).toBeUndefined();
  });

  it('wand: without "connected area only" it also takes the same colour elsewhere', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    const img = picture();
    for (let y = 0; y < 40; y++) img.data.set([160, 160, 160, 255], (y * 60 + 5) * 4); // a light stripe in the dark half
    e.el.image = img;
    e.input('#m1-kind', 'brush', ['change']);
    e.click('#m1-tool-wand');
    await e.el.whenRendered();
    clickAt(e, 0.75, 0.5);
    await e.el.whenRendered();
    expect([e.pixel(5.5 / 60, 0.5), e.pixel(0.75, 0.5) !== 160]).toEqual([160, true]);
    e.click('#m1-contiguous');
    clickAt(e, 0.75, 0.5);
    await e.el.whenRendered();
    expect(e.pixel(5.5 / 60, 0.5)).not.toBe(160);
  });

  it('a shape whose drag is cancelled selects nothing', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.input('#m1-kind', 'brush', ['change']);
    e.click('#m1-tool-rect');
    await e.el.whenRendered();
    const svg = e.$<SVGSVGElement>('.mask-overlay');
    const empty = e.node().steps[0]!.mask!.data;
    const g = press(svg, ...at(svg, 0.1, 0.1));
    g.move(...at(svg, 0.9, 0.9));
    expect(svg.querySelector('.shape-preview')).not.toBeNull();
    svg.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
    g.up();
    expect([svg.querySelector('.shape-preview'), e.node().steps[0]!.mask!.data]).toEqual([null, empty]);
  });

  it('object: offered once the page has a way, clicks refine one object, the tool again starts another', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.input('#m1-kind', 'brush', ['change']);
    expect(e.el.shadowRoot!.querySelector('#m1-tool-object')).toBeNull();
    const asked: { points: readonly unknown[]; empty: boolean; size: number[] }[] = [];
    e.el.selectObject = async ({ image, base, points }) => {
      asked.push({ points, empty: base.data.every((v) => v === 0), size: [image.width, image.height, base.width, base.height] });
      return { ...base, data: base.data.map((v, i) => (i % base.width >= base.width / 2 ? 1 : v)) };
    };
    expect(e.el.selectObject).toBeTypeOf('function');
    e.click('#m1-tool-object');
    await e.el.whenRendered();
    clickAt(e, 0.5, 0.5);
    clickAt(e, 0.25, 0.5, { altKey: true });
    await e.el.whenRendered();
    expect(asked.map((a) => [a.points.length, a.empty, a.size])).toEqual([[1, true, [60, 40, 60, 40]], [2, true, [60, 40, 60, 40]]]);
    expect(asked[1]!.points[1]).toEqual({ x: expect.closeTo(0.25, 1), y: expect.closeTo(0.5, 1), positive: false });
    expect(e.pixel(0.75, 0.5)).not.toBe(160);
    e.click('#m1-new-object');
    clickAt(e, 0.5, 0.5);
    await e.el.whenRendered();
    expect(asked.at(-1)).toMatchObject({ empty: false, points: [{ positive: true }] });
    e.el.selectObject = async () => { throw new Error('no model'); };
    clickAt(e, 0.5, 0.5);
    await e.el.whenRendered();
    expect(e.$('[part=status]').textContent).toMatch(/no model/);
    e.el.selectObject = undefined; // the tool goes with it
    expect(e.$('#m1-tool-paint').getAttribute('aria-pressed')).toBe('true');
  });

  it('a selection that ends after the mask was changed, or after another document was opened, is dropped', async () => {
    const steps = [{ filter: 'invert', params: {}, mask: { kind: 'raster', width: 60, height: 40, data: btoa('\0'.repeat(2400)) } }];
    const e = await make(steps);
    let answer = () => {};
    e.el.selectObject = ({ base }) => new Promise((done) => (answer = () => done({ ...base, data: base.data.map(() => 1) })));
    const start = async () => {
      e.click('#m1-tool-object');
      answer = () => {};
      const idle = answer;
      clickAt(e, 0.5, 0.5);
      while (answer === idle) await new Promise((r) => setTimeout(r, 5));
    };
    await start();
    e.input('#m1-opacity', '0.5');
    answer();
    await e.el.whenRendered();
    expect(e.node().steps[0]!.mask).toMatchObject({ opacity: 0.5, data: steps[0]!.mask.data });
    await start();
    const other = { version: 2, steps };
    e.el.document = other;
    answer();
    await e.el.whenRendered();
    expect(e.node().steps[0]!.mask!.data).toBe(steps[0]!.mask.data);
    // A wand click still waiting for the picture belongs to the document it was made in.
    e.click('#m1-tool-wand');
    clickAt(e, 0.25, 0.5);
    e.el.document = other;
    await e.el.whenRendered();
    expect(e.node().steps[0]!.mask!.data).toBe(steps[0]!.mask.data);
  });

  it('refine edges moves the mask to the edges of the picture', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.input('#m1-kind', 'brush', ['change']);
    e.click('#m1-tool-rect');
    await e.el.whenRendered();
    const svg = e.$<SVGSVGElement>('.mask-overlay');
    const g = press(svg, ...at(svg, 0.52, 0));
    g.move(...at(svg, 1, 1));
    g.up();
    const drawn = e.node().steps[0]!.mask!.data;
    e.click('#m1-refine');
    await e.el.whenRendered();
    expect(e.node().steps[0]!.mask).toMatchObject({ kind: 'raster', width: 60, height: 40 });
    expect(e.node().steps[0]!.mask!.data).not.toBe(drawn);
    e.el.undo();
    expect(e.node().steps[0]!.mask!.data).toBe(drawn);
  });

  it('a filter that needs a mask offers no "whole picture", and renders as soon as it is added', async () => {
    const e = await make();
    e.el.addStep('inpaint');
    await e.el.whenRendered();
    expect(e.$('[part=status]').textContent).toBe(DEFAULT_STRINGS.ready);
    expect([...e.$<HTMLSelectElement>('#m1-kind').options].map((o) => o.value)).toEqual(['linear', 'radial', 'brush']);
  });
});

describe('the film strip', () => {
  const frames = (e: Awaited<ReturnType<typeof make>>) => [...e.el.shadowRoot!.querySelectorAll<HTMLElement>('[part=strip] li[data-step]')];
  const shade = (frame: Element) => frame.querySelector('canvas')!.getContext('2d')!.getImageData(5, 5, 1, 1).data[0];
  const steps = [{ filter: 'invert', params: {} }, { filter: 'invert', params: {} }, { filter: 'exposure', params: { ev: 5 } }];

  it('is there with the film-strip attribute only, and shows the picture after each step', async () => {
    const e = await make(steps);
    expect(e.el.shadowRoot!.querySelector('[part=strip]')).toBeNull();
    e.el.setAttribute('film-strip', '');
    await e.el.whenRendered();
    const original = shade(e.$('[data-original]'))!;
    expect(original).toBe(40);
    expect(frames(e).map(shade)).toEqual([215, 40, 215]);
    e.input('[name=ev]', '0');
    await e.el.whenRendered();
    expect(shade(frames(e)[2]!)).toBe(40);
    e.el.removeAttribute('film-strip');
    expect(e.el.shadowRoot!.querySelector('[part=strip]')).toBeNull();
  });

  it('while a slider is dragged the frames wait: they follow at the release', async () => {
    const e = await make(steps);
    e.el.setAttribute('film-strip', '');
    await e.el.whenRendered();
    const slider = e.$('[name=ev]');
    const g = press(slider, 0, 0);
    e.input('[name=ev]', '0', ['input']);
    await e.el.whenRendered();
    expect([e.pixel(0.1, 0.5), shade(frames(e)[2]!)]).toEqual([40, 215]);
    g.up();
    await e.el.whenRendered();
    expect(shade(frames(e)[2]!)).toBe(40);
  });

  it('shows the picture up to a step without touching the edit, removes, switches off and reorders', async () => {
    const e = await make(steps);
    e.el.setAttribute('film-strip', '');
    await e.el.whenRendered();
    const tool = (i: number, action: string) => frames(e)[i]!.querySelector<HTMLElement>(`[data-action=${action}]`)!;
    tool(1, 'solo').click();
    await e.el.whenRendered();
    expect([e.pixel(0.1, 0.5), e.node().steps.length, e.changes.length]).toEqual([40, 3, 0]);
    tool(1, 'remove').click(); // the step shown up to is gone: everything shows again
    await e.el.whenRendered();
    expect(e.pixel(0.1, 0.5)).toBeGreaterThan(250);
    tool(1, 'select').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }));
    expect(e.node().steps.map((s) => s.filter)).toEqual(['exposure', 'invert']);
    tool(0, 'toggle').click();
    expect(e.node().steps[0]).toMatchObject({ filter: 'exposure', enabled: false });
    tool(1, 'select').click();
    expect(e.el.shadowRoot!.activeElement!.id).toBe('s1-enabled');
    expect(frames(e)[1]!.classList.contains('selected')).toBe(true);
  });

  it('speaks the language of the page, and keeps the focus on the button used', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.el.setAttribute('film-strip', '');
    e.el.strings = { original: 'Originale', toHere: 'Fin qui', filters: { invert: { label: 'Inverti' } } };
    expect([e.$('[data-original]').textContent, e.el.strings.undo]).toEqual(['Originale', 'Undo']);
    expect(e.$('[data-action=solo]').getAttribute('aria-label')).toBe('Fin qui: Inverti');
    e.$('[data-action=toggle]').focus();
    e.$('[data-action=toggle]').click();
    expect((e.el.shadowRoot!.activeElement as HTMLElement).dataset.action).toBe('toggle');
  });
});

describe('the element on the page', () => {
  it('keeps the focus on the control used when the panels are drawn again, or moves it to the menu if that is gone', async () => {
    const e = await make([{ filter: 'exposure', params: {} }, { filter: 'invert', params: {} }]);
    const focused = () => e.el.shadowRoot!.activeElement?.id;
    e.$('#s1-down').focus();
    e.click('#s1-down');
    expect(focused()).toBe('s1-down');
    e.$('#s1-remove').focus();
    e.click('#s1-remove');
    expect(focused()).toBe('add');
  });

  it('works again after leaving the page and coming back', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    e.el.remove();
    await e.el.whenRendered();
    await new Promise((r) => setTimeout(r, 0));
    document.body.append(e.el);
    e.el.addStep('invert');
    await e.el.whenRendered();
    expect([e.$('[part=status]').textContent, e.pixel(0.1, 0.5)]).toEqual([DEFAULT_STRINGS.ready, 40]);
  });
});

describe('accessibility (axe)', () => {
  const audit = async (el: Element) => (await axe.run(el, { rules: { region: { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);

  for (const scheme of ['light', 'dark'] as const) {
    it(`has no violations with every kind of control on screen (${scheme})`, async () => {
      const session = cdp() as unknown as { send(method: string, params: unknown): Promise<unknown> };
      await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      try {
        expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(scheme === 'dark');
        const e = await make([
          { filter: 'exposure', params: {}, mask: { kind: 'radial', center: [0.5, 0.5], radius: [0.3, 0.3], feather: 0.5 } },
          { filter: 'curves', params: {} },
          { filter: 'convolve', params: {} },
          { filter: 'colorGrading', params: {} },
          { filter: 'applyLut', params: {} },
          { filter: 'adaptiveThreshold', params: {} },
        ]);
        e.el.setAttribute('film-strip', '');
        e.el.setAttribute('histogram', '');
        e.el.fillArea = async ({ image }) => ({ filled: image });
        e.el.estimateDepth = async ({ image }) => image;
        e.el.addStep('patch');
        e.el.addStep('lensBlur');
        e.input('#m0-kind', 'radial', ['change']);
        e.input('#m8-kind', 'selection', ['change']);
        e.click('#split');
        e.click('#zoom-in');
        await e.el.whenRendered();
        expect(await audit(e.el)).toEqual([]);
        e.click('#m1-edit');
        for (const d of e.el.shadowRoot!.querySelectorAll('details')) d.open = true;
        await e.el.whenRendered();
        expect(await audit(e.el)).toEqual([]);
        e.click('#g-crop');
        await e.el.whenRendered();
        expect(await audit(e.el)).toEqual([]);
      } finally {
        await session.send('Emulation.setEmulatedMedia', { features: [] });
      }
    });
  }
});
