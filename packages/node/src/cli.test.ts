import { link, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { editXmp, encodeJpeg, readExif, readMetadata, readXmpEdit, writeMetadata } from '@rullino/codecs';
import { fileURLToPath } from 'node:url';
import { runCli } from './cli';

/** A small opaque PNG of one colour. */
const photo = (r: number, g: number, b: number, w = 40, h = 20) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } }).png().toBuffer();

async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), 'rullino-cli-'));
  await mkdir(join(dir, 'in'));
  await writeFile(join(dir, 'in', 'a.png'), await photo(200, 100, 50));
  await writeFile(join(dir, 'in', 'b.png'), await photo(10, 200, 90, 30, 30));
  await writeFile(join(dir, 'in', 'notes.txt'), 'not an image');
  await writeFile(join(dir, 'edit.json'), JSON.stringify({ version: 2, steps: [{ filter: 'invert', params: {} }] }));
  return dir;
}
const run = async (args: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(args, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
};
const pixel = async (file: string) => Array.from((await sharp(await readFile(file)).raw().toBuffer()).subarray(0, 3));

describe('rullino CLI', { timeout: 60_000 }, () => {
  it('renders an edit file onto a folder, skipping what is not an image', async () => {
    const dir = await workspace();
    const r = await run(['render', '--edit', join(dir, 'edit.json'), join(dir, 'in'), '-o', join(dir, 'out'), '--backend', 'cpu']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect((await readdir(join(dir, 'out'))).sort()).toEqual(['a.png', 'b.png']);
    const [red, green, blue] = await pixel(join(dir, 'out', 'a.png'));
    expect(Math.abs(red! - 55)).toBeLessThan(3); // inverted: 255 - 200
    expect(Math.abs(green! - 155)).toBeLessThan(3);
    expect(Math.abs(blue! - 205)).toBeLessThan(3);
    expect(r.out).toContain('2 photos');
  });

  it('renders a named look on single files, with format and size overrides', async () => {
    const dir = await workspace();
    const r = await run(['render', '--look', 'golden', join(dir, 'in', 'a.png'), '-o', join(dir, 'out'), '--format', 'jpeg', '--long-side', '20', '--backend', 'cpu']);
    expect(r.code).toBe(0);
    expect(await readdir(join(dir, 'out'))).toEqual(['a.jpg']);
    const info = await sharp(await readFile(join(dir, 'out', 'a.jpg'))).metadata();
    expect([info.format, info.width, info.height]).toEqual(['jpeg', 20, 10]);
  });

  it('renders a version 3 graph (resize, then a chain), with --long-side merged into its output', async () => {
    const dir = await workspace();
    const graph = {
      version: 3,
      inputs: { photo: {} },
      nodes: [
        { id: 'small', kind: 'resize', from: 'photo', longSide: 20 },
        { id: 'inverted', from: 'small', steps: [{ filter: 'invert', params: {} }] },
      ],
      output: { node: 'inverted', format: 'png' },
    };
    await writeFile(join(dir, 'graph.json'), JSON.stringify(graph));
    const r = await run(['render', '--edit', join(dir, 'graph.json'), join(dir, 'in', 'a.png'), '-o', join(dir, 'out'), '--backend', 'cpu']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const info = await sharp(await readFile(join(dir, 'out', 'a.png'))).metadata();
    expect([info.width, info.height]).toEqual([20, 10]);
    const [red] = await pixel(join(dir, 'out', 'a.png'));
    expect(Math.abs(red! - 55)).toBeLessThan(3);
    const smaller = await run(['render', '--edit', join(dir, 'graph.json'), join(dir, 'in', 'a.png'), '-o', join(dir, 'out2'), '--long-side', '8', '--backend', 'cpu']);
    expect(smaller.code).toBe(0);
    expect((await sharp(await readFile(join(dir, 'out2', 'a.png'))).metadata()).width).toBe(8);
  });

  it('--strip-metadata strips it all, =gps / =personal (comma-separated) only those; without it, everything stays', async () => {
    const dir = await workspace();
    const source = fileURLToPath(new URL('../../codecs/test/metadata/photo.jpg', import.meta.url));
    const out = async (flags: string[]) => {
      const target = join(dir, `out-${flags.join('-').replace(/[^a-z]/g, '') || 'keep'}`);
      const r = await run(['render', '--look', 'golden', source, '-o', target, '--format', 'jpeg', '--backend', 'cpu', ...flags]);
      expect(r.err).toBe('');
      return readMetadata(new Uint8Array(await readFile(join(target, 'photo.jpg'))));
    };
    const kept = await out([]);
    expect(readExif(kept.exif!).some((e) => e.ifd === 'gps')).toBe(true);
    expect(kept.xmp).toContain('Jane Photographer');
    expect(readXmpEdit(kept.xmp!)).toBeDefined();
    expect(Object.keys(await out(['--strip-metadata']))).toEqual(['icc']);
    const gps = await out(['--strip-metadata=gps']);
    expect(readExif(gps.exif!).some((e) => e.ifd === 'gps')).toBe(false);
    expect(gps.xmp).toContain('Jane Photographer');
    const both = await out(['--strip-metadata=gps,personal']);
    expect(both.xmp).not.toContain('Jane Photographer');
    expect(readExif(both.exif!).some((e) => e.ifd === 'gps')).toBe(false);
    const bad = await run(['render', '--look', 'golden', source, '-o', join(dir, 'x'), '--strip-metadata=faces']);
    expect([bad.code, bad.err]).toEqual([2, expect.stringMatching(/--strip-metadata.*gps.*personal/)]);
  });

  it('info prints what a photo carries, and the edit document it was rendered with', async () => {
    const dir = await workspace();
    const source = fileURLToPath(new URL('../../codecs/test/metadata/photo.jpg', import.meta.url));
    const plain = await run(['info', source]);
    expect(plain.code).toBe(0);
    for (const line of ['jpeg', 'RullinoCam Test Model 1', '2026:11:25 09:30:00', 'orientation 6', 'GPS: yes', 'ICC profile', 'edit document: none']) expect(plain.out).toContain(line);
    await run(['render', '--look', 'golden', source, '-o', join(dir, 'out'), '--format', 'jpeg', '--backend', 'cpu']);
    const rendered = await run(['info', join(dir, 'out', 'photo.jpg')]);
    expect(rendered.out).toContain('orientation 1');
    const json = rendered.out.slice(rendered.out.indexOf('{'));
    expect(JSON.parse(json).nodes).toBeDefined();
    expect((await run(['info'])).code).toBe(2);
    const missing = await run(['info', join(dir, 'nope.jpg')]);
    expect([missing.code, missing.err]).toEqual([1, expect.stringContaining('nope.jpg')]);
  });

  it('info on photos without EXIF, with blocks it cannot read, and with an edit that is not JSON', async () => {
    const dir = await workspace();
    const none = await run(['info', join(dir, 'in', 'a.png')]);
    expect(none.out).toContain('EXIF: none');
    expect(none.out).toContain('XMP: none');
    expect(none.out).toContain('IPTC: none');
    const jpeg = encodeJpeg({ width: 2, height: 2, data: new Uint8Array(16) });
    const odd = (await writeMetadata(jpeg, { exif: Uint8Array.from([0x49, 0x49, 42, 0, 99, 0, 0, 0]), iptc: Uint8Array.of(7, 7, 7), xmp: editXmp(undefined, { edit: 'not json {' }) })).bytes;
    await writeFile(join(dir, 'odd.jpg'), odd);
    const r = await run(['info', join(dir, 'odd.jpg')]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/EXIF: unreadable/);
    expect(r.out).toContain('IPTC: unreadable');
    expect(r.out).toContain('edit document:\nnot json {');
    // No DateTimeOriginal: the date comes from IFD0's DateTime.
    const date = Uint8Array.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x32, 0x01, 2, 0, 20, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0, ...new TextEncoder().encode('2020:01:02 03:04:05\0')]);
    await writeFile(join(dir, 'date.jpg'), (await writeMetadata(jpeg, { exif: date })).bytes);
    expect((await run(['info', join(dir, 'date.jpg')])).out).toContain('taken: 2020:01:02 03:04:05');
  });

  it('lists the looks', async () => {
    const r = await run(['looks']);
    expect(r.code).toBe(0);
    expect(r.out.split('\n')).toContain('golden');
  });

  it('refuses to overwrite its input under another name of the same file (IMG.JPG and IMG.jpg on macOS and Windows)', async () => {
    const dir = await workspace();
    const original = await readFile(join(dir, 'in', 'a.png'));
    await mkdir(join(dir, 'out'));
    await link(join(dir, 'in', 'a.png'), join(dir, 'out', 'a.png')); // a second name of one file, on any file system
    const r = await run(['render', '--edit', join(dir, 'edit.json'), join(dir, 'in', 'a.png'), '-o', join(dir, 'out'), '--backend', 'cpu']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/overwrite/);
    expect((await readFile(join(dir, 'in', 'a.png'))).equals(original)).toBe(true);
  });

  it('stops between photos when interrupted, and says how many are left', async () => {
    const dir = await workspace();
    const stop = new AbortController();
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (s: string) => (out.push(s), s.includes('a.png ->') && stop.abort()), err: (s: string) => err.push(s), signal: stop.signal };
    expect(await runCli(['render', '--edit', join(dir, 'edit.json'), join(dir, 'in'), '-o', join(dir, 'out'), '--backend', 'cpu'], io)).toBe(1);
    expect(await readdir(join(dir, 'out'))).toEqual(['a.png']);
    expect(err.join('\n')).toMatch(/stopped.*1 photo not rendered/);
  });

  it('refuses to overwrite its input and says what is wrong', async () => {
    const dir = await workspace();
    const same = await run(['render', '--edit', join(dir, 'edit.json'), join(dir, 'in', 'a.png'), '-o', join(dir, 'in'), '--backend', 'cpu']);
    expect(same.code).toBe(1);
    expect(same.err).toMatch(/overwrite/);
    expect(await run(['render', join(dir, 'in')])).toMatchObject({ code: 2, err: expect.stringMatching(/--edit|--look/) });
    expect(await run(['render', '--look', 'nope', join(dir, 'in')])).toMatchObject({ code: 2, err: expect.stringMatching(/nope.*rullino looks/s) });
    expect(await run(['render', '--edit', join(dir, 'edit.json')])).toMatchObject({ code: 2, err: expect.stringMatching(/no input/i) });
    expect(await run(['bogus'])).toMatchObject({ code: 2 });
    expect((await run(['--help'])).out).toMatch(/usage/i);
  });

  it('reports a bad edit document once, before rendering anything, without a stack trace', async () => {
    const dir = await workspace();
    await writeFile(join(dir, 'bad.json'), JSON.stringify({ version: 2, steps: [{ filter: 'doesNotExist', params: {} }] }));
    const r = await run(['render', '--edit', join(dir, 'bad.json'), join(dir, 'in'), '-o', join(dir, 'out'), '--backend', 'cpu']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/doesNotExist/);
    expect(r.err).not.toMatch(/\n\s+at /);
    expect(r.err.match(/doesNotExist/g)).toHaveLength(1); // not once per photo
    expect(r.out).not.toMatch(/Rendering/);
    expect(await readdir(dir)).not.toContain('out');
  });

  describe('import', () => {
    const preset = (attrs: string) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" ${attrs}><crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Moody Teal</rdf:li></rdf:Alt></crs:Name></rdf:Description></rdf:RDF></x:xmpmeta>`;

    it('writes the preset as an edit document that validates and renders, and prints what was approximated or dropped', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'moody.xmp'), preset('crs:Exposure2012="+0.50" crs:Contrast2012="+20" crs:Texture="+30"'));
      const r = await run(['import', join(dir, 'moody.xmp'), '-o', join(dir, 'looks')]);
      expect(r.code).toBe(0);
      const target = join(dir, 'looks', 'moody.json');
      expect(r.out).toContain(`${join(dir, 'moody.xmp')} (Moody Teal) -> ${target}: 1 mapped, 1 approximated, 1 dropped`);
      expect(r.out).toMatch(/dropped\s+Texture \(\+30\): no texture filter/);
      expect(r.out).toMatch(/approximated\s+Contrast2012 \(\+20\)/);
      expect(await run(['validate', target])).toMatchObject({ code: 0 });
      const out = join(dir, 'out');
      expect((await run(['render', '--edit', target, join(dir, 'in', 'a.png'), '-o', out])).code).toBe(0);
    });

    it('imports several presets, names files after the preset file, refuses to overwrite one and reports a bad file once it is done with the others', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'a.xmp'), preset('crs:Saturation="-20"'));
      await writeFile(join(dir, 'bad.xmp'), 'not xmp');
      await writeFile(join(dir, 'c.xmp'), preset('crs:Vibrance="+10"'));
      const r = await run(['import', join(dir, 'a.xmp'), join(dir, 'bad.xmp'), join(dir, 'c.xmp'), '-o', join(dir, 'o')]);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/bad\.xmp: not a Lightroom preset/);
      expect((await readdir(join(dir, 'o'))).sort()).toEqual(['a.json', 'c.json']);
      const again = await run(['import', join(dir, 'a.xmp'), '-o', join(dir, 'o')]);
      expect(again.code).toBe(1);
      expect(again.err).toMatch(/already exists/);
    });

    it('imports a Photoshop .acv curves file as a curves step', async () => {
      const dir = await workspace();
      // version 4, 4 curves: RGB (0,0)-(64 in -> 80 out)-(255,255), then three identities. Pairs are (output, input).
      const u16 = (...v: number[]) => Buffer.from(v.flatMap((x) => [x >> 8, x & 255]));
      const id = [2, 0, 0, 255, 255];
      await writeFile(join(dir, 'Lift.acv'), Buffer.concat([u16(4, 4, 3, 0, 0, 80, 64, 255, 255), u16(...id), u16(...id), u16(...id)]));
      const r = await run(['import', join(dir, 'Lift.acv'), '-o', join(dir, 'o')]);
      expect(r).toMatchObject({ code: 0, err: '' });
      expect(r.out).toContain(`${join(dir, 'o', 'Lift.json')}: 1 mapped, 0 approximated, 0 dropped`);
      const doc = JSON.parse(await readFile(join(dir, 'o', 'Lift.json'), 'utf8'));
      expect(doc.nodes[0].steps).toEqual([{ filter: 'curves', params: { rgb: [[0, 0], [64 / 255, 80 / 255], [1, 1]] } }]);
      expect((await run(['validate', join(dir, 'o', 'Lift.json')])).code).toBe(0);
    });

    it('needs a file', async () => {
      expect(await run(['import'])).toMatchObject({ code: 2, err: expect.stringMatching(/give at least one preset/) });
    });
  });

  describe('lut', () => {
    const swap3dl = (() => {
      const rows: string[] = [];
      for (let r = 0; r < 2; r++) for (let g = 0; g < 2; g++) for (let b = 0; b < 2; b++) rows.push(`${b * 1023} ${g * 1023} ${r * 1023}`);
      return `0 1023\n${rows.join('\n')}\n`;
    })();

    it('converts a .3dl to a .cube (red fastest) and says what it wrote', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'Swap Look.3dl'), swap3dl);
      const r = await run(['lut', join(dir, 'Swap Look.3dl'), '-o', join(dir, 'cubes')]);
      expect(r).toMatchObject({ code: 0, err: '' });
      const target = join(dir, 'cubes', 'Swap Look.cube');
      expect(r.out).toBe(`${join(dir, 'Swap Look.3dl')} -> ${target}: 2³`);
      const text = await readFile(target, 'utf8');
      expect(text).toContain('LUT_3D_SIZE 2');
      // Entry 1 of a .cube is (r=1, g=0, b=0): it holds the swapped colour (0 0 1).
      expect(text.trim().split('\n').slice(-8)[1]).toBe('0 0 1');
    });

    it('rewrites a .cube too, refuses to overwrite, and reports a bad file once it is done with the others', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'a.cube'), 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
      await writeFile(join(dir, 'bad.3dl'), '1 2 3\n4 5');
      const r = await run(['lut', join(dir, 'a.cube'), join(dir, 'bad.3dl'), '-o', join(dir, 'o')]);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/bad\.3dl: \.3dl: bad line/);
      expect(await readdir(join(dir, 'o'))).toEqual(['a.cube']);
      expect((await run(['lut', join(dir, 'a.cube'), '-o', join(dir, 'o')])).err).toMatch(/already exists/);
    });

    it('needs a file, and only knows .cube and .3dl', async () => {
      expect(await run(['lut'])).toMatchObject({ code: 2, err: expect.stringMatching(/give at least one LUT/) });
      const dir = await workspace();
      await writeFile(join(dir, 'x.xyz'), '');
      expect((await run(['lut', join(dir, 'x.xyz')])).err).toMatch(/x\.xyz: .*\.cube or \.3dl/);
    });
  });

  describe('validate', () => {
    const doc = (d: unknown) => JSON.stringify(d);

    it('says ok for each valid document (a look, a version 2 chain, a version 3 graph) and exits 0', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'look.json'), doc({ version: 2, steps: [{ filter: 'exposure', params: { ev: 0.5 } }, { filter: 'vignette', params: {} }] }));
      await writeFile(join(dir, 'graph.json'), doc({ version: 3, inputs: { photo: {} }, nodes: [{ id: 'small', kind: 'resize', from: 'photo', longSide: 20 }] }));
      const r = await run(['validate', join(dir, 'edit.json'), join(dir, 'look.json'), join(dir, 'graph.json')]);
      expect(r.err).toBe('');
      expect(r.code).toBe(0);
      expect(r.out.split('\n')).toEqual([`${join(dir, 'edit.json')}: ok`, `${join(dir, 'look.json')}: ok`, `${join(dir, 'graph.json')}: ok`]);
    });

    it('accepts a document that names a built-in look LUT', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'lut.json'), doc({ version: 2, steps: [{ filter: 'applyLut', params: { look: { ref: 'look:golden' } } }] }));
      expect(await run(['validate', join(dir, 'lut.json')])).toMatchObject({ code: 0, err: '' });
      await writeFile(join(dir, 'nolut.json'), doc({ version: 2, steps: [{ filter: 'applyLut', params: { look: { ref: 'my-own.cube' } } }] }));
      expect(await run(['validate', join(dir, 'nolut.json')])).toMatchObject({ code: 1, err: expect.stringMatching(/unknown LUT "my-own\.cube"/) });
    });

    it('agrees with render on numbers outside a parameter\'s range: they are clamped, so the document is valid', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'range.json'), doc({ version: 2, steps: [{ filter: 'exposure', params: { ev: 99 } }] }));
      expect(await run(['validate', join(dir, 'range.json')])).toMatchObject({ code: 0, out: `${join(dir, 'range.json')}: ok` });
    });

    it('names the problem for an unknown filter, an unknown parameter and a wrong type, and exits 1', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'unknown.json'), doc({ version: 2, steps: [{ filter: 'doesNotExist', params: {} }] }));
      await writeFile(join(dir, 'param.json'), doc({ version: 2, steps: [{ filter: 'exposure', params: { nope: 1 } }] }));
      await writeFile(join(dir, 'type.json'), doc({ version: 2, steps: [{ filter: 'exposure', params: { ev: 'bright' } }] }));
      for (const [file, what] of [['unknown.json', /doesNotExist/], ['param.json', /unknown parameter "nope"/], ['type.json', /parameter "ev".*"bright"/]] as const) {
        const r = await run(['validate', join(dir, file)]);
        expect(r.code).toBe(1);
        expect(r.out).toBe('');
        expect(r.err).toMatch(what);
        expect(r.err.startsWith(`${join(dir, file)}: `)).toBe(true);
        expect(r.err).not.toMatch(/\n\s+at /); // no stack trace
      }
    });

    it('says what is wrong with a file that is missing or is not JSON, and still checks the rest', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'broken.json'), '{ "version": 2, ');
      const r = await run(['validate', join(dir, 'missing.json'), join(dir, 'broken.json'), join(dir, 'edit.json')]);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/missing\.json: cannot read/);
      expect(r.err).toMatch(/broken\.json: .*JSON/i);
      expect(r.out).toBe(`${join(dir, 'edit.json')}: ok`); // the valid one is still reported
    });

    it('refuses a document that is not an object, and an empty one', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'array.json'), '[]');
      await writeFile(join(dir, 'empty.json'), '{}');
      expect((await run(['validate', join(dir, 'array.json')])).code).toBe(1);
      expect((await run(['validate', join(dir, 'empty.json')])).code).toBe(1);
    });

    it('is a usage error (2) without a file, and a folder of photos is not a document', async () => {
      expect(await run(['validate'])).toMatchObject({ code: 2, err: expect.stringMatching(/give at least one edit document/) });
      const dir = await workspace();
      // Photos never matter: a folder of images is not a document.
      expect((await run(['validate', join(dir, 'in')])).code).toBe(1);
      expect(await readdir(dir)).not.toContain('rullino-out');
    });

    it('is listed in --help', async () => {
      expect((await run(['--help'])).out).toMatch(/rullino validate/);
    });
  });

  describe('sidecars', () => {
    it('renders a photo with its own <photo>.rullino.json, over --edit, and skips photos with neither', async () => {
      const dir = await workspace();
      // a.png has a sidecar that does nothing (an empty chain); b.png follows --edit (invert)
      await writeFile(join(dir, 'in', 'a.png.rullino.json'), JSON.stringify({ version: 2, steps: [] }));
      const r = await run(['render', '--edit', join(dir, 'edit.json'), join(dir, 'in'), '-o', join(dir, 'out'), '--backend', 'cpu']);
      expect(r).toMatchObject({ code: 0, err: '' });
      expect((await readdir(join(dir, 'out'))).sort()).toEqual(['a.png', 'b.png']);
      const [red] = await pixel(join(dir, 'out', 'a.png'));
      expect(Math.abs(red! - 200)).toBeLessThan(3); // not inverted: the sidecar won
      const [blueRed] = await pixel(join(dir, 'out', 'b.png'));
      expect(Math.abs(blueRed! - 245)).toBeLessThan(3); // inverted: 255 - 10
    });

    it('needs no --edit when the photos have sidecars; photos without one are skipped; none at all is a usage error', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'in', 'a.png.rullino.json'), JSON.stringify({ version: 2, steps: [{ filter: 'invert', params: {} }] }));
      const r = await run(['render', join(dir, 'in'), '-o', join(dir, 'out'), '--backend', 'cpu']);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/b\.png: skipped/);
      expect(await readdir(join(dir, 'out'))).toEqual(['a.png']);
      const none = await run(['render', join(dir, 'in', 'b.png'), '-o', join(dir, 'o2')]);
      expect(none).toMatchObject({ code: 2, err: expect.stringMatching(/sidecar/) });
    });

    it('reports a bad sidecar on its photo only and goes on', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'in', 'a.png.rullino.json'), JSON.stringify({ version: 2, steps: [{ filter: 'nope', params: {} }] }));
      const r = await run(['render', '--edit', join(dir, 'edit.json'), join(dir, 'in'), '-o', join(dir, 'out'), '--backend', 'cpu']);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/a\.png: .*nope/);
      expect(await readdir(join(dir, 'out'))).toEqual(['b.png']);
    });
  });

  describe('watch', () => {
    it('renders what is there, then a photo that appears and one whose sidecar changes, until stopped', async () => {
      const dir = await workspace();
      const out: string[] = [];
      const stop = new AbortController();
      const finished = runCli(['watch', join(dir, 'in'), '-o', join(dir, 'out'), '--edit', join(dir, 'edit.json'), '--backend', 'cpu'], { out: (s) => out.push(s), err: (s) => out.push(`ERR ${s}`), signal: stop.signal });
      const until = async (ok: () => boolean) => {
        for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 100));
        expect(ok(), out.join('\n')).toBe(true);
      };
      await until(() => out.some((l) => l.includes('b.png ->')));
      await writeFile(join(dir, 'in', 'c.png'), await photo(1, 2, 3));
      await until(() => out.some((l) => l.includes('c.png ->')));
      await writeFile(join(dir, 'in', 'a.png.rullino.json'), JSON.stringify({ version: 2, steps: [] }));
      await until(() => out.filter((l) => l.includes('a.png ->')).length >= 2);
      const [red] = await pixel(join(dir, 'out', 'a.png'));
      expect(Math.abs(red! - 200)).toBeLessThan(3);
      stop.abort();
      expect(await finished).toBe(0);
      expect(out.join('\n')).not.toMatch(/ERR/);
    });

    it('ignores files that are not photos, and returns at once when already stopped', async () => {
      const dir = await workspace();
      const out: string[] = [];
      const stop = new AbortController();
      const finished = runCli(['watch', join(dir, 'in'), '-o', join(dir, 'out'), '--edit', join(dir, 'edit.json'), '--backend', 'cpu'], { out: (s) => out.push(s), err: (s) => out.push(`ERR ${s}`), signal: stop.signal });
      for (let i = 0; i < 300 && !out.some((l) => l.includes('b.png ->')); i++) await new Promise((r) => setTimeout(r, 100));
      await writeFile(join(dir, 'in', 'readme.txt'), 'x');
      await writeFile(join(dir, 'in', 'd.png'), await photo(9, 9, 9));
      for (let i = 0; i < 300 && !out.some((l) => l.includes('d.png ->')); i++) await new Promise((r) => setTimeout(r, 100));
      stop.abort();
      expect(await finished).toBe(0);
      expect(out.join('\n')).not.toMatch(/readme|ERR/);
      const pre = AbortSignal.abort();
      expect(await runCli(['watch', join(dir, 'in'), '-o', join(dir, 'out2'), '--edit', join(dir, 'edit.json'), '--backend', 'cpu'], { out: () => {}, err: () => {}, signal: pre })).toBe(0);
    });

    it('renders a photo that arrives while the first pass is still running', async () => {
      const dir = await workspace();
      const late = await photo(1, 2, 3);
      const out: string[] = [];
      const stop = new AbortController();
      const io = { out: (s: string) => (out.push(s), s.includes('a.png ->') && writeFileSync(join(dir, 'in', 'late.png'), late)), err: (s: string) => out.push(`ERR ${s}`), signal: stop.signal };
      const finished = runCli(['watch', join(dir, 'in'), '-o', join(dir, 'out'), '--edit', join(dir, 'edit.json'), '--backend', 'cpu'], io);
      for (let i = 0; i < 50 && !out.some((l) => l.includes('late.png ->')); i++) await new Promise((r) => setTimeout(r, 100));
      stop.abort();
      expect(await finished).toBe(0);
      expect(out.join('\n')).toMatch(/late\.png ->/);
    });

    it('goes on, or ends with a message, when the folder disappears: never an unhandled rejection', async () => {
      const dir = await workspace();
      const out: string[] = [];
      const stop = new AbortController();
      const finished = runCli(['watch', join(dir, 'in'), '-o', join(dir, 'out'), '--edit', join(dir, 'edit.json'), '--backend', 'cpu'], { out: (s) => out.push(s), err: (s) => out.push(`ERR ${s}`), signal: stop.signal });
      for (let i = 0; i < 100 && !out.some((l) => l.includes('b.png ->')); i++) await new Promise((r) => setTimeout(r, 100));
      await rm(join(dir, 'in'), { recursive: true });
      for (let i = 0; i < 30 && !out.some((l) => l.startsWith('ERR')); i++) await new Promise((r) => setTimeout(r, 100));
      stop.abort();
      expect(await finished).toBe(0);
      expect(out.join('\n')).toMatch(/ERR .*no such file or folder/);
    });

    it('refuses a missing folder, a file, and the output folder being the watched one', async () => {
      const dir = await workspace();
      expect((await run(['watch', join(dir, 'none'), '--edit', join(dir, 'edit.json')])).code).toBe(2);
      expect((await run(['watch', join(dir, 'edit.json'), '--edit', join(dir, 'edit.json')])).code).toBe(2);
      expect((await run(['watch', join(dir, 'in'), '-o', join(dir, 'in'), '--edit', join(dir, 'edit.json')])).code).toBe(2);
      expect((await run(['watch'])).code).toBe(2);
    });
  });

  describe('diff', () => {
    it('says the images agree when every channel is within the tolerance, exit 0', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'x.png'), await photo(100, 100, 100));
      await writeFile(join(dir, 'y.png'), await photo(102, 100, 99));
      expect(await run(['diff', join(dir, 'x.png'), join(dir, 'x.png')])).toMatchObject({ code: 0, out: expect.stringMatching(/agree.*max 0\b/) });
      const r = await run(['diff', join(dir, 'x.png'), join(dir, 'y.png'), '--tolerance', '0.01']);
      expect(r).toMatchObject({ code: 0, out: expect.stringMatching(/agree/) });
      expect(r.out).toMatch(/max 2 levels/);
      await writeFile(join(dir, 'z.png'), await photo(101, 100, 100));
      expect((await run(['diff', join(dir, 'x.png'), join(dir, 'z.png'), '--tolerance', '0.01'])).out).toMatch(/max 1 level of/);
      expect((await run(['diff', join(dir, 'x.png'), join(dir, 'z.png')])).out).toMatch(/max 1 level at/);
    });

    it('exits 1 and says where the worst difference is when a channel is beyond abs + rel * reference', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'x.png'), await photo(100, 100, 100));
      await writeFile(join(dir, 'y.png'), await photo(102, 100, 100));
      const r = await run(['diff', join(dir, 'x.png'), join(dir, 'y.png')]);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/differ.*800 of 800 pixels.*max 2 levels at 0,0 \(red\)/s);
      // 1 level of 8 bits is 1/255 = 0.0039; rel adds a share of the reference value (100/255 * 0.02 = 0.0078)
      expect((await run(['diff', join(dir, 'x.png'), join(dir, 'y.png'), '--tolerance', '0.004'])).code).toBe(1);
      expect((await run(['diff', join(dir, 'x.png'), join(dir, 'y.png'), '--tolerance', '0,0.02'])).code).toBe(0);
      expect((await run(['diff', join(dir, 'x.png'), join(dir, 'y.png'), '--tolerance', '0.008'])).code).toBe(0);
    });

    it('refuses images of two sizes, a missing file, and a wrong number of files or tolerance', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'x.png'), await photo(1, 2, 3));
      await writeFile(join(dir, 'big.png'), await photo(1, 2, 3, 41, 20));
      expect(await run(['diff', join(dir, 'x.png'), join(dir, 'big.png')])).toMatchObject({ code: 1, err: expect.stringMatching(/40×20.*41×20/) });
      expect(await run(['diff', join(dir, 'x.png'), join(dir, 'none.png')])).toMatchObject({ code: 1, err: expect.stringMatching(/cannot read .*none\.png/) });
      expect((await run(['diff', join(dir, 'x.png')])).code).toBe(2);
      expect(await run(['render', '--edit', join(dir, 'edit.json'), join(dir, 'missing.png')])).toMatchObject({ code: 2, err: expect.stringMatching(/no such file/) });
      expect((await run(['render', '--edit', join(dir, 'edit.json'), '--look', 'golden', join(dir, 'x.png')])).code).toBe(2);
      expect((await run(['diff', join(dir, 'x.png'), join(dir, 'x.png'), '--tolerance', 'nope'])).code).toBe(2);
      expect((await run(['--help'])).out).toMatch(/rullino diff/);
    });
  });

  it('prints what render could not use in a file (an unsupported colour profile) and still renders it (#181)', async () => {
    const dir = await workspace();
    const icc = new Uint8Array(await readFile(fileURLToPath(new URL('../../core/test/icc/ITULab.icc', import.meta.url))));
    const jpeg = (await writeMetadata(encodeJpeg({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).fill(150) }), { icc })).bytes;
    await writeFile(join(dir, 'in', 'lab.jpg'), jpeg);
    const r = await run(['render', '--edit', join(dir, 'edit.json'), join(dir, 'in', 'lab.jpg'), '-o', join(dir, 'out'), '--backend', 'cpu']);
    expect(r.code).toBe(0);
    expect(r.err).toMatch(/rullino: .*not supported.*read as sRGB/);
    expect(await readdir(join(dir, 'out'))).toEqual(['lab.png']);
  });

  describe('templates (#190)', () => {
    const template = {
      version: 3,
      variables: {
        ev: { type: 'number', min: -3, max: 3, default: 0, label: 'Exposure' },
        mode: { type: 'enum', options: ['colour', 'grey'], default: 'colour' },
      },
      inputs: { photo: {} },
      nodes: [
        { id: 'grade', from: 'photo', steps: [{ filter: 'exposure', params: { ev: { $var: 'ev' } } }] },
        { id: 'small', kind: 'resize', from: 'grade', longSide: 20 },
      ],
      output: { node: 'small', format: 'png' },
    };
    const withTemplate = async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'template.json'), JSON.stringify(template));
      return dir;
    };
    const base = (dir: string) => ['render', '--edit', join(dir, 'template.json'), '-o', join(dir, 'out'), '--backend', 'cpu'];
    const red = async (file: string) => (await pixel(file))[0]!;

    it('renders a template with its defaults, and --set changes a variable', async () => {
      const dir = await withTemplate();
      expect((await run([...base(dir), join(dir, 'in', 'a.png')])).code).toBe(0);
      const plain = await red(join(dir, 'out', 'a.png'));
      expect(Math.abs(plain - 200)).toBeLessThan(3);
      const r = await run([...base(dir), '--set', 'ev=-1', join(dir, 'in', 'a.png')]);
      expect(r.err).toBe('');
      expect(await red(join(dir, 'out', 'a.png'))).toBeLessThan(plain - 30); // a stop darker
    });

    it('--set names the variable and says what is wrong, before rendering anything', async () => {
      const dir = await withTemplate();
      const bad = async (set: string, message: string, code = 1) => {
        const r = await run([...base(dir), '--set', set, join(dir, 'in')]);
        expect(r.code, set).toBe(code);
        expect(r.err, set).toContain(message);
        expect(r.err.split('\n').filter((l) => l.includes(message))).toHaveLength(1);
        await expect(readdir(join(dir, 'out'))).rejects.toThrow();
      };
      await bad('warmth=1', 'no variable "warmth" (known: ev, mode)');
      await bad('ev=5', 'variable "ev": 5 is above the maximum 3');
      await bad('ev=high', 'variable "ev": "high" is not a number');
      await bad('mode=sepia', 'variable "mode": "sepia" is not one of colour, grey');
      await bad('ev', '--set takes name=value, got "ev"', 2);
    });

    it('--set takes booleans and colours by the type of the variable', async () => {
      const dir = await workspace();
      const t = { ...template, variables: { on: { type: 'boolean', default: false }, tint: { type: 'colour', default: [1, 1, 1] }, ev: template.variables.ev }, nodes: template.nodes };
      await writeFile(join(dir, 't2.json'), JSON.stringify(t));
      const ok = await run(['validate', join(dir, 't2.json'), '--set', 'on=true', '--set', 'tint=0.5,0.25,1']);
      expect(ok.code, ok.err).toBe(0);
      expect((await run(['validate', join(dir, 't2.json'), '--set', 'on=yes'])).err).toContain('variable "on": "yes" is not true or false');
      expect((await run(['validate', join(dir, 't2.json'), '--set', 'tint=1,2'])).err).toContain('variable "tint": must be r,g,b');
      expect((await run(['validate', join(dir, 't2.json'), '--set', 'tint=1,x,0'])).err).toContain('variable "tint": must be r,g,b');
    });

    it('validate reports a template whose variable is unused, and resolves it with its defaults', async () => {
      const dir = await withTemplate();
      const r = await run(['validate', join(dir, 'template.json')]);
      expect(r.code).toBe(0);
      expect(r.out).toContain('template.json: ok');
      expect(r.out).toContain('variable "mode" is not used');
    });

    it('--rows renders every photo once per row, named by the output column', async () => {
      const dir = await withTemplate();
      await writeFile(join(dir, 'rows.csv'), 'output,ev\nsun,0\nshade,-1\n');
      const r = await run([...base(dir), '--rows', join(dir, 'rows.csv'), join(dir, 'in', 'a.png')]);
      expect(r.err).toBe('');
      expect(r.code).toBe(0);
      expect((await readdir(join(dir, 'out'))).sort()).toEqual(['shade.png', 'sun.png']);
      expect(await red(join(dir, 'out', 'shade.png'))).toBeLessThan((await red(join(dir, 'out', 'sun.png'))) - 30);
      expect(r.out).toContain('2 photos');
    });

    it('--rows without an output column names files photo-row, --set is the default a row overrides', async () => {
      const dir = await withTemplate();
      await writeFile(join(dir, 'rows.csv'), 'ev\n-1\n\n');
      await writeFile(join(dir, 'rows2.csv'), 'mode\ngrey\n');
      expect((await run([...base(dir), '--rows', join(dir, 'rows.csv'), join(dir, 'in')])).code).toBe(0);
      expect((await readdir(join(dir, 'out'))).sort()).toEqual(['a-1.png', 'b-1.png']);
      const dark = await red(join(dir, 'out', 'a-1.png'));
      const r = await run([...base(dir), '--set', 'ev=1', '--rows', join(dir, 'rows2.csv'), '-o', join(dir, 'out2'), join(dir, 'in', 'a.png')]);
      expect(r.code, r.err).toBe(0);
      expect(await red(join(dir, 'out2', 'a-1.png'))).toBeGreaterThan(dark + 30); // ev=1 from --set, the row only set the mode
      // the same variable in both: the row wins
      const both = await run([...base(dir), '--set', 'ev=3', '--rows', join(dir, 'rows.csv'), '-o', join(dir, 'out3'), join(dir, 'in', 'a.png')]);
      expect(both.code, both.err).toBe(0);
      expect(await red(join(dir, 'out3', 'a-1.png'))).toBe(dark);
    });

    it('--rows can name the photo in a column named like the input, and --name-column picks the name column', async () => {
      const dir = await withTemplate();
      await writeFile(join(dir, 'rows.csv'), `photo,file,ev\n${join(dir, 'in', 'a.png')},one,0\n${join(dir, 'in', 'b.png')},two,0\n`);
      const r = await run([...base(dir), '--rows', join(dir, 'rows.csv'), '--name-column', 'file']);
      expect(r.err).toBe('');
      expect(r.code).toBe(0);
      expect((await readdir(join(dir, 'out'))).sort()).toEqual(['one.png', 'two.png']);
      const both = await run([...base(dir), '--rows', join(dir, 'rows.csv'), join(dir, 'in'), '--name-column', 'file']);
      expect(both.code).toBe(2);
      expect(both.err).toContain('give the photos on the command line or in the rows, not both');
    });

    it('--rows checks every row up front, naming the line and what is wrong', async () => {
      const dir = await withTemplate();
      const rows = async (csv: string, message: string, code = 1) => {
        await writeFile(join(dir, 'bad.csv'), csv);
        const r = await run([...base(dir), '--rows', join(dir, 'bad.csv'), join(dir, 'in')]);
        expect(r.code, csv).toBe(code);
        expect(r.err, csv).toContain(message);
        await expect(readdir(join(dir, 'out'))).rejects.toThrow();
      };
      await rows('ev\n0\n9\n', 'line 3: variable "ev": 9 is above the maximum 3');
      await rows('ev,colour\n0,red\n', 'column "colour" is neither a variable (ev, mode) nor an input (photo) nor the name column', 2);
      await rows('output,ev\n../x,0\n', 'line 2: the name "../x" must not contain a path', 1);
      await rows('output,ev\nsame,0\nsame,1\n', 'line 3: the name "same" was already used on line 2', 1);
      await rows('a,a\n1,2\n', 'column "a" is named twice', 2);
      const missing = await run([...base(dir), '--rows', join(dir, 'nope.csv'), join(dir, 'in')]);
      expect(missing.code).toBe(1);
      expect(missing.err).toContain('cannot read the rows file');
    });

    it('applies the same values to a sidecar that is a template, and refuses --rows with watch', async () => {
      const dir = await workspace();
      await writeFile(join(dir, 'in', 'a.png.rullino.json'), JSON.stringify(template));
      const r = await run(['render', join(dir, 'in', 'a.png'), '-o', join(dir, 'out'), '--backend', 'cpu', '--set', 'ev=-1']);
      expect(r.code, r.err).toBe(0);
      expect(await red(join(dir, 'out', 'a.png'))).toBeLessThan(170);
      const w = await run(['watch', join(dir, 'in'), '-o', join(dir, 'w'), '--rows', join(dir, 'x.csv')]);
      expect(w.code).toBe(2);
      expect(w.err).toContain('--rows is for render');
    });
  });
});
