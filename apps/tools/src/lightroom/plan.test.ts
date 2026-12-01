import { applyLutCpu, parseCube, parseEdit } from '@rullino/core';
import { filters } from '@rullino/filters';
import { resolveLookLut } from '@rullino/presets';
import { describe, expect, it } from 'vitest';
import { convertPreset, presetFiles, reportText } from './plan';

const xmp = (attrs: string) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" ${attrs}><crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Faded Film</rdf:li></rdf:Alt></crs:Name></rdf:Description></rdf:RDF></x:xmpmeta>`;

describe('convertPreset', () => {
  it('gives the edit document, a .cube of its colour steps and the report', () => {
    const c = convertPreset(xmp('crs:Exposure2012="+0.60" crs:Saturation="-100" crs:Texture="+20"'), 'Faded Film (v2).xmp');
    expect(c.name).toBe('Faded Film');
    expect(c.stem).toBe('faded-film-v2');
    expect(() => parseEdit(JSON.parse(c.json), { filters, resolveLut: resolveLookLut })).not.toThrow();
    const lut = parseCube(c.cube!);
    // Saturation -100 and +0.6 EV: a mid grey gets brighter and stays grey.
    const [r, g, b] = applyLutCpu(lut, 0.4, 0.4, 0.4);
    expect(r).toBeGreaterThan(0.4);
    expect(Math.abs(r - g)).toBeLessThan(1e-3);
    expect(Math.abs(g - b)).toBeLessThan(1e-3);
    expect(c.report.find((i) => i.setting === 'Texture')?.status).toBe('dropped');
  });

  it('leaves what a LUT cannot hold (vignette, grain, clarity) out of the .cube and names it', () => {
    const c = convertPreset(xmp('crs:Contrast2012="+30" crs:PostCropVignetteAmount="-40" crs:GrainAmount="30" crs:Clarity2012="+40"'), 'a.xmp');
    expect(c.skipped).toEqual(expect.arrayContaining(['Vignette', 'Grain', 'Unsharp mask']));
    expect(c.cube).toBeDefined();
    expect(JSON.parse(c.json).nodes[0].steps.map((s: { filter: string }) => s.filter)).toEqual(['contrast', 'unsharpMask', 'vignette', 'grain']);
  });

  it('has no .cube when nothing in the preset is a colour step', () => {
    expect(convertPreset(xmp('crs:GrainAmount="30"'), 'g.xmp').cube).toBeUndefined();
  });

  it('refuses a file that is not a preset', () => {
    expect(() => convertPreset('nope', 'x.xmp')).toThrow(/not a Lightroom preset/);
  });
});

describe('reportText', () => {
  it('lists the items that were not mapped exactly, one per line, with a summary first', () => {
    const c = convertPreset(xmp('crs:Exposure2012="+1.00" crs:Contrast2012="+20" crs:Dehaze="+10"'), 'a.xmp');
    const lines = reportText(c).split('\n');
    expect(lines[0]).toBe('Faded Film: 1 mapped, 1 approximated, 1 dropped');
    expect(lines.some((l) => /^approximated\s+Contrast2012 \(\+20\)/.test(l))).toBe(true);
    expect(lines.some((l) => /^dropped\s+Dehaze \(\+10\): no dehaze filter yet/.test(l))).toBe(true);
    expect(lines.some((l) => l.includes('Exposure2012'))).toBe(false);
  });
});

describe('presetFiles', () => {
  it('names the files of several presets, one folder level, unique names', () => {
    const a = convertPreset(xmp('crs:Saturation="-10"'), 'Same.xmp');
    const b = convertPreset(xmp('crs:Saturation="-20"'), 'same.XMP');
    const files = presetFiles([a, b]);
    expect(files.map((f) => f.name)).toEqual(['same.json', 'same.cube', 'same.report.txt', 'same-2.json', 'same-2.cube', 'same-2.report.txt']);
    expect(new TextDecoder().decode(files[0]!.data)).toBe(a.json);
  });
});
