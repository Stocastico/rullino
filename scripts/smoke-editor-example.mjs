// examples/editor-with-models with the real models, driven through the page's own UI: `pnpm test:e2e:ml`.
// Built against packages/*/dist (after `pnpm build`), not the tarballs: `pnpm test:pack` checks those, without
// models. The models come from .cache/models (scripts/fetch-models.mjs): no network.
//  1. The Object tool selects a road sign in three clicks (SlimSAM) and "Fill the area" removes it (MI-GAN): sky where the sign was, the road untouched.
//  2. The edit is saved, the page loaded again, the edit opened: the same pixels, without a model.
//  3. "Estimate the depth" (Depth Anything) and a focus on the sign: the rocks far away lose detail, the sign keeps it.
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { launchOptions } from './browser-launch.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const models = join(repo, '.cache/models');
// The playground's ONNX Runtime: the repo root has none.
const ort = createRequire(join(repo, 'apps/playground/package.json')).resolve('onnxruntime-web');
const ortRoot = ort.slice(0, ort.lastIndexOf(`${sep}dist${sep}`));
const ortEntry = JSON.parse(readFileSync(join(ortRoot, 'package.json'), 'utf8')).exports['./wasm'];
const failures = [];
const check = (ok, msg) => ok || failures.push(msg);

