import { applyEdit, createGpuContext, createImage } from '@rullino/core';
import { openEdit, poolStats } from '@rullino/core/internal';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filters } from './index';

const image = createImage(45, 29, Float32Array.from({ length: 45 * 29 * 4 }, (_, i) => (i % 4 === 3 ? 1 : ((i * 37) % 101) / 100)));
const step = (filter: string, params = {}, more = {}) => ({ filter, params, ...more });
const doc = (steps: unknown[], more = {}) => ({ version: 2, steps, ...more });
const mask = (v: number) => ({ kind: 'raster', width: 45, height: 29, data: btoa(String.fromCharCode(...Array.from({ length: 45 * 29 }, (_, i) => (i + v) % 256))) });
const geometry = { rotate: 0, flipH: true, flipV: false, straighten: 0, crop: { x: 0, y: 0, width: 0.6, height: 1 } };
const blur = step('gaussianBlur', { sigma: 2 });

afterEach(() => void vi.restoreAllMocks());

describe('openEdit on the GPU', () => {
  it('gives what applyEdit gives, whatever was rendered before', async () => {
    const gpu = await createGpuContext();
    const open = openEdit(image, { filters, gpu, scale: 0.5 });
    const series = [
      doc([blur, step('exposure', { ev: 1 }, { mask: mask(0) })]),
      doc([blur, step('exposure', { ev: 1 }, { mask: mask(8) })]),
      doc([blur], { geometry }),
      doc([blur, step('exposure', { ev: 1 })], { geometry }),
      doc([]),
      doc([], { output: { longSide: 20 } }),
      { version: 3, inputs: { photo: {} }, nodes: [{ id: 'a', from: 'photo', steps: [blur] }, { id: 'b', from: 'a', steps: [step('invert')] }, { id: 'c', kind: 'mix', from: ['a', 'b'], amount: 0.4 }] },
      doc([blur]),
    ];
    for (const d of series) expect((await open.apply(d)).data).toEqual((await applyEdit(image, d, { filters, gpu, scale: 0.5 })).data);
    // Asked together: each gets its own.
    const [a, b] = await Promise.all([open.apply(doc([blur, step('invert')])), open.apply(doc([blur]))]);
    expect(a.data).not.toEqual(b.data);
    expect(b.data).toEqual((await applyEdit(image, doc([blur]), { filters, gpu, scale: 0.5 })).data);
    open.close();
    gpu.device.destroy();
  });

  it('uploads the image once and runs only the steps from the one that changed', async () => {
    const gpu = await createGpuContext();
    const upload = vi.spyOn(GPUQueue.prototype, 'writeTexture');
    const pass = vi.spyOn(GPUCommandEncoder.prototype, 'beginComputePass');
    const draw = vi.spyOn(GPUCommandEncoder.prototype, 'beginRenderPass');
    const passes = async (f: () => Promise<unknown>) => {
      pass.mockClear();
      draw.mockClear();
      await f();
      return pass.mock.calls.length + draw.mock.calls.length;
    };
    const open = openEdit(image, { filters, gpu });
    const at = (ev: number) => doc([blur, step('exposure', { ev }, { mask: mask(1) })], { geometry });
    const first = await passes(() => open.apply(at(0.1)));
    upload.mockClear();
    const next = await passes(() => open.apply(at(0.2)));
    expect(next).toBeLessThan(first);
    expect(upload).not.toHaveBeenCalled(); // neither the image nor the mask
    expect(await passes(() => open.apply(at(0.2)))).toBe(0);
    open.close();
    gpu.device.destroy();
  });

  /** Working textures made and not destroyed. */
  function textures() {
    const alive = new Set<GPUTexture>();
    let made = 0;
    const { createTexture } = GPUDevice.prototype;
    vi.spyOn(GPUDevice.prototype, 'createTexture').mockImplementation(function (this: GPUDevice, d) {
      const t = createTexture.call(this, d);
      if (d.format !== 'rgba16float') return t;
      made++;
      alive.add(t);
      const destroy = t.destroy.bind(t);
      t.destroy = () => (alive.delete(t), destroy());
      return t;
    });
    return { alive, made: () => made };
  }
  const node = (id: string, from: string, steps: unknown[], more = {}) => ({ id, from, steps, ...more });
  const graph = (...nodes: unknown[]) => ({ version: 3, inputs: { p: {} }, nodes });

  it('close() waits for the render under way and gives every texture back; a node no longer there gives its own at once', async () => {
    const gpu = await createGpuContext();
    const { alive, made } = textures();
    const open = openEdit(image, { filters, gpu });
    await open.apply(graph(node('x', 'p', [blur], { geometry })));
    const before = made();
    await open.apply(graph(node('y', 'p', [blur], { geometry })));
    expect(made()).toBe(before);
    expect(poolStats(gpu).free).toBeLessThan(alive.size);
    open.close();
    const other = openEdit(image, { filters, gpu });
    const last = other.apply(doc([blur]));
    other.close();
    expect((await last).data).toEqual((await applyEdit(image, doc([blur]), { filters, gpu })).data);
    await new Promise((r) => setTimeout(r, 0));
    expect(poolStats(gpu).free).toBe(alive.size);
    gpu.device.destroy();
  });

  it('a deeper chain follows what it reads, and renders asked together do not mix', async () => {
    const gpu = await createGpuContext();
    const open = openEdit(image, { filters, gpu });
    const two = (ev: number) => graph(node('edit', 'p', [step('exposure', { ev })]), node('then', 'edit', [blur]), node('last', 'then', [step('invert')]));
    const docs = [two(0.1), two(0.9), doc([blur, step('invert')]), two(0.4)];
    for (const d of docs) expect((await open.apply(d)).data).toEqual((await applyEdit(image, d, { filters, gpu })).data);
    const together = await Promise.all(docs.map((d) => open.apply(d)));
    for (const [i, d] of docs.entries()) expect(together[i]!.data).toEqual((await applyEdit(image, d, { filters, gpu })).data);
    open.close();
    gpu.device.destroy();
  });

  it('with a memory budget, a graph of several nodes keeps only the image, and a render in tiles nothing', async () => {
    const gpu = await createGpuContext();
    const { alive } = textures();
    const open = openEdit(createImage(300, 200), { filters, gpu, memoryBudget: 8e6 });
    await open.apply(doc([blur]));
    expect(alive.size - poolStats(gpu).free).toBe(2); // the image and the blurred one
    await open.apply(graph(node('edit', 'p', [blur]), node('b', 'edit', [blur])));
    expect(alive.size - poolStats(gpu).free).toBe(1);
    const onTiling = vi.fn();
    const tiled = openEdit(createImage(300, 200), { filters, gpu, memoryBudget: 5e6, onTiling });
    await tiled.apply(doc([]));
    expect(onTiling).not.toHaveBeenCalled();
    expect(alive.size - poolStats(gpu).free).toBe(2);
    await tiled.apply(doc(Array(12).fill(step('gaussianBlur', { sigma: 0.5 }))));
    expect(onTiling).toHaveBeenCalled();
    expect(alive.size - poolStats(gpu).free).toBe(1);
    gpu.device.destroy();
  });

  it('an image over the memory budget is rendered in tiles as without opening it', async () => {
    const gpu = await createGpuContext();
    const big = createImage(700, 500, Float32Array.from({ length: 700 * 500 * 4 }, (_, i) => (i % 4 === 3 ? 1 : ((i * 37) % 101) / 100)));
    const onTiling = vi.fn();
    const options = { filters, gpu, memoryBudget: 8e6, onTiling };
    const open = openEdit(big, options);
    const out = await open.apply(doc([blur]));
    expect(onTiling).toHaveBeenCalledTimes(1);
    expect(out.data).toEqual((await applyEdit(big, doc([blur]), options)).data);
    open.close();
    gpu.device.destroy();
  });
});
