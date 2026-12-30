import { COLOR_SPACES, type ColorSpace } from './colour-space';
import { asParseError, ParseError } from './parse-error';
import type { ExportOptions } from './encode';
import type { Filter } from './filter';
import { validateGeometry, type Geometry } from './geometry';
import type { LinearImage } from './image';
import type { Lut } from './lut';
import { createRasterMask, validateMask, type Mask } from './mask';
import type { Step } from './pipeline/chain';
import { EDIT_VERSION, parseEdit, type EditDocument } from './graph';
import { resolveParams, type ParamSchema } from './params';

// An edit as plain JSON: the chain, optionally its geometry and how to export the result. For share
// links, saved presets, files and server renders. Params equal to their defaults are left out, raster
// masks are stored as 8-bit coverage in base64, and LUTs only by reference (a LUT's table is far too
// large for a link): the caller names them. edit.schema.json describes the same format.

/** Version 2 added `output`; version 1 documents are migrated by {@link migrateChain}. */
export const CHAIN_VERSION = 2;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type MaskDocument =
  | Exclude<Mask, { kind: 'raster' }>
  | { readonly kind: 'raster'; readonly width: number; readonly height: number; readonly data: string; readonly invert?: boolean; readonly opacity?: number };

export interface StepDocument {
  /** The filter's id. */
  readonly filter: string;
  /** Only the params that differ from their defaults; a LUT or an image is `{ ref }`. */
  readonly params: Readonly<Record<string, Json>>;
  readonly enabled?: false;
  readonly mask?: MaskDocument;
}

/** What an export keeps of its source's metadata (#180): everything (default), nothing, or all but GPS and / or personal fields. */
export type MetadataPolicy = 'keep' | 'strip' | { readonly strip: readonly ('gps' | 'personal')[] };

/** How to export the result: the encoding options plus an optional size. */
export interface OutputSettings extends ExportOptions {
  /** JPEG only: write an Ultra HDR file (SDR picture + gain map) and start from an Ultra HDR input's HDR rendition (#182). */
  readonly hdr?: 'gain-map';
  /** Shrink (in linear light, after the chain) so the long side is at most this many pixels. Never enlarges. */
  readonly longSide?: number;
  /** The source file's metadata (EXIF, XMP, IPTC, ICC) on export: default 'keep'. Renderers apply it when they render from a file. */
  readonly metadata?: MetadataPolicy;
  /** Embed this document in the exported file as XMP (rullino:edit). Default true (not with metadata 'strip'). */
  readonly embedEdit?: boolean;
}

export interface ChainDocument {
  readonly version: typeof CHAIN_VERSION;
  readonly steps: readonly StepDocument[];
  readonly geometry?: Geometry;
  readonly output?: OutputSettings;
}

export interface SerializeOptions {
  readonly geometry?: Geometry;
  readonly output?: OutputSettings;
  /** A stable name for a LUT (e.g. 'look:teal-orange'), or undefined if it cannot be referenced. */
  readonly lutRef?: (lut: Lut) => string | undefined;
  /** The same for an image param (the fill of `patch`, the depth map of `lensBlur`). */
  readonly imageRef?: (image: LinearImage) => string | undefined;
}

export interface ParseOptions {
  /** The filters a document may use, looked up by id. */
  readonly filters: readonly Filter<any>[];
  /** The LUT a reference names, or undefined if unknown. */
  readonly resolveLut?: (ref: string) => Lut | undefined;
  /** The image a reference names (the fill of `patch`, the depth map of `lensBlur`), or undefined if unknown. */
  readonly resolveImage?: (ref: string) => LinearImage | undefined;
}

/**
 * Writes a chain as an edit document: version 3, one input `main` and one chain node `edit` (the
 * shape `migrateEdit` gives a v2 document, so both render the same). Read back with `parseChain`
 * or `parseEdit`.
 */
