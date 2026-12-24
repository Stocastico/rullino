// Installs the packages the way a user would and runs them: builds, `pnpm pack`s each package, installs
// the tarballs into a throwaway project outside the repo, then
//   1. checks what the tarballs contain (dist only, exports pointing at dist, no workspace: ranges),
//   2. imports them under plain Node ESM and runs the CPU path,
//   3. bundles them with Vite and runs a GPU filter in headless Chromium, compared with the CPU one,
//   4. builds examples/konva-editor against them and moves its exposure slider,
//   5. runs examples/node-batch on a folder of photos and checks the files it writes, then the `rullino` command of the node tarball on the same photos,
//   6. builds examples/worker-fallback and drives it on the CPU worker backend,
//   7. builds examples/nextjs-server-render with Next.js, starts it and drives preview + server render in Chromium,
//   8. builds examples/filerobot-looks (Filerobot Image Editor with konvaFilter looks) and switches looks in it.
// Slow (a minute or two), so it has its own command: `pnpm test:pack`.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { copyFileSync, cpSync, existsSync, mkdirSync, statSync, readFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { launchOptions } from './browser-launch.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url)); // not .pathname: it breaks Windows paths
const PACKAGES = ['core', 'filters', 'presets', 'ml', 'node', 'web', 'konva', 'codecs', 'editor', 'mcp'];
const version = JSON.parse(readFileSync(join(repo, 'packages/core/package.json'), 'utf8')).version;
const failures = [];
const check = (ok, msg) => ok || failures.push(msg);
// shell on Windows: pnpm and npm are .cmd shims there
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], shell: process.platform === 'win32' && cmd !== 'node' });

const work = mkdtempSync(join(tmpdir(), 'rullino-pack-'));
const tarballs = join(work, 'tarballs');
const project = join(work, 'project');
mkdirSync(tarballs);
mkdirSync(project);

