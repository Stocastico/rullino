// 3D colour lookup tables. A LUT maps an RGB triple in its domain (by default [0, 1]³, meant for
// sRGB-encoded colour) to an RGB output, sampled with trilinear interpolation. The CPU sampler
// here and the WGSL one generated for 'lut' params use the same arithmetic, so results match.

export interface Lut {
  /** Entries per axis (N); data holds N³ RGB triples. */
  readonly size: number;
  /** Row-major with red fastest, then green, then blue (the .cube order). */
  readonly data: Float32Array;
  readonly domainMin: readonly [number, number, number];
  readonly domainMax: readonly [number, number, number];
  readonly title?: string;
}

export const MAX_LUT_SIZE = 128;

export function createLut(
  size: number,
  data: Float32Array,
  options: { title?: string; domainMin?: readonly [number, number, number]; domainMax?: readonly [number, number, number] } = {},
): Lut {
  if (!Number.isInteger(size) || size < 2 || size > MAX_LUT_SIZE) throw new RangeError(`LUT size must be an integer in [2, ${MAX_LUT_SIZE}], got ${size}`);
  if (data.length !== size ** 3 * 3) throw new RangeError(`a ${size}³ LUT needs ${size ** 3 * 3} values, got ${data.length}`);
  const domainMin = options.domainMin ?? [0, 0, 0];
  const domainMax = options.domainMax ?? [1, 1, 1];
  if (!domainMin.every((v, i) => domainMax[i]! > v)) throw new RangeError('LUT domain max must exceed min on every axis');
  return { size, data, domainMin, domainMax, ...(options.title !== undefined ? { title: options.title } : {}) };
}

export function lutFromFunction(size: number, f: (r: number, g: number, b: number) => readonly [number, number, number]): Lut {
  const data = new Float32Array(size ** 3 * 3);
  const n = size - 1;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) data.set(f(r / n, g / n, b / n), ((b * size + g) * size + r) * 3);
  return createLut(size, data);
}

export const identityLut = (size = 2) => lutFromFunction(size, (r, g, b) => [r, g, b]);

/** Samples a LUT at an RGB input (domain-normalised and clamped), trilinear. Mirrors the WGSL sampler. */
export function applyLutCpu(lut: Lut, r: number, g: number, b: number): [number, number, number] {
  const n = lut.size - 1;
  const coord = [r, g, b].map((v, i) => {
    const t = (v - lut.domainMin[i]!) / (lut.domainMax[i]! - lut.domainMin[i]!);
    const p = Math.min(1, Math.max(0, t)) * n;
    const i0 = Math.min(Math.floor(p), n - 1);
    return [i0, p - i0] as const;
  });
  const [[r0, fr], [g0, fg], [b0, fb]] = coord as [readonly [number, number], readonly [number, number], readonly [number, number]];
  const at = (ri: number, gi: number, bi: number, c: number) => lut.data[((bi * lut.size + gi) * lut.size + ri) * 3 + c]!;
  const lerp = (a: number, b2: number, t: number) => a + (b2 - a) * t;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c00 = lerp(at(r0, g0, b0, c), at(r0 + 1, g0, b0, c), fr);
    const c10 = lerp(at(r0, g0 + 1, b0, c), at(r0 + 1, g0 + 1, b0, c), fr);
    const c01 = lerp(at(r0, g0, b0 + 1, c), at(r0 + 1, g0, b0 + 1, c), fr);
    const c11 = lerp(at(r0, g0 + 1, b0 + 1, c), at(r0 + 1, g0 + 1, b0 + 1, c), fr);
    out[c] = lerp(lerp(c00, c10, fg), lerp(c01, c11, fg), fb);
  }
  return out;
}

