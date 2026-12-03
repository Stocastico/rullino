import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyEdit, createImage, parseChain, parseEdit } from '@rullino/core';
import { filters } from '@rullino/filters';
import { describe, expect, it } from 'vitest';
import { resolveLookLut } from './looks';


// Every ```json block of the edit-document reference is a complete document: it must parse, and render.
const doc = fileURLToPath(new URL('../../../docs/edit-document.md', import.meta.url));
const text = readFileSync(doc, 'utf8').replace(/\r\n/g, '\n'); // a Windows checkout may have CRLF line ends
const blocks = [...text.matchAll(/^```json\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);
// Version 3 graphs (several inputs or nodes): ```json graph.
const graphs = [...text.matchAll(/^```json graph\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

describe('docs/edit-document.md', () => {
  it('has examples', () => expect(blocks.length).toBeGreaterThanOrEqual(5));
  blocks.forEach((json, i) => {
    it(`example ${i + 1} parses and renders`, async () => {
      const edit = JSON.parse(json);
      parseChain(edit, { filters, resolveLut: resolveLookLut });
      const image = createImage(8, 6);
      for (let p = 0; p < 48; p++) image.data.set([0.2, 0.4, 0.6, 1], p * 4);
      const out = await applyEdit(image, edit, { filters, resolveLut: resolveLookLut });
      expect(out.width).toBeGreaterThan(0);
    });
  });
});

describe('docs/edit-document.md, version 3 graphs', () => {
  it('has examples', () => expect(graphs.length).toBeGreaterThanOrEqual(2));
  graphs.forEach((json, i) => {
    it(`graph ${i + 1} parses and renders, one 8x6 image per input`, async () => {
      const edit = JSON.parse(json);
      const graph = parseEdit(edit, { filters, resolveLut: resolveLookLut });
      const sources = Object.fromEntries(graph.inputs.map((name, k) => {
        const image = createImage(8, 6);
        for (let p = 0; p < 48; p++) image.data.set([0.2 + 0.2 * k, 0.4, 0.6 - 0.2 * k, 1], p * 4);
        return [name, image];
      }));
      const out = await applyEdit(sources, edit, { filters, resolveLut: resolveLookLut });
      expect(out.width).toBeGreaterThan(0);
    });
  });
});
