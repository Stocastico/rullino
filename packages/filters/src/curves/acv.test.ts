import { describe, expect, it } from 'vitest';
import { parseAcv } from './acv';
import { curves } from './index';
import { grey, px } from '../test-utils';
import { linearToSrgb, srgbToLinear } from '@rullino/core';

/** Builds an .acv: version 4, then per curve its (output, input) byte pairs as big-endian u16. */
function acv(curvesPoints: [number, number][][], version = 4): Uint8Array {
  const n = curvesPoints.reduce((a, c) => a + c.length, 0);
  const out = new DataView(new ArrayBuffer(4 + curvesPoints.length * 2 + n * 4));
  out.setUint16(0, version);
  out.setUint16(2, curvesPoints.length);
  let o = 4;
  for (const c of curvesPoints) {
    out.setUint16(o, c.length);
    o += 2;
    for (const [input, output] of c) {
      out.setUint16(o, output); // the pair is stored (output, input)
      out.setUint16(o + 2, input);
      o += 4;
    }
  }
  return new Uint8Array(out.buffer);
}

const ID: [number, number][] = [[0, 0], [255, 255]];

describe('parseAcv', () => {
  it('reads an identity file as four identity curves', () => {
    const c = parseAcv(acv([ID, ID, ID, ID]));
    for (const k of ['rgb', 'red', 'green', 'blue'] as const) expect(c[k]).toEqual([[0, 0], [1, 1]]);
  });

  it('reads (output, input) pairs: curve 0 is RGB, then red, green, blue', () => {
    const c = parseAcv(acv([[[0, 0], [64, 32], [255, 255]], ID, [[0, 51], [255, 255]], [[0, 0], [255, 128]]]));
    expect(c.rgb).toEqual([[0, 0], [64 / 255, 32 / 255], [1, 1]]);
    expect(c.red).toEqual([[0, 0], [1, 1]]);
    expect(c.green).toEqual([[0, 51 / 255], [1, 1]]);
    expect(c.blue).toEqual([[0, 0], [1, 128 / 255]]);
  });

  it('matches a hand-computed value through the filter', () => {
    // A red-only curve that halves red: 0.8 (encoded) -> 0.4.
    const c = parseAcv(acv([ID, [[0, 0], [255, 127.5 | 0]], ID, ID]));
    const [r, g] = px(curves, grey(srgbToLinear(0.8)), c).map((v, i) => (i < 3 ? linearToSrgb(v) : v));
    expect(r).toBeCloseTo(127 / 255 * 0.8, 3);
    expect(g).toBeCloseTo(0.8, 3);
  });

  it('accepts a file with fewer curves (the rest stay identity) and ignores a fifth one', () => {
    const only = parseAcv(acv([[[0, 10], [255, 255]]]));
    expect(only.rgb[0]).toEqual([0, 10 / 255]);
    expect(only.red).toEqual([[0, 0], [1, 1]]);
    expect(parseAcv(acv([ID, ID, ID, ID, [[0, 100], [255, 200]]])).blue).toEqual([[0, 0], [1, 1]]);
  });

  it('drops a curve point that repeats an input value (the last one wins) and an empty curve is the identity', () => {
    const c = parseAcv(acv([[[0, 0], [100, 50], [100, 70], [255, 255]], []]));
    expect(c.rgb).toEqual([[0, 0], [100 / 255, 70 / 255], [1, 1]]);
    expect(c.red).toEqual([[0, 0], [1, 1]]);
  });

  it('sorts unsorted points, and a single point becomes a curve through the ends', () => {
    expect(parseAcv(acv([[[255, 255], [0, 0], [128, 200]]])).rgb).toEqual([[0, 0], [128 / 255, 200 / 255], [1, 1]]);
    expect(parseAcv(acv([[[128, 200]]])).rgb).toEqual([[0, 0], [128 / 255, 200 / 255], [1, 1]]);
  });

  it('rejects malformed files with a clear message', () => {
    expect(() => parseAcv(new Uint8Array(2))).toThrow(/\.acv: file too short/);
    expect(() => parseAcv(acv([ID], 9))).toThrow(/\.acv: unsupported version 9/);
    expect(() => parseAcv(acv([ID, ID]).slice(0, 10))).toThrow(/\.acv: truncated/);
    expect(() => parseAcv(acv([Array.from({ length: 17 }, (_, i) => [i * 10, i * 10] as [number, number])]))).toThrow(/\.acv: .*17 points.*16/);
    expect(() => parseAcv(acv([[[0, 300], [255, 255]]]))).toThrow(/\.acv: value 300 is not in 0-255/);
  });
});
