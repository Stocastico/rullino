import { describe, expect, it } from 'vitest';
import { applyLutCpu, createLut, formatCube, identityLut, lutFromFunction, parse3dl, parseCube, parseHald } from './lut';

describe('3D LUTs', () => {
  it('builds identity LUTs that map every colour to itself', () => {
    for (const size of [2, 17]) {
      const lut = identityLut(size);
      for (const c of [[0, 0, 0], [1, 1, 1], [0.3, 0.7, 0.1], [0.55, 0.05, 0.99]] as const) {
        applyLutCpu(lut, c[0], c[1], c[2]).forEach((v, i) => expect(v).toBeCloseTo(c[i]!, 6));
      }
    }
  });

  it('interpolates trilinearly between entries', () => {
    // A LUT whose output is a fixed non-linear function: sampling between nodes is linear per axis.
    const lut = lutFromFunction(3, (r, g, b) => [r * r, g, 1 - b]);
    const [r, g, b] = applyLutCpu(lut, 0.25, 0.4, 0.5);
    expect(r).toBeCloseTo((0 + 0.25) / 2, 6); // between nodes 0 (0) and 0.5 (0.25)
    expect(g).toBeCloseTo(0.4, 6);
    expect(b).toBeCloseTo(0.5, 6);
  });

  it('clamps inputs to the LUT domain', () => {
    const lut = identityLut(5);
    expect(applyLutCpu(lut, -0.5, 2, 0.5)).toEqual([0, 1, 0.5]);
  });

  it('rejects malformed data', () => {
    expect(() => createLut(1, new Float32Array(3))).toThrow(/size/);
    expect(() => createLut(4, new Float32Array(10))).toThrow(/192/);
  });
});

describe('.cube parser', () => {
  const cube = `# a comment
TITLE "Swap"
LUT_3D_SIZE 2
DOMAIN_MIN 0 0 0
DOMAIN_MAX 1 1 1
0 0 0
0 1 0
1 0 0
1 1 0
0 0 1
0 1 1
1 0 1
1 1 1
`;
  it('reads size, title and data (red fastest)', () => {
    const lut = parseCube(cube);
    expect(lut.size).toBe(2);
    expect(lut.title).toBe('Swap');
    // This LUT swaps red and green.
    applyLutCpu(lut, 1, 0, 0.25).forEach((v, i) => expect(v).toBeCloseTo([0, 1, 0.25][i]!, 6));
  });

  it('rescales a non-unit domain', () => {
    const lut = parseCube(cube.replace('DOMAIN_MAX 1 1 1', 'DOMAIN_MAX 2 2 2'));
    applyLutCpu(lut, 1, 0, 0).forEach((v, i) => expect(v).toBeCloseTo([0, 0.5, 0][i]!, 6));
  });

  it('rejects 1D LUTs, missing size and wrong counts', () => {
    expect(() => parseCube('LUT_1D_SIZE 4\n0 0 0')).toThrow(/1D/);
    expect(() => parseCube('0 0 0')).toThrow(/LUT_3D_SIZE/);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow(/8/);
  });
});

describe('HaldCLUT', () => {
  it('reads a level-2 identity Hald image (8x8, 4^3 entries)', () => {
    const level = 2;
    const size = level * level;
    const w = level ** 3;
    const px = new Uint8ClampedArray(w * w * 4);
    for (let i = 0; i < size ** 3; i++) {
      const r = i % size;
      const g = Math.floor(i / size) % size;
      const b = Math.floor(i / (size * size));
      px.set([(r / (size - 1)) * 255, (g / (size - 1)) * 255, (b / (size - 1)) * 255, 255], i * 4);
    }
    const lut = parseHald(px, w, w);
    expect(lut.size).toBe(4);
    applyLutCpu(lut, 0.2, 0.6, 0.9).forEach((v, i) => expect(v).toBeCloseTo([0.2, 0.6, 0.9][i]!, 2));
  });

  it('rejects images that are not Hald-shaped', () => {
    expect(() => parseHald(new Uint8ClampedArray(10 * 10 * 4), 10, 10)).toThrow(/Hald/);
  });

  describe('formatCube', () => {
    const warm = lutFromFunction(5, (r, g, b) => [Math.min(1, r * 1.1), g, b * 0.9 + 0.013579]);

    it('writes a .cube that parses back to the same LUT (title, domain, values to 1e-6)', () => {
      const lut = createLut(warm.size, warm.data, { title: 'Warm "evening"', domainMin: [0, -0.1, 0], domainMax: [1, 1, 1.2] });
      const text = formatCube(lut);
      const back = parseCube(text);
      expect(back.size).toBe(5);
      expect(back.title).toBe("Warm 'evening'");
      expect(back.domainMin).toEqual([0, -0.1, 0]);
      expect(back.domainMax).toEqual([1, 1, 1.2]);
      back.data.forEach((v, i) => expect(Math.abs(v - lut.data[i]!)).toBeLessThan(1e-6));
    });

    it('keeps the .cube layout: header lines, then one RGB triple per line with red fastest', () => {
      const lines = formatCube(createLut(2, Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1]), { title: 't' })).trimEnd().split('\n');
      expect(lines.slice(0, 2)).toEqual(['TITLE "t"', 'LUT_3D_SIZE 2']);
      expect(lines.filter((l) => l.startsWith('DOMAIN'))).toEqual([]); // default domain: not written
      expect(formatCube(createLut(2, new Float32Array(24).fill(0.1)))).toContain('\n0.1 0.1 0.1\n'); // six decimals, not float32 noise
      expect(lines.slice(-8)).toEqual(['0 0 0', '1 0 0', '0 1 0', '1 1 0', '0 0 1', '1 0 1', '0 1 1', '1 1 1']);
    });
  });
});

