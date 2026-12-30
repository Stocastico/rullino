# @rullino/web

[![npm](https://img.shields.io/npm/v/@rullino/web.svg)](https://www.npmjs.com/package/@rullino/web) [![npm downloads](https://img.shields.io/npm/dm/@rullino/web.svg)](https://www.npmjs.com/package/@rullino/web) [![types: TypeScript](https://img.shields.io/badge/types-TypeScript-3178c6.svg)](https://www.typescriptlang.org/) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/Stocastico/rullino/blob/main/LICENSE)

Render [rullino](https://github.com/Stocastico/rullino) edit documents in the browser with one call: on **WebGPU** when the browser has it, otherwise on the CPU in a **Web Worker**, so the page never freezes. Both give the same result within the [published per-filter tolerance](https://github.com/Stocastico/rullino/blob/main/docs/parity.md), and the same as [`@rullino/node`](https://www.npmjs.com/package/@rullino/node) on the server.

> 0.x: the API may change between minor versions (see the [changelog](https://github.com/Stocastico/rullino/blob/main/CHANGELOG.md)).

Docs: [Getting started](https://github.com/Stocastico/rullino/blob/main/docs/getting-started.md) · [Concepts](https://github.com/Stocastico/rullino/blob/main/docs/concepts.md) · [the edit document](https://github.com/Stocastico/rullino/blob/main/docs/edit-document.md) · [Troubleshooting](https://github.com/Stocastico/rullino/blob/main/docs/troubleshooting.md)

## Install

```sh
npm install @rullino/web
```

## Render an edit

```ts
import { createRenderer } from '@rullino/web';

const renderer = await createRenderer(); // 'auto': WebGPU if available, else the CPU (see renderer.reason)
console.log(renderer.backend, renderer.reason ?? '');

export async function exportPhoto(file: File, edit: unknown): Promise<Blob> {
  return renderer.render(file, edit); // PNG (8 / 16 bit), JPEG or WebP, as the document's output says
}
```

**Metadata.** Rendering a file carries its metadata onto the export (EXIF, XMP, IPTC, ICC) as the document's `output.metadata` says: everything by default, GPS included; `"strip"` for none of it but the colour profile; `{ "strip": ["gps", "personal"] }` for all but those. What is kept is made true of the export (orientation 1, the export's size, no thumbnail of the unedited original), and the document itself is embedded as XMP (`rullino:edit`) unless `output.embedEdit` is `false`. The code for it (`@rullino/codecs`) is loaded only when `render` runs.

`render` takes an image file the browser can decode or an `ImageData`; documents come from `serializeChain` in `@rullino/core`, the playground's share links or `lookEdit` in `@rullino/presets`. Every filter of `@rullino/filters` and every look (`look:<id>` LUTs) is available by default.

- `createRenderer({ backend: 'gpu' })` fails with `WebGpuUnavailableError` instead of falling back; `'cpu'` never touches WebGPU.
- `renderer.apply(image, doc, { scale })` works on linear images (see `applyEdit` in `@rullino/core`). On the CPU, render previews at reduced size and pass `scale` (e.g. 0.25 for a quarter-size copy), so pixel-sized params such as blur radii look the same as at full size: a 1 MP preview takes a few hundred milliseconds, a 12 MP export a few seconds.
- With custom `filters` the CPU backend runs on the main thread (functions cannot be sent to a worker); `worker: false` does the same for built-in filters.

### An editor: keep the image open

`pixels` starts from nothing at every call. When the same image is rendered again and again, as while a slider moves, open it: it is uploaded (or sent to the worker) once, and each render starts from the first step that changed.

```ts
import { createRenderer } from '@rullino/web';

const renderer = await createRenderer();

export function preview(image: ImageData, scale: number, show: (pixels: ImageData) => void) {
  const open = renderer.open(image, { scale }); // scale: the preview's size relative to the original
  return {
    update: async (edit: unknown) => show(await open.pixels(edit)), // the same pixels as renderer.pixels(image, edit, { scale })
    close: () => open.close(), // it holds memory until then
  };
}
```

Renders of one open image run one at a time, in the order asked: while one runs, keep only the latest edit. Do not change the image's pixels while it is open. On the GPU the result of every step (or run of colour steps) stays in memory; on the CPU one intermediate image does.

### Threads

On the CPU, large images can be cut into horizontal bands that a pool of workers renders at once, with the same result as one thread **bit for bit**:

```ts
import { createRenderer } from '@rullino/web';

// Up to 4 band workers (or 'auto': the cores, at most 8). The default is 4 on a machine with at least 4 cores, else 1; `threads: 1` turns the pool off.
export const renderer = await createRenderer({ backend: 'cpu', threads: 4 });
```

- Only images of about 2 MP and more start the pool (the workers need ~0.1–0.3 s to start); once it exists, images from 0.5 MP use it. Smaller ones run in the render worker alone. `equalize`, `clahe` and `otsu`, which need a histogram of the whole image, run in two phases: the bands count their rows, the counts are added, then the bands map their pixels.
- Bands travel by copy (structured clone, through buffers that are reused), which needs nothing from your page (no COOP / COEP). A shared-memory variant was built and measured: no faster, so it is not offered.
- Needs nested workers (Chrome, Firefox, Safari 15.5+). Where the browser has none, rendering stays on one thread. A pool that cannot start (a bundler that does not ship `band-worker.js`) fails the render with a message naming the file.
- Real speed-ups depend on the machine: see the numbers in [docs/design/tiled-cpu.md](https://github.com/Stocastico/rullino/blob/main/docs/design/tiled-cpu.md) and measure yours with `pnpm bench:threads:web` in the repository.

### Bundlers

The workers are loaded with `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` (and `./band-worker.js` for the band workers), which Vite, webpack 5, Rollup and esbuild-based tools understand. In Vite's dev server, exclude the package from dependency pre-bundling so the worker file is found:

```js
// vite.config.js
export default { optimizeDeps: { exclude: ['@rullino/web'] } };
```

## License

MIT.
