// What "Lightroom presets" does: a preset (.xmp) becomes an edit document, a .cube of its colour
// steps (what a LUT can hold: no blur, vignette, grain or mask) and a plain-text report of what was
// approximated or dropped. The conversion is the library's (`importLightroomPreset`).
import { formatCube, type Step } from '@rullino/core';
import { bakeLut, importLightroomPreset, type PresetImportItem } from '@rullino/presets';
import type { OutputFile } from '../page';

export interface Converted {
  /** The preset's name, or its file's. */
  readonly name: string;
  /** A file-name stem made from the preset file's name. */
  readonly stem: string;
  /** The edit document, pretty-printed. */
  readonly json: string;
  readonly steps: readonly Step[];
  /** The colour steps as a .cube; undefined when there are none. */
  readonly cube?: string;
  /** Labels of the steps a LUT cannot hold. */
  readonly skipped: readonly string[];
  readonly report: readonly PresetImportItem[];
}

/** A file name stem: letters and digits, the rest folded into single dashes. */
export function stemOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  return base.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'preset';
}

export function convertPreset(text: string, fileName: string, size = 33): Converted {
  const result = importLightroomPreset(text);
  const bake: Step[] = [];
  const skipped: string[] = [];
  for (const s of result.steps) {
    if (s.filter.kind === 'pointwise' || s.filter.perPixel === true) bake.push(s);
    else skipped.push(s.filter.label);
  }
  const name = result.name ?? fileName.replace(/\.[^.]*$/, '');
  return {
    name,
    stem: stemOf(fileName),
    json: JSON.stringify(result.edit, null, 2) + '\n',
    steps: result.steps,
    ...(bake.length > 0 && { cube: formatCube(bakeLut(bake, { size, title: name })) }),
    skipped,
    report: result.report,
  };
}

/** The report as text: a summary line, then each setting that was not mapped exactly. */
export function reportText(c: Converted): string {
  const count = (s: PresetImportItem['status']) => c.report.filter((i) => i.status === s).length;
  const lines = [`${c.name}: ${count('mapped')} mapped, ${count('approximated')} approximated, ${count('dropped')} dropped`];
  for (const i of c.report) {
    if (i.status === 'mapped') continue;
    lines.push(`${i.status.padEnd(12)} ${i.setting}${i.value !== '' ? ` (${i.value})` : ''}${i.to !== undefined ? ` -> ${i.to}` : ''}${i.note !== undefined ? `: ${i.note}` : ''}`);
  }
  if (c.skipped.length > 0) lines.push(`not in the .cube: ${c.skipped.join(', ')} (a LUT holds colour only)`);
  return lines.join('\n') + '\n';
}

/** The files to hand back: per preset its document, its .cube if any and its report, with unique names. */
export function presetFiles(converted: readonly Converted[]): OutputFile[] {
  const taken = new Set<string>();
  const enc = new TextEncoder();
  const out: OutputFile[] = [];
  for (const c of converted) {
    let stem = c.stem;
    for (let n = 2; taken.has(stem); n++) stem = `${c.stem}-${n}`;
    taken.add(stem);
    out.push({ name: `${stem}.json`, data: enc.encode(c.json) });
    if (c.cube !== undefined) out.push({ name: `${stem}.cube`, data: enc.encode(c.cube) });
    out.push({ name: `${stem}.report.txt`, data: enc.encode(reportText(c)) });
  }
  return out;
}
