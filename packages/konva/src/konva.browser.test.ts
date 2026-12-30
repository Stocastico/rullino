import { createRenderer, type Renderer } from '@rullino/web';
import Konva from 'konva';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachEdit, konvaFilter } from './index';

/** A 400 x 300 source: a horizontal grey ramp, opaque. */
function source(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  [c.width, c.height] = [400, 300];
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 400, 0);
  grad.addColorStop(0, '#202020');
  grad.addColorStop(1, '#c0c0c0');
  g.fillStyle = grad;
  g.fillRect(0, 0, 400, 300);
  return c;
}

const stages: Konva.Stage[] = [];
const renderers: Renderer[] = [];
afterEach(() => {
  for (const s of stages.splice(0)) s.destroy();
  for (const r of renderers.splice(0)) r.destroy();
  vi.restoreAllMocks();
});

/** A stage with one Konva.Image of the source, shown at `w` x `h` CSS pixels, pixel ratio 1. */
async function setup(w = 200, h = 150) {
  const container = document.createElement('div');
  document.body.append(container);
  const stage = new Konva.Stage({ container, width: 400, height: 300 });
  stages.push(stage);
  const layer = new Konva.Layer();
  stage.add(layer);
  const original = source();
  const node = new Konva.Image({ image: original, width: w, height: h });
  layer.add(node);
  const renderer = await createRenderer();
  renderers.push(renderer);
  return { stage, layer, node, original, renderer };
}

const brighter = (ev: number) => ({ version: 2, steps: [{ filter: 'exposure', params: { ev } }] });
/** Red channel of the shown image at its centre. */
const centreRed = (node: Konva.Image) => {
  const img = node.image() as HTMLCanvasElement;
  return img.getContext('2d')!.getImageData(img.width >> 1, img.height >> 1, 1, 1).data[0]!;
};

