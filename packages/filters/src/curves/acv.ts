/** The four curves of the `curves` filter, as `.acv` files hold them. */
// A type alias, not an interface: it has to be usable as a step's `params` record.
export type AcvCurves = {
  readonly rgb: [number, number][];
  readonly red: [number, number][];
  readonly green: [number, number][];
  readonly blue: [number, number][];
};

const CHANNELS = ['rgb', 'red', 'green', 'blue'] as const;

/**
 * Reads a Photoshop curves file (`.acv`) into the params of the `curves` filter. The file is
 * big-endian: version (u16, 1 or 4), a curve count (u16), then per curve a point count (u16) and
 * that many pairs of u16 stored **(output, input)** in 0–255. Curve 0 is the composite RGB, then
 * red, green and blue (a fifth one, for CMYK, is ignored); curves a file does not have, and empty
 * ones, stay the identity. Points are sorted by input; one that repeats an input value is replaced
 * by the later one; a lone point gets the ends of the range. At most 16 points per curve, as the
 * filter allows.
 */
export function parseAcv(bytes: Uint8Array): AcvCurves {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4) throw new SyntaxError('.acv: file too short');
  const version = view.getUint16(0);
  if (version !== 1 && version !== 4) throw new SyntaxError(`.acv: unsupported version ${version}`);
  const count = view.getUint16(2);
  const out: Record<(typeof CHANNELS)[number], [number, number][]> = {
    rgb: [[0, 0], [1, 1]],
    red: [[0, 0], [1, 1]],
    green: [[0, 0], [1, 1]],
    blue: [[0, 0], [1, 1]],
  };
  let o = 4;
  for (let i = 0; i < count; i++) {
    if (o + 2 > bytes.length) throw new SyntaxError('.acv: truncated');
    const n = view.getUint16(o);
    o += 2;
    if (o + n * 4 > bytes.length) throw new SyntaxError('.acv: truncated');
    const byInput = new Map<number, number>();
    for (let k = 0; k < n; k++, o += 4) {
      const [output, input] = [view.getUint16(o), view.getUint16(o + 2)];
      for (const v of [output, input]) if (v > 255) throw new SyntaxError(`.acv: value ${v} is not in 0-255`);
      byInput.set(input, output);
    }
    const channel = CHANNELS[i];
    if (channel === undefined || byInput.size === 0) continue;
    const points = [...byInput].sort((a, b) => a[0] - b[0]).map(([x, y]): [number, number] => [x / 255, y / 255]);
    if (points.length === 1) {
      const [x] = points[0]!;
      if (x > 0) points.unshift([0, 0]);
      if (x < 1) points.push([1, 1]);
    }
    if (points.length > 16) throw new SyntaxError(`.acv: a curve with ${points.length} points; the curves filter takes at most 16`);
    out[channel] = points;
  }
  return out;
}
