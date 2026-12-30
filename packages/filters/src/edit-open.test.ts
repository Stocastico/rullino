import { applyEdit, createImage, runChainCpu, type ApplyEditOptions, type LinearImage, type Lut } from '@rullino/core';
import { applyEditPixels, openEdit } from '@rullino/core/internal';
import { describe, expect, it, vi } from 'vitest';
import { filters } from './index';

const picture = (w = 31, h = 23): LinearImage => createImage(w, h, Float32Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 1 : ((i * 37) % 101) / 100)));

/** The library's filters, counting the runs of each on the CPU. */
function counted() {
  const runs: string[] = [];
  const list = filters.map((f) => {
    const wrap = (g: unknown) => g && ((...a: unknown[]) => (runs.push(f.id), (g as (...a: unknown[]) => unknown)(...a)));
    return { ...f, cpu: wrap(f.cpu), ...(f.fast ? { fast: wrap(f.fast) } : {}) } as typeof f;
  });
  return { list, take: () => runs.splice(0) };
}

const bytes = 31 * 23;
const mask = (v: number) => ({ kind: 'raster', width: 31, height: 23, data: btoa(String.fromCharCode(...Array.from({ length: bytes }, (_, i) => (i + v) % 256))) });
const step = (filter: string, params = {}, more = {}) => ({ filter, params, ...more });
const doc = (steps: unknown[], more = {}) => ({ version: 2, steps, ...more });