describe('attachEdit', () => {
  it('renders the edit at the size on screen and swaps the image in, redrawing the layer', async () => {
    const { node, layer, original, renderer } = await setup(200, 150);
    const draw = vi.spyOn(layer, 'batchDraw');
    const edit = await attachEdit(node, { renderer, pixelRatio: 1 });
    await edit.set({ ...brighter(1), output: { longSide: 50 } }); // output is for export only
    const shown = node.image() as HTMLCanvasElement;
    expect(shown).not.toBe(original);
    expect([shown.width, shown.height]).toEqual([200, 150]); // the on-screen size, not the source's 400 x 300
    const before = original.getContext('2d')!.getImageData(200, 150, 1, 1).data[0]!;
    expect(centreRed(node)).toBeGreaterThan(before + 20);
    expect(draw).toHaveBeenCalled();
  });

  it('follows the node: a larger node gets a larger preview, never beyond the source', async () => {
    const { node, renderer } = await setup(200, 150);
    const edit = await attachEdit(node, { renderer, pixelRatio: 1 });
    node.size({ width: 1000, height: 750 });
    await edit.set(brighter(0.5));
    expect([(node.image() as HTMLCanvasElement).width, (node.image() as HTMLCanvasElement).height]).toEqual([400, 300]);
  });

  it('renders a cropped edit at the size on screen, not at a fraction of it', async () => {
    const { node, renderer } = await setup(200, 150);
    const edit = await attachEdit(node, { renderer, pixelRatio: 1 });
    const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    await edit.set({ ...brighter(0.5), geometry: { rotate: 0, flipH: false, flipV: false, straighten: 0, crop } });
    // The crop is half the source (200 x 150 pixels of it) and fills the 200 x 150 node: the preview
    // must be made from the source at full size, or it is a 100 x 75 picture stretched to twice that.
    expect([(node.image() as HTMLCanvasElement).width, (node.image() as HTMLCanvasElement).height]).toEqual([200, 150]);
  });

  it('a turned crop counts the turned proportions', async () => {
    const { node, renderer } = await setup(150, 200);
    const edit = await attachEdit(node, { renderer, pixelRatio: 1 });
    const crop = { x: 0, y: 0, width: 0.5, height: 1 };
    await edit.set({ ...brighter(0.5), geometry: { rotate: 90, flipH: false, flipV: false, straighten: 0, crop } });
    // Turned: 300 x 400, cropped to its left half: 150 x 400 of the source's pixels, shown at 150 x 200.
    const shown = node.image() as HTMLCanvasElement;
    expect(shown.height).toBe(200);
    expect(shown.width).toBe(75);
  });

  it('recovers after a failed render instead of caching the failure', async () => {
    const { node, renderer } = await setup();
    const edit = await attachEdit(node, { renderer, pixelRatio: 1 });
    vi.spyOn(renderer, 'apply').mockRejectedValueOnce(new Error('boom'));
    await expect(edit.set(brighter(1))).rejects.toThrow('boom');
    await edit.set(brighter(1));
    expect(node.image()).toBeInstanceOf(HTMLCanvasElement);
    expect((node.image() as HTMLCanvasElement).width).toBe(200);
  });

  it('renders only the latest of quick successive edits', async () => {
    const { node, renderer } = await setup();
    const edit = await attachEdit(node, { renderer, pixelRatio: 1 });
    const { open } = renderer;
    const pixels = vi.fn();
    vi.spyOn(renderer, 'open').mockImplementation((...args) => {
      const image = open(...args);
      return { ...image, pixels: (doc) => (pixels(), image.pixels(doc)) };
    });
    await Promise.all([edit.set(brighter(0.5)), edit.set(brighter(1)), edit.set(brighter(1.5)), edit.set(brighter(-2))]);
    expect(pixels.mock.calls.length).toBeLessThanOrEqual(2); // the first, then only the last
    const last = centreRed(node);
    await edit.set(brighter(-2));
    expect(centreRed(node)).toBe(last);
  });

  it('keeps one image open: the same while the size on screen is, closed when it changes and by detach()', async () => {
    const { node, renderer } = await setup();
    const { open } = renderer;
    const closed: number[] = [];
    let opened = 0;
    vi.spyOn(renderer, 'open').mockImplementation((...args) => {
      const n = ++opened;
      const image = open(...args);
      return { ...image, close: () => (closed.push(n), image.close()) };
    });
    const edit = await attachEdit(node, { renderer, pixelRatio: 1 });
    await edit.set(brighter(0.5));
    await edit.set(brighter(1));
    expect([opened, closed]).toEqual([1, []]);
    node.size({ width: 300, height: 225 });
    await edit.set(brighter(1));
    expect([opened, closed]).toEqual([2, [1]]);
    edit.detach();
    await vi.waitFor(() => expect(closed).toEqual([1, 2]));
    // An edit still waiting when the node is let go opens nothing, as nobody would close it.
    const other = await attachEdit(node, { renderer, pixelRatio: 1 });
    const waiting = other.set(brighter(1));
    other.detach();
    await waiting;
    expect(opened).toBe(2);
  });

  it('exports at full resolution as the document says, and detach() restores the original', async () => {
    const { node, original, renderer } = await setup();
    const edit = await attachEdit(node, { renderer, pixelRatio: 1 });
    await edit.set(brighter(1));
    const blob = await edit.export({ ...brighter(1), output: { format: 'png' } });
    const bmp = await createImageBitmap(blob);
    expect([bmp.width, bmp.height]).toEqual([400, 300]);
    edit.detach();
    expect(node.image()).toBe(original);
  });

  it('needs an image to edit', async () => {
    const { renderer } = await setup();
    await expect(attachEdit(new Konva.Image({ image: undefined }), { renderer })).rejects.toThrow(/image/);
  });

  it('konvaFilter is a plain Konva filter: node.filters() and cache() apply it, and clearing the cache removes it', async () => {
    const { node, original } = await setup(400, 300);
    const red = (c: HTMLCanvasElement, x: number, y: number) => c.getContext('2d')!.getImageData(x, y, 1, 1).data[0]!;
    const before = red(original, 200, 150);
    // Konva calls it with the node's ImageData; filters registered by name are looked up the same way.
    (Konva.Filters as Record<string, unknown>).RullinoBrighter = konvaFilter(brighter(1));
    node.filters([(Konva.Filters as unknown as Record<string, (d: ImageData) => void>).RullinoBrighter!]);
    node.cache();
    const after = red(node.toCanvas({ pixelRatio: 1 }) as HTMLCanvasElement, 200, 150);
    expect(after).toBeGreaterThan(before + 20);
    // The same pixels as the filter applied by hand to the source.
    const data = original.getContext('2d')!.getImageData(0, 0, 400, 300);
    konvaFilter(brighter(1))(data);
    expect(Math.abs(after - data.data[(150 * 400 + 200) * 4]!)).toBeLessThanOrEqual(1);
    node.clearCache();
    node.filters([]);
    expect(red(node.toCanvas({ pixelRatio: 1 }) as HTMLCanvasElement, 200, 150)).toBe(before);
  });
});
