import { afterEach, describe, expect, it, vi } from 'vitest';
import { samples } from './samples';

afterEach(() => vi.restoreAllMocks());

describe('samples', () => {
  it('generated test images have their sizes; photos fetch next to the page', async () => {
    for (const s of samples.filter((s) => s.group === 'Test images')) {
      const img = (await s.make()) as ImageData;
      expect(img.width * img.height).toBeGreaterThan(1000);
    }
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Blob(['x']), { status: 200 }));
    const photo = samples.find((s) => s.group === 'Photos')!;
    expect(await photo.make()).toBeInstanceOf(Blob);
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/samples\/river\.jpg$/);
    fetchMock.mockResolvedValue(new Response('', { status: 404 }));
    await expect(photo.make()).rejects.toThrow(/404/);
  });
});
