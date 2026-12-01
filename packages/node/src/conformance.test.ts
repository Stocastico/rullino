// The conformance suite of the edit document (spec/conformance): documents that must parse or be
// refused with a given message, and documents that must render to a reference within a tolerance,
// on the CPU references and on whatever backend the Node renderer picks. `RULLINO_WRITE_CONFORMANCE=1`
// rewrites the reference images from the CPU references (a deliberate change only).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodePng } from '@rullino/codecs';
import { applyEdit, createImage, decodeSrgb8, encodePng, encodeSrgb16, parseEdit, ParseError, type LinearImage } from '@rullino/core';
import { filters } from '@rullino/filters';
import { resolveLookLut } from '@rullino/presets';
import { describe, expect, it } from 'vitest';
import { createRenderer } from './renderer';

const root = fileURLToPath(new URL('../../../spec/conformance/', import.meta.url));
const read = (path: string) => readFileSync(root + path);
const json = (path: string) => JSON.parse(read(path).toString('utf8'));

interface Manifest {
  inputs: Record<string, { width: number; height: number }>;
  parse: { id: string; document: string; result: 'valid' | 'invalid'; error?: string }[];
  render: { id: string; document: string; inputs: Record<string, string>; reference: string; tolerance: { abs: number; rel: number } }[];
}
const manifest: Manifest = json('manifest.json');

/** The input images, built from the patterns the manifest describes in words. */
function input(name: string): LinearImage {
  const { width: w, height: h } = manifest.inputs[name]!;
  const bytes = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let rgb: number[];
      if (name === 'checker') rgb = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? [230, 60, 40] : [30, 90, 200];
      else {
        rgb = [Math.round((255 * x) / (w - 1)), Math.round((255 * y) / (h - 1)), Math.round((255 * (x + y)) / (w + h - 2))];
        if (name === 'ramp-inverse') rgb = rgb.map((v) => 255 - v);
      }
      bytes.set([...rgb, 255], i);
    }
  return decodeSrgb8(bytes, w, h);
}

describe('conformance: parsing', () => {
  for (const c of manifest.parse) {
    it(`${c.id} is ${c.result}`, () => {
      const parse = () => parseEdit(json(c.document), { filters, resolveLut: resolveLookLut });
      if (c.result === 'valid') expect(parse).not.toThrow();
      else {
        expect(parse).toThrow(ParseError);
        expect(parse).toThrow(c.error!);
      }
    });
  }
});

/** Within `abs + rel * |reference|` per channel, on encoded values in [0, 1]. */
function within(got: Uint16Array, want: Uint16Array, tol: { abs: number; rel: number }) {
  expect(got.length).toBe(want.length);
  let worst = 0;
  for (let i = 0; i < got.length; i++) {
    const [g, w] = [got[i]! / 65535, want[i]! / 65535];
    worst = Math.max(worst, Math.abs(g - w) - tol.rel * Math.abs(w));
  }
  expect(worst).toBeLessThanOrEqual(tol.abs);
}

describe('conformance: rendering', () => {
  const sources = (c: Manifest['render'][number]) => Object.fromEntries(Object.entries(c.inputs).map(([k, v]) => [k, input(v)]));
  const renderer = createRenderer({ resolveLut: resolveLookLut });

  for (const c of manifest.render) {
    it(`${c.id} matches its reference on the CPU references`, { timeout: 60_000 }, async () => {
      const out = await applyEdit(sources(c), json(c.document), { filters, resolveLut: resolveLookLut });
      const got = encodeSrgb16(out);
      if (process.env.RULLINO_WRITE_CONFORMANCE === '1') {
        mkdirSync(root + 'references', { recursive: true });
        writeFileSync(root + c.reference, await encodePng(out.width, out.height, got));
      }
      const ref = await decodePng(new Uint8Array(read(c.reference)));
      expect(ref.bitDepth).toBe(16);
      expect([ref.width, ref.height]).toEqual([out.width, out.height]);
      within(got, ref.data as Uint16Array, c.tolerance);
    });

    // The renderer takes one image (documents with several inputs go through applyEdit, above).
    it.runIf(Object.keys(c.inputs).length === 1)(`${c.id} matches its reference on the Node renderer`, { timeout: 60_000 }, async () => {
      const r = await renderer;
      const out = await r.apply(Object.values(sources(c))[0]!, json(c.document));
      const ref = await decodePng(new Uint8Array(read(c.reference)));
      within(encodeSrgb16(out), ref.data as Uint16Array, c.tolerance);
    });
  }
});