export function serializeChain(steps: readonly Step[], options: SerializeOptions = {}): EditDocument {
  const chain = {
    steps: steps.map((step) => {
      const params: Record<string, Json> = {};
      const values = resolveParams(step.filter.params, (step.params ?? {}) as never) as Record<string, unknown>;
      for (const [key, p] of Object.entries(step.filter.params as ParamSchema)) {
        const v = values[key];
        if (p.type === 'lut') {
          if (v === p.default) continue;
          const ref = options.lutRef?.(v as Lut);
          if (ref === undefined) throw new Error(`step "${step.filter.id}": its LUT "${(v as Lut).title ?? 'untitled'}" has no reference and cannot be serialised`);
          params[key] = { ref };
        } else if (p.type === 'image') {
          if (v === p.default) continue;
          const ref = options.imageRef?.(v as LinearImage);
          if (ref === undefined) throw new Error(`step "${step.filter.id}": its image "${key}" has no reference and cannot be serialised`);
          params[key] = { ref };
        } else if (JSON.stringify(v) !== JSON.stringify(p.default)) params[key] = v as Json;
      }
      return {
        filter: step.filter.id,
        params,
        ...(step.enabled === false ? { enabled: false as const } : {}),
        ...(step.mask ? { mask: maskDocument(step.mask) } : {}),
      };
    }),
  };
  return {
    version: EDIT_VERSION,
    inputs: { main: {} },
    nodes: [{ id: 'edit', from: 'main', steps: chain.steps, ...(options.geometry ? { geometry: options.geometry } : {}) }],
    ...(options.output && Object.keys(options.output).length > 0 ? { output: parseOutput(options.output) } : {}),
  };
}

/**
 * Brings an older document up to the current version (a new object; the input is not changed).
 * Version 1 is version 2 without `output`. Does not validate the steps: {@link parseChain} does.
 */
export function migrateChain(doc: unknown): ChainDocument {
  if (!isObject(doc)) throw new ParseError('chain: not an object');
  if (doc.version === CHAIN_VERSION) return doc as unknown as ChainDocument;
  if (doc.version === 1) return { ...doc, version: CHAIN_VERSION } as unknown as ChainDocument;
  throw new ParseError(`chain: unsupported version ${JSON.stringify(doc.version)}`);
}

/**
 * Validates a document (e.g. parsed from a link) and turns it back into chain steps. Reads versions
 * 1 and 2, and version 3 documents that are one chain on one input (what `serializeChain` writes
 * from 0.8 on); a real graph needs {@link parseEdit}.
 */
export function parseChain(input: unknown, options: ParseOptions): { steps: Step[]; geometry?: Geometry; output?: OutputSettings } {
  if (isObject(input) && input.version === EDIT_VERSION) {
    const graph = parseEdit(input, options);
    const node = graph.nodes[0]!;
    if (graph.nodes.length !== 1 || node.kind !== 'chain') {
      const n = Array.isArray(input.nodes) ? input.nodes.length : graph.nodes.length;
      throw new ParseError(`parseChain: this document is a graph (${n} nodes); use parseEdit`);
    }
    const { node: _, ...output } = graph.output;
    return {
      steps: [...node.steps],
      ...(node.geometry !== undefined ? { geometry: node.geometry } : {}),
      ...(Object.keys(output).length ? { output } : {}),
    };
  }
  const doc = migrateChain(input) as unknown as Record<string, unknown>;
  if (!Array.isArray(doc.steps)) throw new ParseError('chain: steps must be an array');
  const steps = parseSteps(doc.steps, options, (i) => `chain step ${i}`);
  return {
    steps,
    ...(doc.geometry !== undefined ? { geometry: parseGeometry(doc.geometry) } : {}),
    ...(doc.output !== undefined ? { output: parseOutput(doc.output) } : {}),
  };
}