/** Parses an Adobe/Resolve .cube file (3D LUTs only). */
export function parseCube(text: string): Lut {
  let size = 0;
  let title: string | undefined;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];
  const triple = (parts: string[], line: string): [number, number, number] => {
    const v = parts.map(Number);
    if (v.length !== 3 || !v.every(Number.isFinite)) throw new SyntaxError(`.cube: bad line "${line}"`);
    return v as [number, number, number];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const [head, ...rest] = line.split(/\s+/);
    switch (head) {
      case 'TITLE':
        title = line.slice(5).trim().replace(/^"|"$/g, '');
        break;
      case 'LUT_1D_SIZE':
        throw new SyntaxError('.cube: 1D LUTs are not supported, only 3D');
      case 'LUT_3D_SIZE':
        size = Number(rest[0]);
        break;
      case 'DOMAIN_MIN':
        domainMin = triple(rest, line);
        break;
      case 'DOMAIN_MAX':
        domainMax = triple(rest, line);
        break;
      default:
        if (/^[A-Z_]+$/.test(head!)) break; // other keywords (e.g. LUT_3D_INPUT_RANGE) are ignored
        values.push(...triple([head!, ...rest], line));
    }
  }
  if (!size) throw new SyntaxError('.cube: missing LUT_3D_SIZE');
  if (values.length !== size ** 3 * 3) throw new SyntaxError(`.cube: expected ${size ** 3} entries for size ${size}, got ${values.length / 3}`);
  return createLut(size, Float32Array.from(values), { ...(title !== undefined ? { title } : {}), domainMin, domainMax });
}

/**
 * Parses an Autodesk / Lustre / Nuke `.3dl` file: an optional first line of input sample positions
 * (its length is the size), then N³ lines of integer RGB outputs with **red varying slowest**
 * (`.cube` has red fastest), 8, 10, 12 or 16 bits, or floats in [0, 1]. The bit depth follows the
 * last input position when it is 255 / 1023 / 4095 / 65535, else a Lustre `Mesh <in> <out>` line,
 * else the largest output value. Other keyword lines (`3DMESH`, `gamma`, `LUT8`…) and `#` comments
 * are ignored.
 */
export function parse3dl(text: string): Lut {
  const rows: number[][] = [];
  let meshSize = 0;
  let meshBits = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (line === '') continue;
    const parts = line.split(/\s+/);
    if (!Number.isFinite(Number(parts[0]))) {
      if (/^mesh$/i.test(parts[0]!) && parts.length >= 3) {
        const [a, b] = [Number(parts[1]), Number(parts[2])];
        if (Number.isInteger(a) && a >= 0 && a <= 7 && Number.isInteger(b) && b >= 1 && b <= 16) [meshSize, meshBits] = [2 ** a + 1, b];
      }
      continue;
    }
    const v = parts.map(Number);
    if (!v.every(Number.isFinite)) throw new SyntaxError(`.3dl: bad line "${line}"`);
    rows.push(v);
  }
  if (rows.length === 0) throw new SyntaxError('.3dl: no entries');
  // A first line that is not a triple is the input positions; a triple is one only when the rest is a cube of 3.
  const first = rows[0]!;
  const header = first.length !== 3 || rows.length - 1 === 27 ? first : undefined;
  const entries = header ? rows.slice(1) : rows;
  for (const e of entries) if (e.length !== 3) throw new SyntaxError(`.3dl: bad line "${e.join(' ')}"`);
  let size = header ? header.length : meshSize;
  if (!size) {
    size = Math.round(Math.cbrt(entries.length));
    if (size ** 3 !== entries.length) throw new SyntaxError(`.3dl: ${entries.length} entries are not a cube`);
  }
  if (entries.length !== size ** 3) throw new SyntaxError(`.3dl: expected ${size ** 3} entries for size ${size}, got ${entries.length}`);
  const top = header ? header[header.length - 1]! : 0;
  let max = [255, 1023, 4095, 65535].includes(top) ? top : meshBits ? 2 ** meshBits - 1 : top === 1 ? 1 : 0;
  if (!max) {
    let peak = 0;
    let whole = true;
    for (const e of entries) for (const x of e) {
      peak = Math.max(peak, x);
      if (!Number.isInteger(x)) whole = false;
    }
    max = !whole || peak <= 1 ? 1 : peak <= 1023 ? 1023 : peak <= 4095 ? 4095 : 65535;
  }
  const data = new Float32Array(size ** 3 * 3);
  let i = 0;
  for (let r = 0; r < size; r++) for (let g = 0; g < size; g++) for (let b = 0; b < size; b++) {
    const e = entries[i++]!;
    const o = (r + size * (g + size * b)) * 3;
    data[o] = e[0]! / max;
    data[o + 1] = e[1]! / max;
    data[o + 2] = e[2]! / max;
  }
  return createLut(size, data);
}

