import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { detectFormat, readExif, readIptc, readMetadata, readXmpEdit } from '@rullino/codecs';
import { formatCube, parse3dl, parseCube, parseEdit, serializeChain } from '@rullino/core';
import { curves, filters, parseAcv } from '@rullino/filters';
import { importLightroomPreset, lookEdit, looks, resolveLookLut } from '@rullino/presets';
import { createRenderer } from './renderer';

/** Where the CLI writes: injected so tests read what a user would see. */
export interface CliIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const USAGE = `rullino: render an edit document onto photos (the server half of the playground's "Copy as code")

usage:
  rullino render (--edit <edit.json> | --look <id>) <photo or folder>... [options]
  rullino validate <edit.json>...    check edit documents without rendering anything (exit 1 if one is invalid)
  rullino import <file>...           convert Lightroom / Camera Raw presets (.xmp) and Photoshop curves (.acv) to edit documents (-o folder), listing what was approximated or dropped
  rullino lut <file.3dl|.cube>...    convert LUTs to .cube files (-o folder)
  rullino diff <a> <b>               compare two images channel by channel (exit 1 if they differ beyond --tolerance)
  rullino looks                      list the built-in looks
  rullino info <photo>               what a photo carries: camera, date, GPS, profiles, and the edit it was rendered with

options:
  -o, --out <folder>     where the files go (default: ./rullino-out)
      --format <f>       png, jpeg or webp (default: the document's output, else png)
      --quality <0-1>    JPEG / WebP quality
      --long-side <px>   shrink so the long side is at most this (never enlarges)
      --backend <b>      auto (default), gpu or cpu
      --threads <n>      CPU worker threads: a number or "auto" (default 1)
      --strip-metadata[=gps,personal]
                         leave the photos' metadata out (all of it but the colour profile), or only
                         GPS and / or personal fields (default: keep everything, as the document says)
      --tolerance <abs[,rel]>
                         for diff: a channel agrees when |a - b| <= abs + rel * |b|, on a 0-1 scale
                         (one 8-bit level is 0.0039; default 0,0: identical)
  -h, --help

Folders are read without descending into sub-folders; only .jpg .jpeg .png .webp .avif .tif .tiff files are used.
JPEG / WebP and reading photos need the optional "sharp" package; the GPU needs "webgpu".`;

const IMAGE = /\.(jpe?g|png|webp|avif|tiff?)$/i;

class UsageError extends Error {}

const parse = (args: string[]) =>
  parseArgs({
    // parseArgs has no optional values: a bare --strip-metadata means all of it.
    args: args.map((a) => (a === '--strip-metadata' ? '--strip-metadata=all' : a)),
    allowPositionals: true,
    options: {
      edit: { type: 'string' },
      look: { type: 'string' },
      out: { type: 'string', short: 'o' },
      format: { type: 'string' },
      quality: { type: 'string' },
      'long-side': { type: 'string' },
      backend: { type: 'string' },
      threads: { type: 'string' },
      tolerance: { type: 'string' },
      'strip-metadata': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });

/** Runs the CLI; the return value is the process exit code (0 ok, 1 a render failed or a document is invalid, 2 bad usage). */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  try {
    const { values, positionals } = parse(argv);
    const [command, ...inputs] = positionals;
    if (values.help || command === undefined) {
      io.out(USAGE);
      return values.help ? 0 : 2;
    }
    if (command === 'looks') {
      for (const look of looks) io.out(look.id);
      return 0;
    }
    if (command === 'info') return await info(inputs, io);
    if (command === 'validate') return await validate(inputs, io);
    if (command === 'diff') return await diff(inputs, values.tolerance, io);
    if (command === 'lut') return await convertLuts(inputs, values.out ?? DEFAULT_OUT, io);
    if (command === 'import') return await importPresets(inputs, values.out ?? DEFAULT_OUT, io);
    if (command !== 'render') throw new UsageError(`unknown command "${command}"`);
    return await render(values, inputs, io);
  } catch (e) {
    if (e instanceof UsageError || (e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      io.err(`rullino: ${(e as Error).message}\nTry "rullino --help".`);
      return 2;
    }
    io.err(`rullino: ${(e as Error).message}`);
    return 1;
  }
}

function number(name: string, text: string | undefined, min: number, max: number): number | undefined {
  if (text === undefined) return undefined;
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max) throw new UsageError(`--${name} must be a number from ${min} to ${max}, got "${text}"`);
  return n;
}

const DEFAULT_OUT = './rullino-out';