/** The steps of a document, validated; `where(i)` names step i in error messages. Shared with `parseEdit`. */
export function parseSteps(raw: readonly unknown[], options: ParseOptions, where: (i: number) => string): Step[] {
  const byId = new Map(options.filters.map((f) => [f.id, f]));
  return raw.map((s: unknown, i): Step => {
    if (!isObject(s) || typeof s.filter !== 'string') throw new ParseError(`${where(i)}: missing filter id`);
    const filter = byId.get(s.filter);
    if (!filter) throw new ParseError(`${where(i)}: unknown filter "${s.filter}"`);
    const rawParams = s.params ?? {};
    if (!isObject(rawParams)) throw new ParseError(`${where(i)}: params must be an object`);
    const params: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(rawParams)) {
      const type = filter.params[key]?.type;
      if (type === 'lut' || type === 'image') {
        const ref = isObject(v) && typeof v.ref === 'string' ? v.ref : undefined;
        const found = ref === undefined ? undefined : (type === 'lut' ? options.resolveLut : options.resolveImage)?.(ref);
        if (!found) throw new ParseError(`${where(i)} (${filter.id}): unknown ${type === 'lut' ? 'LUT' : 'image'} ${JSON.stringify(ref ?? v)}`);
        params[key] = found;
      } else params[key] = v;
    }
    try {
      resolveParams(filter.params, params as never);
    } catch (e) {
      throw new ParseError(`${where(i)} (${filter.id}): ${(e as Error).message}`);
    }
    const mask = s.mask === undefined ? undefined : parseMask(s.mask);
    return { filter, params, enabled: s.enabled !== false, ...(mask ? { mask } : {}) };
  });
}

const OUTPUT_KEYS = new Set(['format', 'quality', 'bitDepth', 'background', 'longSide', 'metadata', 'embedEdit', 'colorSpace', 'gamut', 'hdr']);

/** Validates output settings and rebuilds them from known fields; `extra` keys are left to the caller (v3's `node`). */
export function parseOutput(o: unknown, extra: readonly string[] = []): OutputSettings {
  if (!isObject(o)) throw new ParseError('output: not an object');
  for (const key of Object.keys(o)) if (!OUTPUT_KEYS.has(key) && !extra.includes(key)) throw new ParseError(`output: unknown setting "${key}"`);
  const { format, quality, bitDepth, background, longSide, metadata, embedEdit, colorSpace, gamut, hdr } = o;
  if (format !== undefined && format !== 'png' && format !== 'jpeg' && format !== 'webp') throw new ParseError(`output: format must be png, jpeg or webp, got ${JSON.stringify(format)}`);
  if (quality !== undefined && !(typeof quality === 'number' && quality >= 0 && quality <= 1)) throw new ParseError('output: quality must be a number in [0, 1]');
  if (bitDepth !== undefined && bitDepth !== 8 && bitDepth !== 16) throw new ParseError('output: bitDepth must be 8 or 16');
  if (bitDepth === 16 && (format ?? 'png') !== 'png') throw new ParseError('output: bitDepth 16 needs format png');
  if (longSide !== undefined && !(Number.isInteger(longSide) && (longSide as number) >= 1)) throw new ParseError('output: longSide must be a positive integer');
  if (background !== undefined && !(Array.isArray(background) && background.length === 3 && background.every((c) => typeof c === 'number' && c >= 0 && c <= 1))) {
    throw new ParseError('output: background must be [r, g, b] in [0, 1]');
  }
  const policyError = () => new ParseError(`output: metadata must be 'keep', 'strip' or { "strip": ["gps", "personal"] }, got ${JSON.stringify(metadata)}`);
  if (metadata !== undefined && metadata !== 'keep' && metadata !== 'strip') {
    if (!isObject(metadata) || Object.keys(metadata).some((k) => k !== 'strip') || !Array.isArray(metadata.strip) || !metadata.strip.every((x) => x === 'gps' || x === 'personal')) throw policyError();
  }
  if (colorSpace !== undefined && !(COLOR_SPACES as readonly unknown[]).includes(colorSpace)) throw new ParseError(`output: colorSpace must be ${COLOR_SPACES.map((c) => `'${c}'`).join(', ')}, got ${JSON.stringify(colorSpace)}`);
  if (gamut !== undefined && gamut !== 'map' && gamut !== 'clip') throw new ParseError(`output: gamut must be 'map' or 'clip', got ${JSON.stringify(gamut)}`);
  if (hdr !== undefined && hdr !== 'gain-map') throw new ParseError(`output: hdr must be 'gain-map', got ${JSON.stringify(hdr)}`);
  if (hdr !== undefined && format !== 'jpeg') throw new ParseError("output: hdr 'gain-map' needs format jpeg");
  if (embedEdit !== undefined && typeof embedEdit !== 'boolean') throw new ParseError('output: embedEdit must be true or false');
  return {
    ...(format !== undefined ? { format } : {}),
    ...(quality !== undefined ? { quality: quality as number } : {}),
    ...(bitDepth !== undefined ? { bitDepth } : {}),
    ...(background !== undefined ? { background: [...(background as number[])] as [number, number, number] } : {}),
    ...(longSide !== undefined ? { longSide: longSide as number } : {}),
    ...(metadata !== undefined ? { metadata: typeof metadata === 'string' ? metadata : { strip: [...(metadata as { strip: ('gps' | 'personal')[] }).strip] } } : {}),
    ...(embedEdit !== undefined ? { embedEdit } : {}),
    ...(colorSpace !== undefined ? { colorSpace: colorSpace as ColorSpace } : {}),
    ...(gamut !== undefined ? { gamut } : {}),
    ...(hdr !== undefined ? { hdr } : {}),
  } as OutputSettings;
}