describe('.3dl parser', () => {
  /** Writes a LUT as a .3dl file: red slowest, blue fastest, integer outputs of `max`. */
  const write = (n: number, f: (r: number, g: number, b: number) => [number, number, number], max: number, header = true) => {
    const lines: string[] = [];
    if (header) lines.push(Array.from({ length: n }, (_, i) => Math.round((i / (n - 1)) * max)).join(' '));
    for (let r = 0; r < n; r++) for (let g = 0; g < n; g++) for (let b = 0; b < n; b++) {
      lines.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => Math.round(v * max)).join(' '));
    }
    return lines.join('\n') + '\n';
  };

  it('reads an identity LUT at 10, 12 and 16 bits, with or without the header line', () => {
    for (const max of [1023, 4095, 65535]) for (const header of [true, false]) {
      const lut = parse3dl(write(5, (r, g, b) => [r, g, b], max, header));
      expect(lut.size).toBe(5);
      for (const c of [[0, 0, 0], [1, 1, 1], [0.25, 0.5, 0.75], [0.9, 0.1, 0.4]] as const) {
        applyLutCpu(lut, c[0], c[1], c[2]).forEach((v, i) => expect(v).toBeCloseTo(c[i]!, 3));
      }
    }
  });

  it('puts red on the slowest axis (a red <-> blue swap comes back swapped)', () => {
    const lut = parse3dl(write(3, (r, g, b) => [b, g, r], 1023));
    expect(applyLutCpu(lut, 1, 0, 0)).toEqual([0, 0, 1].map((v) => expect.closeTo(v, 3)));
    expect(applyLutCpu(lut, 0, 0, 1)).toEqual([1, 0, 0].map((v) => expect.closeTo(v, 3)));
    // `data` has red fastest: node (r=2, g=0, b=0) is the third triple and holds the swapped colour.
    expect(lut.data[6]).toBeCloseTo(0, 6);
    expect(lut.data[8]).toBeCloseTo(1, 3);
  });

  it('takes the bit depth from the input positions when they say 4095 even if the outputs are small', () => {
    const text = '0 2047 4095\n' + Array.from({ length: 27 }, () => '100 100 100').join('\n');
    const lut = parse3dl(text);
    expect(lut.data[0]).toBeCloseTo(100 / 4095, 6);
  });

  it('reads floating point outputs in [0, 1]', () => {
    const lut = parse3dl('0 1\n' + ['0 0 0', '0 0 0.5', '0 0.5 0', '0 0.5 0.5', '0.5 0 0', '0.5 0 0.5', '0.5 0.5 0', '0.5 0.5 0.5'].join('\n'));
    expect(lut.size).toBe(2);
    expect(lut.data[3 * 7]).toBeCloseTo(0.5, 6);
    expect(lut.data[(0 + 2 * (0 + 2 * 1)) * 3 + 2]).toBeCloseTo(0.5, 6); // the file's second entry is (r=0, g=0, b=1)
  });

  it('ignores comments, blank lines, CRLF and keyword lines (Mesh, gamma, 3DMESH, LUT8)', () => {
    const body = write(2, (r, g, b) => [r, g, b], 1023, false).trim().split('\n');
    const text = ['# made by hand', '', '3DMESH', 'Mesh 1 10', ...['0 1023'], 'gamma 1.0', ...body, ''].join('\r\n');
    expect(parse3dl(text).size).toBe(2);
  });

  it('rejects malformed files with a clear message', () => {
    expect(() => parse3dl('')).toThrow(/\.3dl: no entries/);
    expect(() => parse3dl('1 2 3\n4 5')).toThrow(/\.3dl: bad line "4 5"/);
    expect(() => parse3dl('0 1 2 3\n' + '1 2 3\n'.repeat(7))).toThrow(/\.3dl: expected 64 entries for size 4, got 7/);
    expect(() => parse3dl('1 2 3\n'.repeat(10))).toThrow(/\.3dl: 10 entries are not a cube/);
    expect(() => parse3dl('0 1\n' + '1 x 3\n'.repeat(8))).toThrow(/\.3dl: bad line/);
  });
});