/** A Photoshop curves file as an import result: one `curves` step, its curves mapped as they are. */
function importAcv(bytes: Uint8Array) {
  const c = parseAcv(bytes);
  const identity = (p: readonly (readonly number[])[]) => p.length === 2 && p[0]![0] === 0 && p[0]![1] === 0 && p[1]![0] === 1 && p[1]![1] === 1;
  const params = Object.fromEntries(Object.entries(c).filter(([, p]) => !identity(p)));
  const steps = Object.keys(params).length > 0 ? [{ filter: curves, params }] : [];
  return { steps, edit: serializeChain(steps), report: steps.length > 0 ? [{ setting: 'curves', value: '', status: 'mapped' as const, to: 'curves' }] : [], name: undefined };
}

/** `rullino import <preset.xmp>...`: each preset becomes `<name>.json` in the output folder; what could not be mapped exactly is listed. */
async function importPresets(files: string[], outDir: string, io: CliIo): Promise<number> {
  if (files.length === 0) throw new UsageError('give at least one preset: rullino import <preset.xmp>... [-o folder]');
  let failed = 0;
  await mkdir(outDir, { recursive: true });
  for (const file of files) {
    try {
      let bytes: Buffer;
      try {
        bytes = await readFile(file);
      } catch (e) {
        throw new Error(`cannot read the file (${(e as Error).message})`);
      }
      const result = extname(file).toLowerCase() === '.acv' ? importAcv(bytes) : importLightroomPreset(bytes.toString('utf8'));
      const target = join(outDir, `${basename(file, extname(file))}.json`);
      try {
        await writeFile(target, JSON.stringify(result.edit, null, 2) + '\n', { flag: 'wx' });
      } catch (e) {
        if ((e as { code?: string }).code === 'EEXIST') throw new Error(`${target} already exists: pick another folder with -o`);
        throw e;
      }
      const count = (status: string) => result.report.filter((i) => i.status === status).length;
      io.out(`${file}${result.name !== undefined ? ` (${result.name})` : ''} -> ${target}: ${count('mapped')} mapped, ${count('approximated')} approximated, ${count('dropped')} dropped`);
      for (const i of result.report) {
        if (i.status === 'mapped') continue;
        io.out(`  ${i.status.padEnd(12)} ${i.setting}${i.value !== '' ? ` (${i.value})` : ''}${i.to !== undefined ? ` -> ${i.to}` : ''}${i.note !== undefined ? `: ${i.note}` : ''}`);
      }
    } catch (e) {
      failed++;
      io.err(`${file}: ${(e as Error).message}`);
    }
  }
  return failed === 0 ? 0 : 1;
}

/** `rullino lut <file>...`: .3dl and .cube LUTs written as .cube files (six decimals, red fastest) in the output folder. */
async function convertLuts(files: string[], outDir: string, io: CliIo): Promise<number> {
  if (files.length === 0) throw new UsageError('give at least one LUT: rullino lut <file.3dl|file.cube>... [-o folder]');
  let failed = 0;
  await mkdir(outDir, { recursive: true });
  for (const file of files) {
    try {
      const kind = extname(file).toLowerCase();
      if (kind !== '.3dl' && kind !== '.cube') throw new Error('only .cube or .3dl files can be converted');
      let text: string;
      try {
        text = await readFile(file, 'utf8');
      } catch (e) {
        throw new Error(`cannot read the file (${(e as Error).message})`);
      }
      const lut = kind === '.3dl' ? parse3dl(text) : parseCube(text);
      const target = join(outDir, `${basename(file, extname(file))}.cube`);
      try {
        await writeFile(target, formatCube(lut), { flag: 'wx' });
      } catch (e) {
        if ((e as { code?: string }).code === 'EEXIST') throw new Error(`${target} already exists: pick another folder with -o`);
        throw e;
      }
      io.out(`${file} -> ${target}: ${lut.size}³`);
    } catch (e) {
      failed++;
      io.err(`${file}: ${(e as Error).message}`);
    }
  }
  return failed === 0 ? 0 : 1;
}

/** `rullino validate <edit.json>...`: parses each document as `render` would, with the built-in filters and looks, and reads no photo. */
async function validate(files: string[], io: CliIo): Promise<number> {
  if (files.length === 0) throw new UsageError('give at least one edit document: rullino validate <edit.json>...');
  let failed = 0;
  for (const file of files) {
    try {
      let text: string;
      try {
        text = await readFile(file, 'utf8');
      } catch (e) {
        throw new Error(`cannot read the file (${(e as Error).message})`);
      }
      let doc: unknown;
      try {
        doc = JSON.parse(text);
      } catch (e) {
        throw new Error(`not valid JSON (${(e as Error).message})`);
      }
      parseEdit(doc, { filters, resolveLut: resolveLookLut });
      io.out(`${file}: ok`);
    } catch (e) {
      failed++;
      io.err(`${file}: ${(e as Error).message}`);
    }
  }
  return failed === 0 ? 0 : 1;
}

