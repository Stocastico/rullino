import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { detectFormat, readExif, readIptc, readMetadata, readXmpEdit } from '@rullino/codecs';
import { describeTemplate, formatCube, parse3dl, parseCube, parseEdit, resolveTemplate, serializeChain, type VariableDef } from '@rullino/core';
import { curves, filters, parseAcv } from '@rullino/filters';
import { importLightroomPreset, lookEdit, looks, resolveLookLut } from '@rullino/presets';
import { parseRows } from './csv';
import { createRenderer } from './renderer';

/** Where the CLI writes: injected so tests read what a user would see. */
export interface CliIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** Ends `rullino watch`, and `rullino render` after the photo it is on (the bin wires it to Ctrl+C). */
  readonly signal?: AbortSignal;
}

const USAGE = `rullino: render an edit document onto photos (the server half of the playground's "Copy as code")

usage:
  rullino render (--edit <edit.json> | --look <id>) <photo or folder>... [options]
  rullino render --edit <template.json> --set name=value ... [--rows data.csv] <photo or folder>...
  rullino watch <folder> -o <out>    render the folder, then every photo that appears or changes (--edit / --look, or sidecars)
  rullino validate <edit.json>...    check edit documents without rendering anything (exit 1 if one is invalid; --set checks values too)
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
      --set <name=value>  give a template variable a value (repeat it): a number, true / false, an option, or r,g,b
      --rows <data.csv>   render every photo once per row; the first line names the columns, a column is a variable (or the
                          document's input, to name the photo), and the "output" column (or --name-column <column>) names the file
      --tolerance <abs[,rel]>
                         for diff: a channel agrees when |a - b| <= abs + rel * |b|, on a 0-1 scale
                         (one 8-bit level is 0.0039; default 0,0: identical)
  -h, --help

A photo's own edit, <photo>.rullino.json next to it (a sidecar), wins over --edit / --look; without either, photos with no sidecar are skipped.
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
      set: { type: 'string', multiple: true },
      rows: { type: 'string' },
      'name-column': { type: 'string' },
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
    if (command === 'validate') return await validate(inputs, io, values.set);
    if (command === 'watch') return await watch(values, inputs, io);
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
async function validate(files: string[], io: CliIo, set?: string[]): Promise<number> {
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
      parseEdit(resolveText(doc as Doc, parseSet(set), {}), { filters, resolveLut: resolveLookLut });
      io.out(`${file}: ok`);
      for (const name of describeTemplate(doc).unused) io.out(`${file}: variable "${name}" is not used`);
    } catch (e) {
      failed++;
      io.err(`${file}: ${(e as Error).message}`);
    }
  }
  return failed === 0 ? 0 : 1;
}

type Values = ReturnType<typeof parse>['values'];
type Doc = Record<string, unknown>;

/** `--set name=value` (repeatable) as text by name; the value is read by the variable's type when a document uses it. */
function parseSet(set: string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of set ?? []) {
    const at = item.indexOf('=');
    if (at < 1) throw new UsageError(`--set takes name=value, got ${JSON.stringify(item)}`);
    out[item.slice(0, at)] = item.slice(at + 1);
  }
  return out;
}

/** The text of a value read by the variable's type (a number, true / false, an option, r,g,b). */
function typed(name: string, def: VariableDef, text: string): unknown {
  const where = `variable "${name}"`;
  switch (def.type) {
    case 'number': {
      const n = Number(text);
      if (text.trim() === '' || !Number.isFinite(n)) throw new Error(`${where}: ${JSON.stringify(text)} is not a number`);
      return n;
    }
    case 'boolean':
      if (text !== 'true' && text !== 'false') throw new Error(`${where}: ${JSON.stringify(text)} is not true or false`);
      return text === 'true';
    case 'colour': {
      const parts = text.split(',').map((x) => (x.trim() === '' ? Number.NaN : Number(x)));
      if (parts.length !== 3 || !parts.every(Number.isFinite)) throw new Error(`${where}: must be r,g,b (three numbers from 0 to 1, comma-separated), got ${JSON.stringify(text)}`);
      return parts;
    }
    default:
      return text;
  }
}

/** A template with the `--set` values (and a row's) filled in: an ordinary document. Variables a document does not have are reported by name. */
function resolveText(doc: Doc, set: Record<string, string>, row: Record<string, string>): Doc {
  const { variables } = describeTemplate(doc);
  const values = Object.fromEntries(Object.entries({ ...set, ...row }).map(([k, v]) => [k, variables[k] ? typed(k, variables[k], v) : v]));
  return resolveTemplate(doc, values) as Doc;
}

/** One row of `--rows`: the variables it sets, the name of its file and the photo it names. */
interface RowPlan {
  readonly line: number;
  readonly index: number;
  readonly variables: Record<string, string>;
  readonly name?: string;
  readonly photo?: string;
}

/** Reads and checks the `--rows` file against the document (when there is one): every column is a variable, the input or the name column. */
async function readRows(file: string, nameColumn: string | undefined, doc: Doc | undefined): Promise<RowPlan[]> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    throw new Error(`cannot read the rows file ${file}: ${(e as Error).message}`);
  }
  let rows;
  try {
    rows = parseRows(text);
  } catch (e) {
    throw new UsageError(`${file}: ${(e as Error).message}`);
  }
  const columns = Object.keys(rows[0]!.cells);
  const nameName = nameColumn ?? 'output';
  if (nameColumn !== undefined && !columns.includes(nameColumn)) throw new UsageError(`--name-column ${JSON.stringify(nameColumn)}: the rows have no such column (columns: ${columns.join(', ')})`);
  const inputs = doc && typeof doc.inputs === 'object' && doc.inputs !== null ? Object.keys(doc.inputs) : [];
  const photoColumn = inputs.length === 1 && columns.includes(inputs[0]!) ? inputs[0] : undefined;
  if (doc) {
    const known = Object.keys(describeTemplate(doc).variables);
    for (const column of columns)
      if (column !== nameName && column !== photoColumn && !known.includes(column))
        throw new UsageError(`column ${JSON.stringify(column)} is neither a variable (${known.join(', ') || 'none'}) nor an input (${inputs.join(', ') || 'none'}) nor the name column`);
  }
  const used = new Map<string, number>();
  return rows.map(({ line, cells }, i) => {
    const name = cells[nameName]?.trim() || undefined;
    if (name !== undefined) {
      if (/[\\/]/.test(name) || name === '.' || name === '..') throw new Error(`line ${line}: the name ${JSON.stringify(name)} must not contain a path`);
      const before = used.get(name);
      if (before !== undefined) throw new Error(`line ${line}: the name ${JSON.stringify(name)} was already used on line ${before}`);
      used.set(name, line);
    }
    const variables = Object.fromEntries(Object.entries(cells).filter(([k]) => k !== nameName && k !== photoColumn));
    const photo = photoColumn ? cells[photoColumn] : undefined;
    return { line, index: i + 1, variables, ...(name ? { name } : {}), ...(photo ? { photo } : {}) };
  });
}

/** What `render` and `watch` share: the default edit, the command-line output settings, the renderer's options. */
async function plan(values: Values) {
  if (values.edit !== undefined && values.look !== undefined) throw new UsageError('give the edit with --edit <file.json> or --look <id>, not both');
  const backend = values.backend ?? 'auto';
  if (backend !== 'auto' && backend !== 'gpu' && backend !== 'cpu') throw new UsageError(`--backend must be auto, gpu or cpu, got "${backend}"`);
  const threads = values.threads === undefined ? 1 : values.threads === 'auto' ? ('auto' as const) : number('threads', values.threads, 1, 64)!;

  let fallback: Doc | undefined;
  if (values.look !== undefined) {
    const look = looks.find((l) => l.id === values.look);
    if (!look) throw new UsageError(`no look "${values.look}" (see "rullino looks")`);
    fallback = { ...lookEdit(look) };
  } else if (values.edit !== undefined) fallback = await readDocument(values.edit, 'the edit document');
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
  const setText = parseSet(values.set);
  /** A document with the template's values filled in and the command line's output settings on top of its own, checked as `render` will read it. */
  const finish = (template: Doc, row?: RowPlan): Doc => {
    const doc = resolveText(template, setText, row?.variables ?? {});
    const out: Doc = {
      ...doc,
      output: {
        ...(doc.output as object | undefined),
        ...(values.format !== undefined ? { format: values.format } : {}),
        ...(quality !== undefined ? { quality } : {}),
        ...(longSide !== undefined ? { longSide } : {}),
        ...(metadata !== undefined ? { metadata } : {}),
      },
    };
    if (Object.keys(out.output as object).length === 0) delete out.output;
    parseEdit(out, { filters, resolveLut: resolveLookLut });
    return out;
  };
  // Fail on a bad document once, before any file is read.
  const defaultEdit = fallback && finish(fallback);
  const rows = values.rows === undefined ? undefined : await readRows(values.rows, values['name-column'], fallback);
  if (fallback && rows)
    for (const row of rows) {
      try {
        finish(fallback, row);
      } catch (e) {
        throw new Error(`line ${row.line}: ${(e as Error).message}`);
      }
    }
  return { backend: backend as 'auto' | 'gpu' | 'cpu', threads, defaultDoc: fallback, defaultEdit, finish, rows, outDir: values.out ?? DEFAULT_OUT };
}

async function readDocument(file: string, what: string): Promise<Doc> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Doc;
  } catch (e) {
    throw new Error(`cannot read ${what} ${file}: ${(e as Error).message}`);
  }
}

/** `photo.jpg` -> `photo.jpg.rullino.json`: the edit that goes with one photo, next to it (#199). */
const isFile = (f: string) => stat(f).then((i) => i.isFile(), () => false);
const sidecarOf = (photo: string) => `${photo}.rullino.json`;

/** The photos named by files and folders (folders are read without descending). */
async function collectPhotos(inputs: string[]): Promise<string[]> {
  const photos: string[] = [];
  for (const input of inputs) {
    const info = await stat(input).catch(() => undefined);
    if (!info) throw new UsageError(`${input}: no such file or folder`);
    if (info.isDirectory()) photos.push(...(await readdir(input)).filter((f) => IMAGE.test(f)).sort().map((f) => join(input, f)));
    else photos.push(input);
  }
  return photos;
}

/** One render: a photo, and the row of `--rows` that sets the template's variables for it. */
interface Job {
  readonly photo: string;
  readonly row?: RowPlan;
}

/** Which file a path leads to, whatever name it is given by: device and inode (`undefined` when there is none). */
const fileId = (f: string) => stat(f, { bigint: true }).then((i) => `${i.dev}:${i.ino}`, () => undefined);

/** What a job's file is called, without the extension: a row's name, else the photo's name with the row's name or number. */
function outputName(job: Job, single: boolean): string {
  const base = basename(job.photo, extname(job.photo));
  const { row } = job;
  if (!row) return base;
  if (row.name === undefined) return `${base}-${row.index}`;
  return row.photo !== undefined || single ? row.name : `${base}-${row.name}`;
}

/**
 * Renders jobs one after the other and reports each. A photo's own edit (its sidecar, `<photo>.rullino.json`) wins over the
 * default one; a photo with neither is skipped with a message. Stops between photos when `io.signal` aborts. Returns how many
 * were written, how many failed and how many were left.
 */
async function renderBatch(jobs: Job[], all: string[], p: Awaited<ReturnType<typeof plan>>, renderer: Awaited<ReturnType<typeof createRenderer>>, targets: Map<string, string>, io: CliIo) {
  let failed = 0;
  let done = 0;
  let left = jobs.length;
  const single = new Set(jobs.map((j) => j.photo)).size === 1;
  let inputs: Set<string | undefined> | undefined;
  /** By name, and by file: IMG.JPG and IMG.jpg are one file on macOS and Windows, a link is another name of its target anywhere. */
  const isInput = async (target: string) => {
    if (all.some((q) => resolve(q) === resolve(target))) return true;
    const id = await fileId(target);
    if (id === undefined) return false;
    inputs ??= new Set(await Promise.all(all.map(fileId)));
    return inputs.has(id);
  };
  for (const job of jobs) {
    if (io.signal?.aborted) break;
    left--;
    const { photo } = job;
    const who = job.row ? `${photo} (line ${job.row.line})` : photo;
    try {
      let edit = job.row && p.defaultDoc ? p.finish(p.defaultDoc, job.row) : p.defaultEdit;
      const sidecar = sidecarOf(photo);
      if (await isFile(sidecar)) edit = p.finish(await readDocument(sidecar, 'the sidecar'), job.row);
      if (!edit) {
        io.out(`${photo}: skipped (no sidecar ${basename(sidecar)} and no --edit or --look)`);
        continue;
      }
      const rendered = await renderer.render(await readFile(photo), edit);
      const target = join(p.outDir, `${outputName(job, single)}.${rendered.format === 'jpeg' ? 'jpg' : rendered.format}`);
      const resolved = resolve(target);
      if (await isInput(target)) throw new Error(`would overwrite the input ${target}: pick another folder with -o`);
      const other = targets.get(resolved);
      if (other !== undefined && other !== who) throw new Error(`${target} was already written for ${other}: two photos have the same name`);
      targets.set(resolved, who);
      await writeFile(target, rendered.bytes);
      io.out(`${who} -> ${target}`);
      done++;
    } catch (e) {
      failed++;
      io.err(`${who}: ${(e as Error).message}`);
    }
  }
  return { done, failed, left };
}

function startRenderer(p: Awaited<ReturnType<typeof plan>>, io: CliIo) {
  return createRenderer({ backend: p.backend, threads: p.threads, onWarning: (m) => io.err(`rullino: ${m}`) });
}

async function render(values: Values, inputs: string[], io: CliIo): Promise<number> {
  const p = await plan(values);
  const fromRows = p.rows?.some((r) => r.photo !== undefined) ?? false;
  if (fromRows && inputs.length > 0) throw new UsageError('give the photos on the command line or in the rows, not both');
  const photos = fromRows ? [...new Set(p.rows!.map((r) => r.photo).filter((f): f is string => f !== undefined))] : await collectPhotos(inputs);
  if (photos.length === 0) throw new UsageError('no input photos (give files or a folder with images in it)');
  if (fromRows && p.rows!.some((r) => r.photo === undefined)) throw new UsageError('every row needs its photo (the column is empty on some line)');
  for (const f of fromRows ? photos : []) if (!(await isFile(f))) throw new Error(`${f}: no such file`);
  const jobs: Job[] = p.rows ? (fromRows ? p.rows.map((row) => ({ photo: row.photo!, row })) : photos.flatMap((photo) => p.rows!.map((row) => ({ photo, row })))) : photos.map((photo) => ({ photo }));
  if (!p.defaultEdit) {
    // Without --edit / --look every photo needs a sidecar: say so before starting.
    const missing = (await Promise.all(photos.map(async (f) => ((await isFile(sidecarOf(f))) ? undefined : f)))).filter((f) => f !== undefined);
    if (missing.length === photos.length) throw new UsageError('give the edit with --edit <file.json> or --look <id> (see "rullino looks"), or put a <photo>.rullino.json sidecar next to each photo');
  }

  const renderer = await startRenderer(p, io);
  try {
    io.out(`Rendering on ${renderer.backend === 'gpu' ? 'the GPU (Dawn)' : `the CPU${renderer.reason ? ` (${renderer.reason})` : ''}`}`);
    await mkdir(p.outDir, { recursive: true });
    const started = performance.now();
    const { done, failed, left } = await renderBatch(jobs, photos, p, renderer, new Map(), io);
    io.out(`${done} photo${done === 1 ? '' : 's'} in ${((performance.now() - started) / 1000).toFixed(1)} s${failed ? `, ${failed} failed` : ''}`);
    if (left) io.err(`rullino: stopped, ${left} photo${left === 1 ? '' : 's'} not rendered`);
    return failed || left ? 1 : 0;
  } finally {
    renderer.destroy();
  }
}

/**
 * `rullino watch <folder> -o out [--edit e.json]`: renders what is in the folder, then every photo that appears or changes
 * (and every photo whose sidecar does), until `io.signal` aborts (Ctrl+C in the terminal) (#199).
 */
async function watch(values: Values, inputs: string[], io: CliIo): Promise<number> {
  if (inputs.length !== 1) throw new UsageError('give one folder: rullino watch <folder> -o <out> [--edit <file.json> | --look <id>]');
  const folder = inputs[0]!;
  if (!(await stat(folder).catch(() => undefined))?.isDirectory()) throw new UsageError(`${folder}: not a folder`);
  if (values.rows !== undefined) throw new UsageError('--rows is for render: watch renders each photo once');
  const p = await plan(values);
  if (resolve(p.outDir) === resolve(folder)) throw new UsageError('the output folder must not be the watched one');
  const renderer = await startRenderer(p, io);
  try {
    io.out(`Watching ${folder} on ${renderer.backend === 'gpu' ? 'the GPU (Dawn)' : 'the CPU'} (Ctrl+C to stop)`);
    await mkdir(p.outDir, { recursive: true });
    const targets = new Map<string, string>();
    const everything = async () => (await collectPhotos([folder])).filter((f) => !f.endsWith('.rullino.json'));
    const pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One batch at a time; what goes wrong with the folder itself (it was removed) is reported and the watch goes on.
    const batch = async (photos: () => Promise<string[]>) => {
      try {
        await renderBatch((await photos()).map((photo) => ({ photo })), await everything(), p, renderer, targets, io);
      } catch (e) {
        io.err(`rullino: ${(e as Error).message}`);
      }
    };
    let running = Promise.resolve();
    const flush = () => {
      timer = undefined;
      const changed = [...pending].sort();
      pending.clear();
      // A photo still being written is read again when its next event arrives.
      running = running.then(() =>
        batch(async () => {
          const existing: string[] = [];
          for (const f of changed) if (await isFile(f)) existing.push(f);
          return existing;
        }),
      );
    };
    const { watch: fsWatch } = await import('node:fs');
    const watcher = fsWatch(folder, (_event, name) => {
      const photo = String(name).replace(/\.rullino\.json$/, '');
      if (!IMAGE.test(photo)) return;
      pending.add(join(folder, photo));
      clearTimeout(timer);
      timer = setTimeout(flush, 200); // a file arrives as several events
    });
    watcher.on('error', (e) => io.err(`rullino: ${e.message}`));
    // After the watcher: a photo that arrives during the first pass has its event waiting.
    running = running.then(() => batch(everything));
    await new Promise<void>((done) => {
      if (io.signal?.aborted) return done();
      io.signal?.addEventListener('abort', () => done(), { once: true });
    });
    watcher.close();
    clearTimeout(timer);
    await running;
    return 0;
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