/**
 * Writes a LUT as an Adobe/Resolve .cube file (the format `parseCube` reads): TITLE (double quotes
 * in it become single ones), LUT_3D_SIZE, DOMAIN_MIN / DOMAIN_MAX unless they are [0, 1]³, then
 * one RGB triple per line, red fastest, six decimals.
 */
export function formatCube(lut: Lut): string {
  const num = (v: number) => String(Number(v.toFixed(6)) || 0);
  const triple = (t: ArrayLike<number>) => Array.from(t, num).join(' ');
  const lines: string[] = [];
  if (lut.title !== undefined) lines.push(`TITLE "${lut.title.replace(/"/g, "'")}"`);
  lines.push(`LUT_3D_SIZE ${lut.size}`);
  const unit = lut.domainMin.every((v) => v === 0) && lut.domainMax.every((v) => v === 1);
  if (!unit) lines.push(`DOMAIN_MIN ${triple(lut.domainMin)}`, `DOMAIN_MAX ${triple(lut.domainMax)}`);
  for (let i = 0; i < lut.data.length; i += 3) lines.push(triple(lut.data.subarray(i, i + 3)));
  return lines.join('\n') + '\n';
}

/** Reads a HaldCLUT image (level L: L³ x L³ pixels, L² entries per axis) from RGBA bytes. */
export function parseHald(pixels: Uint8ClampedArray, width: number, height: number): Lut {
  const level = Math.round(Math.cbrt(width));
  if (width !== height || level < 2 || level ** 3 !== width) throw new RangeError(`not a HaldCLUT: expected a square image L³ wide, got ${width}x${height}`);
  const size = level * level;
  const data = new Float32Array(size ** 3 * 3);
  for (let i = 0; i < size ** 3; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = pixels[i * 4 + c]! / 255;
  return createLut(size, data);
}

/**
 * WGSL for `fn <fnName>(rgb: vec3f) -> vec3f`, sampling the 3D texture `tex` (N³, RGB in .rgb) with
 * the domain in `<domain>[0].xyz` / `<domain>[1].xyz`. Same arithmetic as {@link applyLutCpu}.
 */
export function lutSamplerWgsl(fnName: string, tex: string, domain: string): string {
  return /* wgsl */ `
fn ${fnName}(rgb: vec3f) -> vec3f {
  let n = f32(textureDimensions(${tex}).x - 1u);
  let lo = ${domain}[0].xyz;
  let p = clamp((rgb - lo) / (${domain}[1].xyz - lo), vec3f(0.0), vec3f(1.0)) * n;
  let i0 = min(floor(p), vec3f(n - 1.0));
  let f = p - i0;
  let i = vec3i(i0);
  let c000 = textureLoad(${tex}, i, 0).rgb;
  let c100 = textureLoad(${tex}, i + vec3i(1, 0, 0), 0).rgb;
  let c010 = textureLoad(${tex}, i + vec3i(0, 1, 0), 0).rgb;
  let c110 = textureLoad(${tex}, i + vec3i(1, 1, 0), 0).rgb;
  let c001 = textureLoad(${tex}, i + vec3i(0, 0, 1), 0).rgb;
  let c101 = textureLoad(${tex}, i + vec3i(1, 0, 1), 0).rgb;
  let c011 = textureLoad(${tex}, i + vec3i(0, 1, 1), 0).rgb;
  let c111 = textureLoad(${tex}, i + vec3i(1, 1, 1), 0).rgb;
  let c00 = c000 + (c100 - c000) * f.x;
  let c10 = c010 + (c110 - c010) * f.x;
  let c01 = c001 + (c101 - c001) * f.x;
  let c11 = c011 + (c111 - c011) * f.x;
  let c0 = c00 + (c10 - c00) * f.y;
  let c1 = c01 + (c11 - c01) * f.y;
  return c0 + (c1 - c0) * f.z;
}`;
}