async function render(values: ReturnType<typeof parse>['values'], inputs: string[], io: CliIo): Promise<number> {
  if ((values.edit === undefined) === (values.look === undefined)) throw new UsageError('give the edit with --edit <file.json> or --look <id> (see "rullino looks"), one of them');
  const backend = values.backend ?? 'auto';
  if (backend !== 'auto' && backend !== 'gpu' && backend !== 'cpu') throw new UsageError(`--backend must be auto, gpu or cpu, got "${backend}"`);
  const threads = values.threads === undefined ? 1 : values.threads === 'auto' ? 'auto' : number('threads', values.threads, 1, 64)!;

  // The edit: a file, or a look by name; command-line output settings go on top of the document's.
  let edit: Record<string, unknown>;
  if (values.look !== undefined) {
    const look = looks.find((l) => l.id === values.look);
    if (!look) throw new UsageError(`no look "${values.look}" (see "rullino looks")`);
    edit = { ...lookEdit(look) };
  } else {
    try {
      edit = JSON.parse(await readFile(values.edit!, 'utf8')) as Record<string, unknown>;
    } catch (e) {
      throw new Error(`cannot read the edit document ${values.edit}: ${(e as Error).message}`);
    }
  }
  const quality = number('quality', values.quality, 0, 1);
  const strip = values['strip-metadata'];
  let metadata: 'strip' | { strip: ('gps' | 'personal')[] } | undefined;
  if (strip === 'all') metadata = 'strip';
  else if (strip !== undefined) {
    const parts = strip.split(',').map((x) => x.trim());
    if (!parts.every((x) => x === 'gps' || x === 'personal')) throw new UsageError(`--strip-metadata takes gps, personal or gps,personal (or nothing, to strip it all), got "${strip}"`);
    metadata = { strip: [...new Set(parts)] as ('gps' | 'personal')[] };
  }
  const longSide = number('long-side', values['long-side'], 1, 1e6);
  if (values.format !== undefined && !['png', 'jpeg', 'webp'].includes(values.format)) throw new UsageError(`--format must be png, jpeg or webp, got "${values.format}"`);
  edit = {
    ...edit,
    output: {
      ...(edit.output as object | undefined),
      ...(values.format !== undefined ? { format: values.format } : {}),
      ...(quality !== undefined ? { quality } : {}),
      ...(longSide !== undefined ? { longSide } : {}),
      ...(metadata !== undefined ? { metadata } : {}),
    },
  };
  if (Object.keys(edit.output as object).length === 0) delete edit.output;
  // Fail on a bad document once, before any file is read.
  parseEdit(edit, { filters, resolveLut: resolveLookLut });

  const photos: string[] = [];
  for (const input of inputs) {
    const info = await stat(input).catch(() => undefined);
    if (!info) throw new UsageError(`${input}: no such file or folder`);
    if (info.isDirectory()) photos.push(...(await readdir(input)).filter((f) => IMAGE.test(f)).sort().map((f) => join(input, f)));
    else photos.push(input);
  }
  if (photos.length === 0) throw new UsageError('no input photos (give files or a folder with images in it)');

  const outDir = values.out ?? DEFAULT_OUT;
  const renderer = await createRenderer({ backend, threads, onWarning: (m) => io.err(`rullino: ${m}`) });
  try {
    io.out(`Rendering on ${renderer.backend === 'gpu' ? 'the GPU (Dawn)' : `the CPU${renderer.reason ? ` (${renderer.reason})` : ''}`}`);
    await mkdir(outDir, { recursive: true });
    const started = performance.now();
    const targets = new Map<string, string>(); // target path -> the photo that claimed it
    let failed = 0;
    let done = 0;
    for (const photo of photos) {
      try {
        const rendered = await renderer.render(await readFile(photo), edit);
        const target = join(outDir, `${basename(photo, extname(photo))}.${rendered.format === 'jpeg' ? 'jpg' : rendered.format}`);
        const resolved = resolve(target);
        if (photos.some((p) => resolve(p) === resolved)) throw new Error(`would overwrite the input ${target}: pick another folder with -o`);
        const other = targets.get(resolved);
        if (other) throw new Error(`${target} was already written for ${other}: two photos have the same name`);
        targets.set(resolved, photo);
        await writeFile(target, rendered.bytes);
        io.out(`${photo} -> ${target}`);
        done++;
      } catch (e) {
        failed++;
        io.err(`${photo}: ${(e as Error).message}`);
      }
    }
    io.out(`${done} photo${done === 1 ? '' : 's'} in ${((performance.now() - started) / 1000).toFixed(1)} s${failed ? `, ${failed} failed` : ''}`);
    return failed ? 1 : 0;
  } finally {
    renderer.destroy();
  }
}