const root = mkdtempSync(join(repo, '.cache/editor-example-'));
let server, browser;
try {
  cpSync(join(repo, 'examples/editor-with-models'), root, { recursive: true });
  const config = {
    root,
    configFile: false,
    logLevel: 'error',
    resolve: {
      alias: [
        { find: /^@rullino\/([a-z]+)$/, replacement: `${repo}packages/$1/dist/index.js` },
        { find: /^@rullino\/([a-z]+)\/internal$/, replacement: `${repo}packages/$1/dist/internal.js` },
        { find: /^onnxruntime-web\/wasm$/, replacement: join(ortRoot, ortEntry.import.default ?? ortEntry.import) },
      ],
    },
    build: { outDir: 'out', target: 'esnext' },
  };
  await build(config);
  server = await preview({ ...config, preview: { port: 0 } });
  browser = await chromium.launch(launchOptions());
  const context = await browser.newContext({ viewport: { width: 1300, height: 1000 } });
  let served = 0;
  await context.route('https://huggingface.co/**', (route) => {
    served++;
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    return route.fulfill({ status: 200, body: readFileSync(join(models, name)), headers: { 'content-type': 'application/octet-stream' } });
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => failures.push(`page error: ${e.message}`));
  const ready = async () => {
    await page.waitForFunction(() => document.querySelector('rullino-editor')?.shadowRoot?.querySelector('canvas').width > 300);
    await page.evaluate(() => document.querySelector('rullino-editor').whenRendered());
  };
  const load = async () => {
    await page.goto(server.resolvedUrls.local[0]);
    await ready();
  };
  /** 24 x 24 pixels of the preview around (u, v). */
  const patch = (u, v) =>
    page.evaluate(([u, v]) => {
      const c = document.querySelector('rullino-editor').shadowRoot.querySelector('canvas');
      return [...c.getContext('2d').getImageData(Math.floor(u * c.width) - 12, Math.floor(v * c.height) - 12, 24, 24).data];
    }, [u, v]);
  const difference = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  const detail = (p) => p.reduce((s, v, i) => ((i / 4) % 24 | 0) < 23 && i % 4 < 3 ? s + Math.abs(v - p[i + 4]) : s, 0) / p.length;
  const clickPicture = async (u, v) => {
    const box = await page.locator('rullino-editor canvas[part=preview]').boundingBox();
    await page.mouse.click(box.x + u * box.width, box.y + v * box.height);
  };
  const steps = () => page.evaluate(() => document.querySelector('rullino-editor').document.nodes[0].steps.map((s) => ({ filter: s.filter, params: s.params, selected: s.mask?.data ? [...atob(s.mask.data)].filter((c) => c.charCodeAt(0) > 127).length / (s.mask.width * s.mask.height) : 0 })));
  const said = () => page.evaluate(() => document.querySelector('rullino-editor').shadowRoot.querySelector('[part=status]').textContent);
  const SIGN = [0.8, 0.225];
  const PLATE = [0.8, 0.58];
  const ARROW = [0.85, 0.2]; // on the sign, with edges
  const POLE = [0.853, 0.8];
  const ROAD = [0.2, 0.8];
  const ROCKS = [0.1, 0.57];

  // 1. Select and remove.
  await load();
  const [sign, road] = [await patch(...SIGN), await patch(...ROAD)];
  check(served === 0, 'models must not be downloaded before they are needed');
  await page.selectOption('rullino-editor #add', 'patch');
  await page.click('rullino-editor #m1-tool-object');
  await ready();
  let t = Date.now();
  for (const at of [SIGN, PLATE, POLE]) await clickPicture(...at);
  await ready();
  const [selection] = await steps();
  check(selection.selected > 0.05 && selection.selected < 0.2, `the Object tool should select the sign, about a tenth of the picture: ${JSON.stringify(selection)}, ${await said()}`);
  console.log(`editor example: object selected in ${Date.now() - t} ms, ${(selection.selected * 100).toFixed(0)}% of the picture`);
  t = Date.now();
  await page.click('rullino-editor #s1-fill-area');
  await ready();
  const removed = await patch(...SIGN);
  const mean = (p, c) => p.filter((_, i) => i % 4 === c).reduce((a, b) => a + b, 0) / (p.length / 4);
  const change = { blueBefore: mean(sign, 2) - mean(sign, 0), blueAfter: mean(removed, 2) - mean(removed, 0), road: difference(await patch(...ROAD), road), ms: Date.now() - t };
  check(/^fill:/.test((await steps())[0].params.patch?.ref), `no fill in the document: ${await said()}`);
  check(change.blueBefore < 0 && change.blueAfter > 80 && change.road < 1, `there should be sky instead of the yellow sign, and the road untouched: ${JSON.stringify(change)}`);
  console.log(`editor example: removal ${JSON.stringify(change)}`);
  if (process.env.RULLINO_SHOTS) await page.screenshot({ path: join(process.env.RULLINO_SHOTS, 'editor-example-removed.png') });

  // 2. Save, load the page again, open.
  await page.click('#save');
  await page.waitForFunction(() => /^Saved, with 1 /.test(document.querySelector('#status').value));
  await load();
  check(difference(await patch(...SIGN), sign) < 1, 'a new page starts from the photo');
  const before = served;
  await page.click('#open');
  await page.waitForFunction(() => /^(Opened|Could not)/.test(document.querySelector('#status').value));
  await ready();
  check((await page.evaluate(() => document.querySelector('#status').value)) === 'Opened', 'the saved edit should open');
  check(difference(await patch(...SIGN), removed) < 0.01, 'the saved edit should give the same pixels');
  check(served === before, 'opening an edit needs no model');

  // 3. Depth, on the photo alone.
  await load();
  await page.selectOption('rullino-editor #add', 'lensBlur');
  t = Date.now();
  await page.click('rullino-editor #s1-estimate-depth');
  await ready();
  check(/^depth:/.test((await steps())[0].params.depth?.ref), `no depth map in the document: ${await said()}`);
  const ms = Date.now() - t;
  await page.click('rullino-editor #s1-pick-focus');
  await ready();
  await clickPicture(...SIGN);
  await ready();
  const blurred = { focus: (await steps())[0].params.focus, sign: detail(await patch(...ARROW)), rocks: detail(await patch(...ROCKS)), ms };
  await page.click('rullino-editor #compare');
  await ready();
  blurred.sign /= detail(await patch(...ARROW));
  blurred.rocks /= detail(await patch(...ROCKS));
  check(blurred.focus !== undefined && blurred.sign > 0.8 && blurred.rocks < 0.7, `the sign should stay sharp and the far rocks blur: ${JSON.stringify(blurred)}`);
  console.log(`editor example: lens blur ${JSON.stringify(blurred)}`);
} finally {
  await browser?.close();
  await server?.close();
  rmSync(root, { recursive: true, force: true });
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('editor example: ok');
