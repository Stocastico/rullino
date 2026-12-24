import { createImage, createRasterMask, type Mask, type RasterMask } from '@rullino/core';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyBrush, fitRaster, renderMaskControls, setImageSize, setMaskSource, tools, wandAt } from './mask-ui';

const round = (o: unknown) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
const coverage = (m: Mask) => (m as RasterMask).raster.data.reduce((a, b) => a + b, 0);

afterEach(() => {
  Object.assign(tools, { tool: 'paint', radius: 0.04, hardness: 0.5, tolerance: 0.1, contiguous: true });
  setImageSize(1, 1);
});

describe('mask panel', () => {
  const setup = (initial: Mask | undefined, required = false) => {
    const root = document.createElement('div');
    document.body.append(root);
    let mask = initial;
    renderMaskControls(root, () => mask, (m) => (mask = m), required);
    const q = <T extends HTMLElement>(s: string) => root.querySelector<T>(s);
    const change = (el: HTMLElement | null, value: string | boolean, type = 'change') => {
      if (typeof value === 'boolean') (el as HTMLInputElement).checked = value;
      else (el as HTMLInputElement).value = value;
      el!.dispatchEvent(new Event(type));
    };
    return { root, q, change, mask: () => mask };
  };

  it('switches kinds keeping invert and opacity; required masks offer no "none"', () => {
    const { q, change, mask } = setup(undefined);
    change(q('[data-action=mask-kind]'), 'radial');
    expect(mask()?.kind).toBe('radial');
    change(q('[data-action=mask-invert]'), true);
    change(q('[data-action=mask-opacity]'), '0.4', 'input');
    change(q('[data-action=mask-feather]'), '0.1', 'input');
    expect(round(mask())).toMatchObject({ invert: true, opacity: 0.4, feather: 0.1 });
    change(q('[data-action=mask-kind]'), 'linear');
    expect(mask()).toMatchObject({ kind: 'linear', invert: true, opacity: 0.4 });
    change(q('[data-action=mask-kind]'), 'none');
    expect(mask()).toBeUndefined();
    const required = setup(emptyBrush(), true);
    expect([...required.q<HTMLSelectElement>('[data-action=mask-kind]')!.options].map((o) => o.value)).toEqual(['linear', 'radial', 'brush']);
  });

  it('offers the shape tools, with a hint', () => {
    const { q, root } = setup({ kind: 'raster', raster: createRasterMask(30, 10) });
    for (const [action, tool] of [['tool-rect', 'rect'], ['tool-ellipse', 'ellipse'], ['tool-lasso', 'lasso']] as const) {
      q<HTMLButtonElement>(`[data-action=${action}]`)!.click();
      expect(tools.tool).toBe(tool);
      expect(root.querySelector('.hint')!.textContent).toMatch(/drag|Drag/);
      expect(root.querySelector('[data-action=brush-size]')).toBeNull(); // no brush settings for a shape
    }
  });

  it('the Object tool starts a new object session when chosen and on "New object"', () => {
    const { q } = setup({ kind: 'raster', raster: createRasterMask(4, 4) });
    const before = tools.objectSession;
    q<HTMLButtonElement>('[data-action=tool-object]')!.click();
    expect([tools.tool, tools.objectSession]).toEqual(['object', before + 1]);
    q<HTMLButtonElement>('[data-action=object-new]')!.click();
    expect(tools.objectSession).toBe(before + 2);
  });

  it('brush masks have tools, size / hardness / tolerance settings, clear and refine', async () => {
    setImageSize(300, 100);
    const brush: RasterMask = { kind: 'raster', raster: createRasterMask(30, 10, new Float32Array(300).fill(1)) };
    const { q, change, mask } = setup(brush);
    change(q('[data-action=brush-size]'), '0.5', 'input');
    change(q('[data-action=brush-hardness]'), '0.9', 'input');
    expect([tools.radius, tools.hardness]).toEqual([0.125, 0.9]);
    q<HTMLButtonElement>('[data-action=tool-wand]')!.click();
    expect(tools.tool).toBe('wand');
    change(q('[data-action=wand-tolerance]'), '0.5', 'input');
    expect(tools.tolerance).toBe(0.25);
    q<HTMLButtonElement>('[data-action=mask-clear]')!.click();
    expect(coverage(mask()!)).toBe(0);
    // A cleared brush gets the image's size (never enlarged past it).
    expect([(mask() as RasterMask).raster.width, (mask() as RasterMask).raster.height]).toEqual([300, 100]);
    // Without an image source, refining does nothing.
    q<HTMLButtonElement>('[data-action=mask-refine]')!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(coverage(mask()!)).toBe(0);
  });

  it('the wand and refinement read the image at the raster size', async () => {
    setImageSize(20, 10);
    // Left half red, right half blue.
    const image = createImage(16, 8);
    for (let i = 0; i < 16 * 8; i++) image.data.set(i % 16 < 8 ? [1, 0, 0, 1] : [0, 0, 1, 1], i * 4);
    setMaskSource(async () => image);
    const empty = { kind: 'raster', raster: createRasterMask(4, 4) } as RasterMask;
    const fitted = fitRaster(empty);
    expect([fitted.raster.width, fitted.raster.height]).toEqual([20, 10]);
    expect(fitRaster(fitted)).toBe(fitted);
    const sizes: number[][] = [];
    setMaskSource(async (w, h) => {
      sizes.push([w, h]);
      return createImage(w, h, new Float32Array(w * h * 4).fill(1));
    });
    const selected = (await wandAt(empty, [0.25, 0.5], false)) as RasterMask;
    expect(sizes[0]).toEqual([20, 10]);
    expect(coverage(selected)).toBeGreaterThan(150);
    expect(coverage((await wandAt(selected, [0.25, 0.5], true))!)).toBe(0);
  });
});