const CHANNELS = ['red', 'green', 'blue', 'alpha'] as const;

/** Reads an image file as 8-bit RGBA (sRGB, EXIF orientation applied), the way `render` reads photos. */
async function readRgba8(file: string) {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(file));
  } catch (e) {
    throw new Error(`cannot read ${file}: ${(e as Error).message}`);
  }
  const sharp = await import('sharp').then((m) => m.default).catch((e: Error) => {
    throw new Error(`reading image files needs the optional sharp package: npm install sharp (${e.message})`);
  });
  const { data, info } = await sharp(bytes).rotate().toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** `rullino diff <a> <b> [--tolerance abs[,rel]]`: the parity check for anyone (#199). 8-bit channels, alpha included. */
async function diff(inputs: string[], tolerance: string | undefined, io: CliIo): Promise<number> {
  if (inputs.length !== 2) throw new UsageError('give two images: rullino diff <a> <b> [--tolerance abs[,rel]]');
  const [absText = '0', relText = '0'] = (tolerance ?? '0,0').split(',');
  const abs = number('tolerance', absText, 0, 1)!;
  const rel = number('tolerance', relText, 0, 1)!;
  const [a, b] = [await readRgba8(inputs[0]!), await readRgba8(inputs[1]!)];
  if (a.width !== b.width || a.height !== b.height) throw new Error(`the images are ${a.width}×${a.height} and ${b.width}×${b.height}: a comparison needs one size`);
  const pixels = a.width * a.height;
  let max = 0;
  let at = '';
  let over = 0;
  for (let p = 0; p < pixels; p++) {
    let beyond = false;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(a.data[p * 4 + c]! - b.data[p * 4 + c]!);
      if (d > abs * 255 + rel * b.data[p * 4 + c]!) beyond = true;
      if (d > max) {
        max = d;
        at = `${p % a.width},${Math.floor(p / a.width)} (${CHANNELS[c]})`;
      }
    }
    if (beyond) over++;
  }
  const limit = `tolerance ${abs}${rel ? ` + ${rel} × value` : ''}`;
  if (over === 0) {
    io.out(`agree: ${pixels} pixels within ${limit}, max ${max} level${max === 1 ? '' : 's'} of 255`);
    return 0;
  }
  io.out(`differ: ${over} of ${pixels} pixels beyond ${limit}, max ${max} level${max === 1 ? '' : 's'} at ${at}`);
  return 1;
}

/** `rullino info <photo>`: what a photo carries, and the edit document embedded in it (#180). */
async function info(inputs: string[], io: CliIo): Promise<number> {
  if (inputs.length !== 1) throw new UsageError('give one photo: rullino info <photo>');
  const file = inputs[0]!;
  const bytes = new Uint8Array(await readFile(file).catch((e: Error) => {
    throw new Error(`cannot read ${file}: ${e.message}`);
  }));
  const meta = await readMetadata(bytes);
  io.out(`${file}: ${detectFormat(bytes)}`);
  if (meta.exif) {
    try {
      const exif = readExif(meta.exif);
      const get = (ifd: string, tag: number) => exif.find((e) => e.ifd === ifd && e.tag === tag)?.value;
      const camera = [get('ifd0', 0x010f), get('ifd0', 0x0110)].filter(Boolean).join(' ');
      if (camera) io.out(`camera: ${camera}`);
      const taken = get('exif', 0x9003) ?? get('ifd0', 0x0132);
      if (taken) io.out(`taken: ${String(taken)}`);
      const orientation = get('ifd0', 0x0112);
      if (orientation !== undefined) io.out(`orientation ${String(orientation)}`);
      io.out(`GPS: ${exif.some((e) => e.ifd === 'gps') ? 'yes' : 'no'}`);
    } catch (e) {
      io.out(`EXIF: unreadable (${(e as Error).message})`);
    }
  } else io.out('EXIF: none');
  io.out(`XMP: ${meta.xmp !== undefined ? `${meta.xmp.length} characters` : 'none'}`);
  let iptc = 'none';
  if (meta.iptc) {
    try {
      iptc = `${readIptc(meta.iptc).length} datasets`;
    } catch {
      iptc = 'unreadable';
    }
  }
  io.out(`IPTC: ${iptc}`);
  io.out(`ICC profile: ${meta.icc ? `${meta.icc.length} bytes` : 'none'}`);
  const edit = meta.xmp === undefined ? undefined : readXmpEdit(meta.xmp);
  if (edit === undefined) io.out('edit document: none');
  else {
    let pretty = edit;
    try {
      pretty = JSON.stringify(JSON.parse(edit), null, 2);
    } catch {
      // printed as it is
    }
    io.out(`edit document:\n${pretty}`);
  }
  return 0;
}