try {
  run('pnpm', ['-r', '--filter', './packages/*', 'build'], repo);

  // 1. The tarballs.
  for (const name of PACKAGES) run('pnpm', ['pack', '--pack-destination', tarballs], join(repo, 'packages', name));
  const files = readdirSync(tarballs);
  check(files.length === PACKAGES.length, `expected ${PACKAGES.length} tarballs, got ${files.join(', ')}`);
  for (const name of PACKAGES) {
    const tgz = join(tarballs, files.find((f) => f === `rullino-${name}-${version}.tgz`) ?? `missing-${name}`);
    const listing = run('tar', ['-tzf', tgz], work).split('\n').filter(Boolean);
    const stray = listing.filter((f) => !/^package\/(dist\/|package\.json$|README\.md$|LICENSE$)/.test(f) && !(name === 'core' && f === 'package/edit.schema.json'));
    check(stray.length === 0, `${name}: unexpected files in the tarball: ${stray.slice(0, 5).join(', ')}`);
    check(listing.some((f) => f === 'package/dist/index.js') && listing.some((f) => f === 'package/dist/index.d.ts'), `${name}: dist/index.js / index.d.ts missing`);
    check(listing.includes('package/LICENSE'), `${name}: LICENSE missing from the tarball`);
    check(!listing.some((f) => /\.test\.|test-utils/.test(f)), `${name}: test files in the tarball`);
    // What the release workflow runs on each tarball (with "./": without it npm reads "dir/x.tgz" as a GitHub repo).
    try {
      run('npm', ['publish', '--dry-run', `./${basename(tgz)}`, '--access', 'public', '--tag', 'next'], tarballs);
    } catch (e) {
      failures.push(`${name}: npm publish --dry-run of the tarball failed: ${e.message}`);
    }
    const pkg = JSON.parse(run('tar', ['-xzOf', tgz, 'package/package.json'], work));
    check(JSON.stringify(pkg.exports).includes('./dist/index.js') && !JSON.stringify(pkg.exports).includes('/src/'), `${name}: exports do not point at dist: ${JSON.stringify(pkg.exports)}`);
    const ranges = JSON.stringify({ ...pkg.dependencies, ...pkg.peerDependencies });
    check(!ranges.includes('workspace:'), `${name}: workspace: range left in the tarball: ${ranges}`);
  }

  // 2. Install and run under Node.
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({ name: 'pack-smoke', private: true, type: 'module', dependencies: { ...Object.fromEntries(PACKAGES.map((n) => [`@rullino/${n}`, `file:../tarballs/rullino-${n}-${version}.tgz`])), konva: '10.9.0', sharp: '0.35.5' } }),
  );
  run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], project);

  writeFileSync(
    join(project, 'check-node.mjs'),
    `import * as core from '@rullino/core';
import * as internal from '@rullino/core/internal';
import { filters, exposure } from '@rullino/filters';
import * as presets from '@rullino/presets';
import * as ml from '@rullino/ml';
import * as mlInternal from '@rullino/ml/internal';
import { createRenderer } from '@rullino/node';
import * as codecs from '@rullino/codecs';
import * as editor from '@rullino/editor';
import * as editorInternal from '@rullino/editor/internal';
const out = {};
// @rullino/editor from its tarball: the model runs in Node (the element itself needs a browser: defineRullinoEditor is only a function here).
out.editor = typeof editor.defineRullinoEditor === 'function' && !('createCropOverlay' in editor) && typeof editorInternal.createCropOverlay === 'function' && editor.toDocument(editor.addStep(editor.emptyModel(), 'exposure')).version === 3;
// @rullino/codecs from its tarball: a JPEG and a 16-bit TIFF round trip, and decode() telling them apart.
{
  const rgba = { width: 9, height: 7, data: Uint8Array.from({ length: 9 * 7 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) % 256)) };
  const jpeg = codecs.encodeJpeg(rgba, { quality: 0.95, subsampling: '4:4:4' });
  const back = await codecs.decode(jpeg);
  const tiff = await codecs.encodeTiff({ width: 2, height: 1, bitDepth: 16, data: Uint16Array.from([1, 2, 3, 65535, 40000, 5, 6, 65535]) });
  const t = await codecs.decode(tiff);
  // Metadata from the tarball: a recipe embedded and read back.
  const carried = await codecs.carryMetadata(undefined, jpeg, { width: 9, height: 7, edit: '{"version":3}' });
  out.codecsMetadata = codecs.readXmpEdit((await codecs.readMetadata(carried)).xmp) === '{"version":3}';
  out.codecs = back.format === 'jpeg' && back.width === 9 && Math.abs(back.data[4] - rgba.data[4]) < 12 && t.format === 'tiff' && t.bitDepth === 16 && t.data[4] === 40000 && codecs.detectFormat(new Uint8Array(4)) === undefined;
}
out.core = typeof core.defineFilter === 'function' && !('passShader' in core) && typeof internal.passShader === 'function';
out.ml = typeof ml.createMiganInpainter === 'function' && !('samInput' in ml) && typeof mlInternal.samInput === 'function';
out.presets = typeof presets.lookSteps === 'function';
out.filters = filters.length > 40;
// CPU path: +1 EV doubles linear light; a chain on a 2 x 1 image.
const img = core.createImage(2, 1, Float32Array.from([0.1, 0.2, 0.3, 1, 0.4, 0.2, 0.1, 0.5]));
const res = core.runChainCpu([{ filter: exposure, params: { ev: 1 } }], img);
out.cpu = Math.abs(res.data[0] - 0.2) < 1e-6 && Math.abs(res.data[4] - 0.8) < 1e-6 && res.data[7] === 0.5;
// The README examples of filters, presets and autoAdjust, on the packed packages.
const blurred = core.runChainCpu([{ filter: filters.find((f) => f.id === 'gaussianBlur'), params: { sigma: 3 } }, { filter: filters.find((f) => f.id === 'vignette') }], core.createImage(64, 64));
out.readmeFilters = blurred.width === 64 && Object.keys(filters.find((f) => f.id === 'gaussianBlur').params).join() === 'sigma';
const looked = core.runChainCpu(presets.lookSteps(presets.looks[0], { intensity: 0.8 }), core.createImage(16, 16));
out.readmePresets = looked.width === 16 && presets.looks.length >= 10;
const { autoAdjust } = await import('@rullino/filters');
out.readmeAuto = typeof autoAdjust(core.createImage(32, 32)) === 'object';
// The JSON Schema of edit documents ships with core and describes both versions (v2 chains, v3 graphs); parseEdit ships too.
const schema = (await import('@rullino/core/edit.schema.json', { with: { type: 'json' } })).default;
out.editSchema = schema.$defs.documentV2.properties.version.const === core.CHAIN_VERSION && schema.$defs.documentV3.properties.version.const === core.EDIT_VERSION;
out.parseEdit = core.parseEdit({ version: 3, inputs: { photo: {} }, nodes: [{ id: 'a', from: 'photo', steps: [] }, { id: 'b', kind: 'resize', from: 'a', scale: 0.5 }] }, { filters }).nodes.length === 2;
// The root README quick start: the edit as JSON, replayed on the CPU.
const edit = JSON.stringify(core.serializeChain([{ filter: exposure, params: { ev: 0.3 } }, { filter: filters.find((f) => f.id === 'contrast'), params: { amount: 0.15 } }], { output: { format: 'png', longSide: 2048 } }));
const replayed = await core.applyEdit(img, JSON.parse(edit), { filters });
const manual = core.runChainCpu(core.parseChain(JSON.parse(edit), { filters }).steps, img);
// serializeChain writes version 3 (one input, one chain node); the README's hand-written version 2 JSON renders the same.
const readmeV2 = { version: 2, steps: [{ filter: 'exposure', params: { ev: 0.3 } }, { filter: 'contrast', params: { amount: 0.15 } }] };
const fromReadme = await core.applyEdit(img, readmeV2, { filters });
out.readmeJson = edit.startsWith('{"version":3,"inputs":{"main":{}},"nodes":[{"id":"edit","from":"main","steps":[{"filter":"exposure","params":{"ev":0.3}},') && replayed.data.every((v, i) => v === manual.data[i]) && fromReadme.data.every((v, i) => v === manual.data[i]);
// @rullino/node without the optional webgpu package: 'auto' falls back to the CPU and says why,
// and a look document renders to a PNG.
const renderer = await createRenderer();
const png = (await renderer.render({ data: new Uint8Array(8 * 6 * 4).fill(200), width: 8, height: 6 }, presets.lookEdit(presets.looks[0]))).bytes;
out.nodeFallback = renderer.backend === 'cpu' && /webgpu/.test(renderer.reason ?? '') && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
// render() embeds the document (loading @rullino/codecs from the installed tarball through its dynamic import).
out.nodeEmbedsEdit = JSON.parse(codecs.readXmpEdit((await codecs.readMetadata(png)).xmp) ?? 'null')?.version === 3;
// Worker threads, from the installed package: its dist/worker.js, three threads, an image cut into
// bands with the same result as the calling thread (bit for bit), a step that needs the whole image in the middle.
const photo = core.createImage(120, 90, Float32Array.from({ length: 120 * 90 * 4 }, (_, i) => (i % 4 === 3 ? 1 : ((i * 7) % 251) / 251)));
const threadedEdit = JSON.parse(JSON.stringify(core.serializeChain([
  { filter: filters.find((f) => f.id === 'gaussianBlur'), params: { sigma: 2 } },
  { filter: filters.find((f) => f.id === 'equalize') },
  { filter: filters.find((f) => f.id === 'vignette') },
])));
const threaded = await createRenderer({ backend: 'cpu', threads: 3, pool: { createAtPixels: 0, useAtPixels: 0, forceBands: true } });
const unthreaded = await createRenderer({ backend: 'cpu' });
const [a, b] = [await threaded.apply(photo, threadedEdit), await unthreaded.apply(photo, threadedEdit)];
out.nodeThreads = threaded.threads === 3 && a.data.every((v, i) => Object.is(v, b.data[i]));
threaded.destroy();
console.log(JSON.stringify(out));
`,
  );
  const node = JSON.parse(run('node', ['check-node.mjs'], project));
  for (const [key, ok] of Object.entries(node)) check(ok, `node check failed: ${key}`);

  // 5. examples/node-batch on the tarballs (CPU: the project has no webgpu), run the way its README says.
  const batch = join(project, 'node-batch');
  const photos = join(batch, 'photos');
  mkdirSync(photos, { recursive: true });
  for (const f of ['batch.mjs', 'edit.json']) copyFileSync(join(repo, 'examples/node-batch', f), join(batch, f));
  copyFileSync(join(repo, 'examples/konva-editor/photo.jpg'), join(photos, 'one.jpg'));
  copyFileSync(join(repo, 'examples/konva-editor/photo.jpg'), join(photos, 'two.JPEG'));
  writeFileSync(join(photos, 'notes.txt'), 'not a photo');
  const batchLog = run('node', ['batch.mjs', 'edit.json', 'photos', 'out'], batch);
  const written = existsSync(join(batch, 'out')) ? readdirSync(join(batch, 'out')).sort() : [];
  check(written.join() === 'one.jpg,two.jpg', `node-batch example wrote ${written.join() || 'nothing'}`);
  for (const f of written) {
    const bytes = readFileSync(join(batch, 'out', f));
    check(bytes[0] === 0xff && bytes[1] === 0xd8 && statSync(join(batch, 'out', f)).size > 5000, `node-batch example: ${f} is not a JPEG`);
  }
  // The document's output.longSide (1600) is applied to the 2048 x 1536 source.
  const sizes = run('node', ['-e', `import('sharp').then(async ({ default: sharp }) => console.log((await Promise.all(process.argv.slice(1).map((f) => sharp(f).metadata()))).map((m) => m.width + 'x' + m.height).join()))`, ...written.map((f) => join('out', f))], batch).trim();
  check(sizes === '1600x1200,1600x1200', `node-batch example output sizes: ${sizes}`);
  check(/2 photos/.test(batchLog), `node-batch example log: ${batchLog.trim()}`);
  console.log(`pack-smoke: node-batch example ${batchLog.trim().split('\n').pop()}`);

  // 5b. The `rullino` command the @rullino/node tarball installs (node_modules/.bin), on the same photos.
  const cli = join(project, 'node_modules', '.bin', process.platform === 'win32' ? 'rullino.cmd' : 'rullino');
  const cliLog = run(cli, ['render', '--edit', 'edit.json', 'photos', '-o', 'cli-out', '--backend', 'cpu'], batch);
  const cliWritten = existsSync(join(batch, 'cli-out')) ? readdirSync(join(batch, 'cli-out')).sort() : [];
  check(cliWritten.join() === 'one.jpg,two.jpg' && /2 photos/.test(cliLog), `rullino command wrote ${cliWritten.join() || 'nothing'}: ${cliLog.trim()}`);
  check(run(cli, ['looks'], batch).split('\n').includes('golden'), 'rullino looks does not list the golden look');
  console.log(`pack-smoke: rullino command ${cliLog.trim().split('\n').pop()}`);

  // 5c. The `rullino-mcp` server the @rullino/mcp tarball installs: three messages on stdin, the answers on stdout.
  const mcp = join(project, 'node_modules', '.bin', process.platform === 'win32' ? 'rullino-mcp.cmd' : 'rullino-mcp');
  const messages = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pack-smoke', version: '0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'looks', arguments: {} } },
  ];
  const mcpOut = execFileSync(mcp, [], { cwd: batch, encoding: 'utf8', input: messages.map((m) => JSON.stringify(m)).join('\n') + '\n', stdio: ['pipe', 'pipe', 'inherit'], shell: process.platform === 'win32' }).trim().split('\n').map((l) => JSON.parse(l));
  check(mcpOut.length === 3 && mcpOut[0].result.serverInfo.name === 'rullino', `rullino-mcp answers: ${JSON.stringify(mcpOut).slice(0, 200)}`);
  check(mcpOut[1].result.tools.map((t) => t.name).join() === 'render,validate,looks,info,diff', 'rullino-mcp tools');
  check(mcpOut[2].result.isError === false && mcpOut[2].result.content[0].text.split('\n').includes('golden'), 'rullino-mcp looks does not list the golden look');
  console.log('pack-smoke: rullino-mcp lists its tools and the looks');

  // 3. Bundle with Vite and run a GPU filter in Chromium.
  writeFileSync(join(project, 'index.html'), '<!doctype html><html><body><script type="module" src="./main.js"></script></body></html>');
  writeFileSync(
    join(project, 'main.js'),
    `import { createGpuContext, createImage, fromFloat16Array, importImage, Pipeline, readImage, readSrgb8, runFilter, toFloat16Array, uploadImage } from '@rullino/core';
import { filters } from '@rullino/filters';
import { createRenderer } from '@rullino/web';
import { attachEdit } from '@rullino/konva';
import Konva from 'konva';
const ctx = await createGpuContext();
const w = 17, h = 9; // odd sizes: workgroup bounds, row padding
const data = new Float32Array(w * h * 4);
for (let i = 0; i < w * h; i++) data.set([(i % 7) / 7, (i % 5) / 5, (i % 3) / 3, 1], i * 4);
const src = createImage(w, h, fromFloat16Array(toFloat16Array(data)));
const result = {};
// An image param (the depth map of the lens blur) goes through the packed packages too.
const depth = createImage(4, 3);
for (let i = 0; i < 12; i++) depth.data.set([i / 11, i / 11, i / 11, 1], i * 4);
for (const [id, params] of [['exposure', { ev: 0.7 }], ['gaussianBlur', { sigma: 2 }], ['lensBlur', { depth, focus: 1, range: 0, radius: 5 }]]) {
  const f = filters.find((x) => x.id === id);
  const gpu = await readImage(ctx, runFilter(ctx, f, uploadImage(ctx, src), params));
  const cpu = f.cpu(src, params);
  let worst = 0;
  for (let i = 0; i < cpu.data.length; i++) worst = Math.max(worst, Math.abs(gpu.data[i] - cpu.data[i]));
  result[id] = worst;
}
// The core README quick start: a Pipeline over an imported image, read back as sRGB.
const exposure = filters.find((x) => x.id === 'exposure');
const flat = new ImageData(4, 4);
for (let i = 0; i < 16; i++) flat.data.set([100, 150, 200, 255], i * 4);
const pipeline = new Pipeline(ctx);
pipeline.setSource(importImage(ctx, await createImageBitmap(flat, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })));
const rgba = await readSrgb8(ctx, pipeline.run([{ filter: exposure, params: { ev: 0 } }]));
result.quickstartPixel = Math.max(Math.abs(rgba[0] - 100), Math.abs(rgba[1] - 150), Math.abs(rgba[2] - 200), Math.abs(rgba[3] - 255)); // an ev 0 chain returns the image (8-bit rounding)
// @rullino/web: the CPU backend in its module worker (the worker file must survive the bundle)
// against the WebGPU backend, on a look (LUT by name) and a blur.
let workers = 0;
const NativeWorker = Worker;
window.Worker = class extends NativeWorker { constructor(...a) { super(...a); workers++; } };
const doc = { version: 2, steps: [{ filter: 'applyLut', params: { look: { ref: 'look:noir' } } }, { filter: 'gaussianBlur', params: { sigma: 1.5 } }] };
const onGpu = await createRenderer();
const onCpu = await createRenderer({ backend: 'cpu' });
const [a, b] = [await onGpu.apply(src, doc), await onCpu.apply(src, doc)];
let webWorst = onGpu.backend === 'gpu' && onCpu.backend === 'cpu' ? 0 : 1;
for (let i = 0; i < a.data.length; i++) webWorst = Math.max(webWorst, Math.abs(a.data[i] - b.data[i]));
result.webCpuWorkerVsGpu = workers === 1 ? webWorst : 1;
// Band workers from the packed package (dist/band-worker.js must survive the bundle): two of them,
// bands forced, give the bytes of the single worker (0 = identical and really banded).
let bandJobs = 0;
const banded = await createRenderer({ backend: 'cpu', threads: 2, pool: { createAtPixels: 0, useAtPixels: 0, forceBands: true, onRender: (i) => (bandJobs += i.bands) } });
const c = await banded.apply(src, doc);
let threadsWorst = bandJobs > 1 ? 0 : 1;
for (let i = 0; i < b.data.length; i++) threadsWorst = Math.max(threadsWorst, Math.abs(c.data[i] - b.data[i]));
result.webThreads = threadsWorst;
// @rullino/konva: a preview at the node's size swapped into a Konva.Image (0 = ok).
const stage = new Konva.Stage({ container: document.body.appendChild(document.createElement('div')), width: 40, height: 30 });
const layer = new Konva.Layer();
stage.add(layer);
const picture = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
const node = new Konva.Image({ image: picture, width: 20, height: 15 });
layer.add(node);
const editor = await attachEdit(node, { renderer: onGpu, pixelRatio: 1 });
await editor.set({ version: 2, steps: [{ filter: 'exposure', params: { ev: 1 } }] });
result.konvaPreview = node.image() !== picture && node.image().width === 20 && node.image().height === 15 ? 0 : 1;
window.__result = result;
`,
  );
  await build({ root: project, logLevel: 'error', build: { outDir: 'out', target: 'esnext' } });
  const server = await preview({ root: project, build: { outDir: 'out' }, preview: { port: 0 } });
  const browser = await chromium.launch(launchOptions());
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => { failures.push(`page error: ${e.message}`); console.error('page error:', e.message); });
    page.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.__result, null, { timeout: 60000 });
    const result = await page.evaluate(() => window.__result);
    for (const [id, worst] of Object.entries(result)) check(id === 'quickstartPixel' ? worst <= 1 : worst < 5e-3, `${id}: GPU and CPU differ by ${worst} through the packed packages`);
    console.log(`pack-smoke: GPU vs CPU max difference ${JSON.stringify(result)}`);

    // 4. examples/konva-editor, built against the tarballs: the slider changes the shown preview.
    const example = join(project, 'konva-editor');
    mkdirSync(example);
    for (const f of ['index.html', 'main.js', 'photo.jpg']) copyFileSync(join(repo, 'examples/konva-editor', f), join(example, f));
    await build({ root: example, configFile: false, logLevel: 'error', build: { outDir: 'out', target: 'esnext' } });
    const exampleServer = await preview({ root: example, configFile: false, build: { outDir: 'out' }, preview: { port: 0 } });
    try {
      await page.goto(exampleServer.resolvedUrls.local[0]);
      await page.waitForFunction(() => window.example, null, { timeout: 60000 });
      const shown = await page.evaluate(async () => {
        const red = () => {
          const img = window.example.node.image();
          return img instanceof HTMLCanvasElement ? img.getContext('2d').getImageData(img.width >> 1, img.height >> 1, 1, 1).data[0] : -1;
        };
        const before = red();
        const ev = document.querySelector('[name=ev]');
        ev.value = '1.5';
        ev.dispatchEvent(new Event('input', { bubbles: true }));
        // The page's own input listener must render it: poll, do not call set() here.
        for (let i = 0; i < 300 && red() <= before + 20; i++) await new Promise((r) => setTimeout(r, 100));
        return { width: window.example.node.image().width, before, after: red() };
      });
      check(shown.width === 640 && shown.before >= 0 && shown.after > shown.before + 20, `konva-editor example: ${JSON.stringify(shown)}`);
      console.log(`pack-smoke: konva-editor example ${JSON.stringify(shown)}`);
    } finally {
      await exampleServer.close();
    }

    // 6. examples/worker-fallback: forced onto the CPU worker, the slider changes the picture and the page stays responsive.
    const fallback = join(project, 'worker-fallback');
    mkdirSync(fallback);
    for (const f of ['index.html', 'main.js']) copyFileSync(join(repo, 'examples/worker-fallback', f), join(fallback, f));
    copyFileSync(join(repo, 'examples/konva-editor/photo.jpg'), join(fallback, 'photo.jpg'));
    await build({ root: fallback, configFile: false, logLevel: 'error', build: { outDir: 'out', target: 'esnext' } });
    const fallbackServer = await preview({ root: fallback, configFile: false, build: { outDir: 'out' }, preview: { port: 0 } });
    try {
      await page.goto(`${fallbackServer.resolvedUrls.local[0]}?backend=cpu`);
      await page.waitForFunction(() => window.example, null, { timeout: 60000 });
      const shown = await page.evaluate(async () => {
        const red = () => document.querySelector('canvas').getContext('2d').getImageData(320, 240, 1, 1).data[0];
        const wait = async (ok) => { for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 100)); };
        await wait(() => window.example.renders > 0);
        const before = red();
        const ev = document.querySelector('[name=ev]');
        ev.value = '1.5';
        ev.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(() => red() > before + 20);
        return { backend: window.example.renderer.backend, before, after: red(), status: document.querySelector('#status').value };
      });
      check(shown.backend === 'cpu' && shown.before >= 0 && shown.after > shown.before + 20 && /CPU/.test(shown.status), `worker-fallback example: ${JSON.stringify(shown)}`);
      console.log(`pack-smoke: worker-fallback example ${JSON.stringify(shown)}`);
    } finally {
      await fallbackServer.close();
    }

    // 7. examples/nextjs-server-render: `next build` against the tarballs (no webgpu: the route renders on the CPU),
    // `next start`, then the page previews, the button renders on the server and the result has the document's size.
    const next = join(work, 'nextjs');
    cpSync(join(repo, 'examples/nextjs-server-render'), next, { recursive: true });
    const nextPkg = JSON.parse(readFileSync(join(next, 'package.json'), 'utf8'));
    delete nextPkg.dependencies.webgpu;
    for (const n of PACKAGES) nextPkg.dependencies[`@rullino/${n}`] = `file:../tarballs/rullino-${n}-${version}.tgz`;
    nextPkg.dependencies.sharp = '0.35.5';
    writeFileSync(join(next, 'package.json'), JSON.stringify(nextPkg));
    run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], next);
    const nextBin = join(next, 'node_modules/next/dist/bin/next');
    run('node', [nextBin, 'build'], next);
    const port = await new Promise((resolve) => {
      const probe = createServer().listen(0, () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
      });
    });
    const nextServer = spawn('node', [nextBin, 'start', '-p', String(port)], { cwd: next, stdio: ['ignore', 'ignore', 'inherit'] });
    try {
      const url = `http://localhost:${port}/`;
      for (let i = 0; ; i++) {
        try { await fetch(url); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 200)); }
      }
      await page.goto(url);
      await page.waitForFunction(() => window.example?.previews > 0, null, { timeout: 60000 });
      const shown = await page.evaluate(async () => {
        const red = () => document.querySelector('canvas').getContext('2d').getImageData(320, 240, 1, 1).data[0];
        const wait = async (ok) => { for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 100)); };
        const before = red();
        const ev = document.querySelector('[name=ev]');
        // React tracks the value through the native setter: assigning .value alone would not fire onChange.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(ev, '1.5');
        ev.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(() => red() > before + 20);
        const after = red();
        document.querySelector('button').click();
        await wait(() => document.querySelector('#result')?.naturalWidth || document.querySelector('#error'));
        const result = document.querySelector('#result');
        // The server applied the same edit: scaled to the preview's size, its picture is about as bright as the preview.
        const mean = (ctx) => { const d = ctx.getImageData(0, 0, 640, 480).data; let t = 0; for (let i = 0; i < d.length; i += 4) t += d[i]; return t / (d.length / 4); };
        let served = -1;
        if (result?.naturalWidth) {
          const c = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
          c.getContext('2d').drawImage(result, 0, 0, 640, 480);
          served = Math.round(mean(c.getContext('2d')));
        }
        const previewMean = Math.round(mean(document.querySelector('canvas').getContext('2d')));
        return { before, after, served, previewMean, width: result?.naturalWidth, height: result?.naturalHeight, server: document.querySelector('#server-status')?.textContent, error: document.querySelector('#error')?.textContent };
      });
      check(shown.after > shown.before + 20, `nextjs example: the preview did not change: ${JSON.stringify(shown)}`);
      check(Math.abs(shown.served - shown.previewMean) < 8 && shown.width === 1600 && shown.height === 1200 && /Server: (gpu|cpu)/.test(shown.server ?? ''), `nextjs example: server render: ${JSON.stringify(shown)}`);
      console.log(`pack-smoke: nextjs example ${JSON.stringify(shown)}`);
    } finally {
      nextServer.kill();
    }

    // 8. examples/filerobot-looks: Filerobot loads a rullino look by name from its design state and switches
    // looks while it runs (konvaFilter registered in Konva.Filters), built against the tarballs.
    const filerobot = join(work, 'filerobot');
    mkdirSync(filerobot);
    for (const f of ['index.html', 'main.js', 'photo.jpg']) copyFileSync(join(repo, 'examples/filerobot-looks', f), join(filerobot, f));
    const frPkg = JSON.parse(readFileSync(join(repo, 'examples/filerobot-looks/package.json'), 'utf8'));
    for (const n of ['core', 'filters', 'presets', 'web', 'konva', 'codecs']) frPkg.dependencies[`@rullino/${n}`] = `file:../tarballs/rullino-${n}-${version}.tgz`;
    delete frPkg.devDependencies;
    writeFileSync(join(filerobot, 'package.json'), JSON.stringify(frPkg));
    run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], filerobot);
    await build({ root: filerobot, configFile: false, logLevel: 'error', build: { outDir: 'out', target: 'esnext' } });
    const frServer = await preview({ root: filerobot, configFile: false, build: { outDir: 'out' }, preview: { port: 0 } });
    try {
      await page.goto(frServer.resolvedUrls.local[0]);
      await page.waitForFunction(() => window.example?.update, null, { timeout: 60000 });
      const result = await page.evaluate(async () => {
        // The share of opaque pixels of Filerobot's picture whose three channels agree (grey), sampled.
        const grey = () => {
          let best = 0;
          for (const c of document.querySelectorAll('canvas')) {
            if (!c.width || !c.height) continue; // Filerobot keeps empty canvases around
            const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            let opaque = 0, agree = 0;
            for (let i = 0; i < d.length; i += 4 * 97) if (d[i + 3] > 200) { opaque++; if (Math.abs(d[i] - d[i + 1]) < 4 && Math.abs(d[i + 1] - d[i + 2]) < 4) agree++; }
            if (opaque > 200) best = Math.max(best, agree / opaque);
          }
          return best;
        };
        const wait = async (ok) => { for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 100)); };
        const buttons = Object.fromEntries([...document.querySelectorAll('#looks button')].map((b) => [b.textContent, b]));
        await wait(() => grey() > 0.9); // the design state names RullinoNoir: black and white from the start
        const loaded = grey();
        buttons['Teal & orange'].click();
        await wait(() => grey() < 0.5);
        const teal = grey();
        buttons.Noir.click(); // and back: switching works in both directions while the editor runs
        await wait(() => grey() > 0.9);
        const noirAgain = grey();
        buttons['No look'].click();
        await wait(() => grey() < 0.5);
        const none = grey();
        return { loaded, teal, noirAgain, none, looks: Object.keys(buttons) };
      });
      check(result.loaded > 0.9 && result.teal < 0.5 && result.noirAgain > 0.9 && result.none < 0.5 && result.looks.length === 4, `filerobot-looks example: ${JSON.stringify(result)}`);
      console.log(`pack-smoke: filerobot-looks example ${JSON.stringify(result)}`);
    } finally {
      await frServer.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('pack-smoke: ok');
