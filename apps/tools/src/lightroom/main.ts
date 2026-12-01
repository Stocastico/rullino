import { registerOffline } from '../offline';
import { createRenderer, type Renderer } from '@rullino/web';
import { decodeFile, downloadLink, whereItRan } from '../page';
import { convertPreset, presetFiles, reportText, type Converted } from './plan';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const PREVIEW_SIDE = 800;

let converted: Converted[] = [];
let source: ImageData | undefined;
let renderer: Promise<Renderer> | undefined;

function show() {
  const results = $('results');
  results.replaceChildren();
  for (const c of converted) {
    const box = document.createElement('section');
    const h = document.createElement('h2');
    h.textContent = c.name;
    const pre = document.createElement('pre');
    pre.textContent = reportText(c);
    box.append(h, pre);
    results.append(box);
  }
  const files = presetFiles(converted);
  const downloads = $('downloads');
  downloads.replaceChildren();
  if (files.length > 0) downloadLink(downloads, files, 'rullino-presets.zip');
}

async function preview() {
  const first = converted[0];
  if (!source || !first) return;
  const r = await (renderer ??= createRenderer());
  const after = await r.pixels(source, JSON.parse(first.json));
  const c = $<HTMLCanvasElement>('after');
  [c.width, c.height] = [after.width, after.height];
  c.getContext('2d')!.putImageData(after, 0, 0);
  $('status').textContent = `Previewed ${whereItRan(r)}. Nothing left this device.`;
  $('status').dataset.frame = String(Number($('status').dataset.frame ?? 0) + 1);
}

$<HTMLInputElement>('presets').addEventListener('change', async (e) => {
  const files = [...((e.target as HTMLInputElement).files ?? [])];
  converted = [];
  const problems: string[] = [];
  for (const f of files) {
    try {
      converted.push(convertPreset(await f.text(), f.name));
    } catch (err) {
      problems.push(`${f.name}: ${(err as Error).message}`);
    }
  }
  show();
  $('status').textContent = problems.length > 0 ? problems.join('\n') : `${converted.length} preset${converted.length === 1 ? '' : 's'} converted.`;
  $('status').dataset.error = problems.length > 0 ? 'true' : 'false';
  void preview();
});

$<HTMLInputElement>('photo').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const full = await decodeFile(file);
  const k = Math.min(1, PREVIEW_SIDE / Math.max(full.width, full.height));
  const big = new OffscreenCanvas(full.width, full.height);
  big.getContext('2d')!.putImageData(full, 0, 0);
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(full.width * k)), Math.max(1, Math.round(full.height * k)));
  canvas.getContext('2d')!.drawImage(big, 0, 0, canvas.width, canvas.height);
  source = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const before = $<HTMLCanvasElement>('before');
  [before.width, before.height] = [source.width, source.height];
  before.getContext('2d')!.putImageData(source, 0, 0);
  void preview();
});

registerOffline();