export function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function maskDocument(m: Mask): MaskDocument {
  if (m.kind !== 'raster') return m;
  const { raster, ...rest } = m;
  const bytes = new Uint8Array(raster.data.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(Math.min(1, Math.max(0, raster.data[i]!)) * 255);
  return { ...rest, width: raster.width, height: raster.height, data: toBase64(bytes) };
}

/** A JSON number as is, anything else NaN (which the validators refuse); never `Number()` on untrusted values: it calls their `toString`. */
const num = (v: unknown): number => (typeof v === 'number' ? v : NaN);

const vec2 = (v: unknown): readonly [number, number] => {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number')) throw new ParseError('mask: points must be [x, y] number pairs');
  return [v[0] as number, v[1] as number];
};

/** Rebuilds a mask from known fields only, then validates it. */
export function parseMask(m: unknown): Mask {
  if (!isObject(m)) throw new ParseError('mask: not an object');
  const options = {
    ...(m.invert !== undefined ? { invert: m.invert === true } : {}),
    ...(m.opacity !== undefined ? { opacity: num(m.opacity) } : {}),
  };
  let mask: Mask;
  switch (m.kind) {
    case 'linear':
      mask = { kind: 'linear', from: vec2(m.from), to: vec2(m.to), ...options };
      break;
    case 'radial':
      mask = { kind: 'radial', center: vec2(m.center), radius: vec2(m.radius), feather: num(m.feather), ...options };
      break;
    case 'raster': {
      const { width, height, data } = m;
      if (!Number.isInteger(width) || !Number.isInteger(height) || typeof data !== 'string') throw new ParseError('mask (raster): needs integer width, height and base64 data');
      const bytes = asParseError('mask (raster)', () => fromBase64(data as string));
      const values = new Float32Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) values[i] = bytes[i]! / 255;
      mask = { kind: 'raster', raster: asParseError('', () => createRasterMask(width as number, height as number, values)), ...options };
      break;
    }
    default:
      throw new ParseError(`mask: unknown kind ${JSON.stringify(m.kind)}`);
  }
  asParseError('', () => validateMask(mask));
  return mask;
}

export function parseGeometry(g: unknown): Geometry {
  if (!isObject(g) || !isObject(g.crop)) throw new ParseError('geometry: not an object with a crop');
  const { x, y, width, height } = g.crop;
  const geometry: Geometry = {
    rotate: g.rotate as Geometry['rotate'],
    flipH: g.flipH === true,
    flipV: g.flipV === true,
    straighten: num(g.straighten),
    crop: { x: num(x), y: num(y), width: num(width), height: num(height) },
    ...(g.perspective !== undefined
      ? {
          perspective: (() => {
            if (!Array.isArray(g.perspective) || g.perspective.length !== 4) throw new ParseError('geometry: perspective needs 4 points');
            return g.perspective.map(vec2) as unknown as NonNullable<Geometry['perspective']>;
          })(),
        }
      : {}),
  };
  asParseError('', () => validateGeometry(geometry));
  return geometry;
}

// btoa / atob work on "binary strings"; chunks keep String.fromCharCode's argument list short.
function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}