describe('openEdit on the CPU', () => {
  it('gives what applyEdit gives, bit for bit, whatever was rendered before', async () => {
    const image = picture();
    const open = openEdit(image, { filters, scale: 0.5 });
    const geometry = { rotate: 90, flipH: false, flipV: false, straighten: 4, crop: { x: 0.1, y: 0, width: 0.8, height: 1 } };
    const a = [step('gaussianBlur', { sigma: 3 }), step('exposure', { ev: 1 }, { mask: mask(0) }), step('invert')];
    const series = [
      doc(a),
      doc([a[0], step('exposure', { ev: 0.5 }, { mask: mask(0) }), a[2]]),
      doc([a[0], step('exposure', { ev: 0.2 }, { mask: mask(0) }), a[2]]),
      doc([a[0], step('exposure', { ev: 0.2 }, { mask: mask(9) }), a[2]]), // the mask alone changed
      doc([a[2], a[0]]),
      doc([a[2], { ...a[0], enabled: false }]),
      doc([]),
      doc(a, { geometry }),
      doc([a[0], step('exposure', { ev: 0.2 })], { geometry }),
      doc(a, { output: { longSide: 12 } }),
      { version: 3, inputs: { photo: {} }, nodes: [{ id: 'a', from: 'photo', steps: [a[2]] }, { id: 'b', from: 'a', steps: [a[0]] }, { id: 'c', kind: 'mix', from: ['a', 'b'], amount: 0.4 }] },
      doc(a),
    ];
    for (const d of series) {
      const options = { filters, scale: 0.5 };
      expect((await open.apply(d)).data).toEqual((await applyEdit(image, d, options)).data);
      expect((await open.pixels(d)).data).toEqual((await applyEditPixels(image, d, options)).data);
    }
  });

  it('runs again only from the step that changes, once it is known which one that is', async () => {
    const { list, take } = counted();
    const open = openEdit(picture(), { filters: list });
    const at = (ev: number, sigma = 2) => doc([step('gaussianBlur', { sigma }), step('exposure', { ev }, { mask: mask(3) }), step('invert')]);
    await open.pixels(at(0.1));
    expect(take()).toEqual(['gaussianBlur', 'exposure', 'invert']);
    await open.pixels(at(0.2));
    take();
    await open.pixels(at(0.3));
    expect(take()).toEqual(['exposure', 'invert']);
    await open.pixels(at(0.3));
    await open.pixels(at(0.3));
    take();
    await open.pixels(at(0.3)); // nothing changed
    expect(take()).toEqual([]);
    await open.pixels(at(0.3, 4)); // before what was kept
    expect(take()).toEqual(['gaussianBlur', 'exposure', 'invert']);
  });

  it('a LUT read again with the same table is the same LUT', async () => {
    const { list, take } = counted();
    const lut = (): Lut => ({ size: 2, data: Float32Array.from({ length: 24 }, (_, i) => (i % 5) / 4), domainMin: [0, 0, 0], domainMax: [1, 1, 1] });
    const open = openEdit(picture(), { filters: list, resolveLut: lut });
    const at = (ev: number) => doc([step('applyLut', { look: { ref: 'x' } }), step('exposure', { ev })]);
    for (const ev of [0.1, 0.2]) await open.pixels(at(ev));
    take();
    await open.pixels(at(0.3));
    expect(take()).toEqual(['exposure']);
  });

  it('a LUT with the same table over another domain is another LUT', async () => {
    const image = picture();
    let top = 1;
    const resolveLut = (): Lut => ({ size: 2, data: Float32Array.from({ length: 24 }, (_, i) => (i % 5) / 4), domainMin: [0, 0, 0], domainMax: [top, top, top] });
    const open = openEdit(image, { filters, resolveLut });
    const d = doc([step('applyLut', { look: { ref: 'x' } })]);
    const first = await open.apply(d);
    top = 2;
    const second = await open.apply(d);
    expect(second.data).not.toEqual(first.data);
    expect(second.data).toEqual((await applyEdit(image, d, { filters, resolveLut })).data);
  });

  it('follows a chain that reads another input, and one that reads another node', async () => {
    const images = { a: picture(), b: picture(17, 11) };
    const options = { filters, scale: { a: 1, b: 0.5 } };
    const open = openEdit(images, options);
    const graph = (from: string, ev: number) => ({
      version: 3,
      inputs: { a: {}, b: {} },
      nodes: [
        { id: 'first', from, steps: [step('exposure', { ev })] },
        { id: 'second', from: 'first', steps: [step('gaussianBlur', { sigma: 2 })] },
      ],
    });
    for (const d of [graph('a', 0.1), graph('a', 0.1), graph('a', 0.8), graph('b', 0.8), graph('a', 0.8)]) expect((await open.apply(d)).data).toEqual((await applyEdit(images, d, options)).data);
  });

  it('runs one render at a time, in the order asked', async () => {
    let running = 0;
    const image = picture();
    const cpu: NonNullable<ApplyEditOptions['cpu']> = async (steps, img, { scale }) => {
      expect(++running).toBe(1);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return runChainCpu(steps, img, { scale, fast: true });
    };
    const open = openEdit(image, { filters, cpu });
    const docs = [0.1, 0.2, 0.3].map((ev) => doc([step('gaussianBlur'), step('exposure', { ev })]));
    const out = await Promise.all(docs.map((d) => open.apply(d)));
    for (const [i, d] of docs.entries()) expect(out[i]!.data).toEqual((await applyEdit(image, d, { filters })).data);
  });

  it('what it answers is the caller\'s: writing to it changes no later render', async () => {
    const image = picture();
    const open = openEdit(image, { filters });
    const geometry = { rotate: 0, flipH: true, flipV: false, straighten: 0, crop: { x: 0, y: 0, width: 1, height: 1 } };
    // What is kept: the input of an empty chain, framed or not, and the image after all the steps.
    for (const d of [doc([]), doc([], { geometry }), doc([step('exposure', { ev: 1 })])]) {
      const expected = (await applyEdit(image, d, { filters })).data;
      for (let i = 0; i < 4; i++) {
        const out = await open.apply(d);
        expect(out.data).toEqual(expected);
        out.data.fill(7);
      }
    }
    expect(image.data).toEqual(picture().data);
  });

  it('keeps working after a bad document, and tells the executor which steps it is given', async () => {
    const cpu = vi.fn<NonNullable<ApplyEditOptions['cpu']>>(async (steps, image) => applyEdit(image, doc(steps.map((s) => step(s.filter.id, s.params))), { filters }));
    const open = openEdit(picture(), { filters, cpu });
    const at = (ev: number) => doc([step('invert', {}, { enabled: false }), step('gaussianBlur'), step('exposure', { ev })]);
    await open.pixels(at(1));
    await expect(open.pixels(doc([step('nope')]))).rejects.toThrow(/nope/);
    await open.pixels(at(2));
    await open.pixels(at(3));
    expect(cpu.mock.calls.map(([steps, , c]) => [c.from, steps.length])).toEqual([[0, 2], [0, 1], [1, 1], [1, 1]]);
  });

  it('close() lets the renders under way finish and refuses the next', async () => {
    const open = openEdit(picture(), { filters });
    const last = open.pixels(doc([step('invert')]));
    open.close();
    open.close();
    expect((await last).width).toBe(31);
    await expect(open.pixels(doc([]))).rejects.toThrow(/closed/);
  });
});
