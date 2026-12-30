# rullino

[![CI](https://github.com/Stocastico/rullino/actions/workflows/ci.yml/badge.svg)](https://github.com/Stocastico/rullino/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/@rullino/web.svg?label=npm)](https://www.npmjs.com/org/rullino) [![npm downloads](https://img.shields.io/npm/dm/@rullino/web.svg)](https://www.npmjs.com/package/@rullino/web) [![types: TypeScript](https://img.shields.io/badge/types-TypeScript-3178c6.svg)](https://www.typescriptlang.org/) [![runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen.svg)](./size-budget.json) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE) [![Playground](https://img.shields.io/badge/playground-live-brightgreen.svg)](https://stefanomasneri.com/rullino/) [![GPU ↔ CPU parity: per-filter tolerances](https://img.shields.io/badge/GPU%20%E2%86%94%20CPU-parity%20table-blue.svg)](./docs/parity.md)

**WebGPU image filters, photo editing and colour grading for the browser and Node.** TypeScript, zero dependencies, with a CPU fallback where there is no GPU.

Describe a photo edit once, as JSON. **Preview it live on the GPU** in the browser, **render the final file on a server**, or **replay it on the CPU** wherever there is no GPU, with output that agrees within a [published per-filter tolerance](./docs/parity.md). TypeScript, WebGPU, MIT, no runtime dependencies.

53 filters cover classic image processing (blurs, Canny edges, thresholds, morphology, median, bilateral, CLAHE) and photo-app adjustments and looks (exposure, curves, white balance, colour grading, LUTs, vignette, grain), plus masks, crop / perspective geometry, export to PNG / JPEG / WebP and a few optional on-device AI tools. The **[playground](https://stefanomasneri.com/rullino/)** shows them on your own photo (it never leaves your machine), the **[tools](https://stefanomasneri.com/rullino/tools/)** do one job each with them (web-ready export, apply a look to a folder, LUT maker, Lightroom preset to look and LUT, compare two renders; they work offline once loaded); the **[API reference](https://stefanomasneri.com/rullino/docs/)** is generated from the sources.

[![The rullino playground: a photo with a look applied, before / after split, histogram and look gallery](./docs/playground.jpg)](https://stefanomasneri.com/rullino/)

## Quick start

An edit is a JSON document. Write it once, render it wherever you need the picture:

```json
{
  "version": 2,
  "steps": [
    { "filter": "exposure", "params": { "ev": 0.3 } },
    { "filter": "contrast", "params": { "amount": 0.15 } },
    { "filter": "vignette", "params": {} }
  ],
  "output": { "format": "jpeg", "quality": 0.9, "longSide": 2048 }
}
```

**In the browser** (`npm install @rullino/web`): WebGPU when the browser has it, otherwise the same edit on the CPU in a Web Worker.

```ts
import { createRenderer } from '@rullino/web';

const edit = {
  version: 2,
  steps: [
    { filter: 'exposure', params: { ev: 0.3 } },
    { filter: 'contrast', params: { amount: 0.15 } },
    { filter: 'vignette', params: {} },
  ],
  output: { format: 'jpeg', quality: 0.9, longSide: 2048 },
};

const renderer = await createRenderer(); // create it once; renderer.backend is 'gpu' or 'cpu'
export const develop = (photo: File): Promise<Blob> => renderer.render(photo, edit);
```

**On a server** (`npm install @rullino/node sharp`, plus `webgpu` for the GPU): the same document, the same shaders through Dawn, or the CPU.

```ts
import { readFile, writeFile } from 'node:fs/promises';
import { createRenderer } from '@rullino/node';

const renderer = await createRenderer();
export async function develop(input: string, edit: unknown, output: string): Promise<void> {
  await writeFile(output, (await renderer.render(await readFile(input), edit)).bytes);
}
```

**In code** (`npm install @rullino/core @rullino/filters`): the same filters as steps of a chain, on the GPU or the CPU.

```ts
import { applyEdit, createImage, serializeChain } from '@rullino/core';
import { contrast, exposure, filters } from '@rullino/filters';

const edit = serializeChain(
  [{ filter: exposure, params: { ev: 0.3 } }, { filter: contrast, params: { amount: 0.15 } }],
  { output: { format: 'png', longSide: 2048 } },
); // the edit above, from filter objects (written as version 3: one input, one chain); defaults are left out

const image = createImage(2, 1, Float32Array.from([0.1, 0.2, 0.3, 1, 0.4, 0.2, 0.1, 0.5])); // linear, premultiplied RGBA
const result = await applyEdit(image, edit, { filters }); // on the CPU; pass { gpu: ctx } to render with WebGPU
```

GPU and CPU agree within a tolerance each filter declares: see the [parity table](./docs/parity.md). The [Getting started guide](./docs/getting-started.md) has the details for each path, the `Pipeline` API for custom GPU work is in the [core README](./packages/core/README.md), and [`@rullino/konva`](./packages/konva/README.md) edits a `Konva.Image` in place.

## Browser support

The GPU path needs **WebGPU**. Without it, `@rullino/web` renders the same edit on the CPU in a Web Worker: slower (seconds, not milliseconds, for a 12 MP photo; see the [benchmarks](./docs/benchmarks.md#cpu-the-backend-without-a-gpu)), but the page works and the result stays within the [parity tolerance](./docs/parity.md). `renderer.backend` tells you which one you got (`'gpu'` or `'cpu'`).

| Environment | What you get |
|---|---|
| Chrome and Edge 113+ (desktop), Chrome on Android 121+ | GPU |
| Safari (recent versions with WebGPU, macOS and iOS) | GPU where the browser ships WebGPU, else CPU |
| Firefox | GPU where the browser ships WebGPU (not on every platform yet), else CPU |
| Any other browser with module Web Workers | CPU |
| Node.js ≥ 22.12 (`@rullino/node`) | GPU through Dawn (`webgpu` package; Linux needs a Vulkan driver, `mesa-vulkan-drivers` without a GPU), else CPU on worker threads |

WebGPU availability changes with each browser release: check [caniuse.com/webgpu](https://caniuse.com/webgpu) for the current state. WebGPU also needs a secure context (HTTPS or `localhost`). The CPU path is tested in CI in Chromium with WebGPU switched off, and in Firefox and WebKit; the GPU path in Chromium (SwiftShader) and on Dawn, plus real-hardware runs by the maintainer ([hardware check page](https://stefanomasneri.com/rullino/check/): run it in your browser and tell us the result). If something fails, see [Troubleshooting](./docs/troubleshooting.md).

## Packages

| Package | What it is | You need it when |
|---|---|---|
| [`@rullino/web`](./packages/web/README.md) | Browser renderer: WebGPU, else the CPU in Web Workers (with band threads) | you render edits in a web page |
| [`@rullino/node`](./packages/node/README.md) | Node renderer and the `rullino` command: the same shaders on Dawn, else the CPU (worker threads); PNG, JPEG and TIFF read with `@rullino/codecs`, other formats and JPEG / WebP output through `sharp` | you render on a server, in a script or from a shell |
| [`@rullino/konva`](./packages/konva/README.md) | `attachEdit(node)`: a `Konva.Image` edited with documents, previews at screen size, full-resolution export | you build on Konva |
| [`@rullino/codecs`](./packages/codecs/README.md) | PNG, JPEG and TIFF decoders and encoders in TypeScript: the same pixels from the same file in every browser and in Node, 16-bit and float included; other formats through decoders you pass in | you want identical input everywhere, 16-bit or float files, or no native image library |
| [`@rullino/core`](./packages/core/README.md) | The engine: edit documents, `Pipeline`, masks, geometry, LUTs, colour maths, export, `defineFilter` | you want the low-level API or to write filters |
| [`@rullino/filters`](./packages/filters/README.md) | 53 filters, each a WGSL shader plus a TypeScript reference | you pick filters yourself (the renderers include them) |
| [`@rullino/presets`](./packages/presets/README.md) | Ten looks (LUT + vignette + grain) as steps, edit documents and `.cube` baking | you want ready-made looks |
| [`@rullino/ml`](./packages/ml/README.md) | Optional on-device ML: select an object, remove an object, depth for lens blur (ONNX Runtime passed in) | you want those tools |

All packages share one version number, are ESM only and have **no runtime dependencies**.

> **Status: 0.x.** The API may still change between minor versions (changes are in the [changelog](./CHANGELOG.md)); `@rullino/core/internal` and `@rullino/ml/internal` are plumbing without a stability promise. What is in `main` and not yet on npm (see *Unreleased* in the changelog): PNG, JPEG and TIFF read with `@rullino/codecs` (16-bit kept), EXIF / XMP / IPTC / ICC carried onto exports, ICC colour management with Display P3, Adobe RGB and Rec. 2020 output, HDR input (float TIFF, OpenEXR, Radiance) with tone mapping and Ultra HDR gain maps. Not done yet: RAW input, own decoders for HEIC, AVIF and JPEG XL (the browser's or sharp's is used, or one you pass to `@rullino/codecs`), LUT-based (CMYK, print) ICC profiles, showing HDR in the playground, analysis filters such as Hough; see the [road to 1.0](./docs/design/road-to-1.0.md).

## Roadmap

Toward 1.0, two products on one engine: **the library**, the open photo-development engine (one edit document previewed in the browser and rendered the same in Node and from the CLI, with codecs, colour management, HDR, RAW, masks, Lightroom-preset and LUT interop and an embeddable editor), and **rullino tools**, web pages that each do one job on your machine (apply a look to a folder, make a LUT, convert a Lightroom preset, web-ready export) and show the same in code. Everything runs locally; no generative AI. Proposal: [Road to 1.0](./docs/design/road-to-1.0.md); tracking issue [#165](https://github.com/Stocastico/rullino/issues/165). Comments and RFC feedback welcome; [good first issues](https://github.com/Stocastico/rullino/labels/good%20first%20issue) are labelled.

## Why

Image processing in the browser is well served by general tools; what is missing is a **WebGPU-first, typed filter library with a specification you can test against**. The closest alternatives, by what they are built for:

| Library | Approach | Note |
|---|---|---|
| OpenCV.js | WASM, CPU; broad computer-vision toolkit | Much wider scope than filters; no GPU path in current releases |
| glfx.js | WebGL 1 filters | Last npm release 2016, last commit 2022 |
| CamanJS | Canvas pixel manipulation (CPU) | Marked no longer maintained in 2020; last npm release 2013 |
| pixi-filters | Filters for PixiJS (WebGL; WebGPU through Pixi v8) | Meant to be used inside a Pixi scene |
| three.js / Babylon.js post-processing | Scene-graph post-process nodes (WebGPU or WebGL) | Built for 3D rendering |
| Jimp, sharp, wasm-vips, magick-wasm | CPU image processing (JS, native or WASM) | Server-side or batch oriented; no GPU |
| Fabric.js, Konva | Canvas libraries with built-in filters | Object model first, filters second |
| small WebGPU filter repos | Demos and single-purpose tools (for example LUT-only) | Not published as general libraries, as far as we could find |

rullino is modern, typed, composable and GPU-first, with zero runtime dependencies: every filter is a WebGPU compute shader **and** a plain TypeScript reference, tested against each other; filters chain into fused shaders; masks, geometry, 3D LUTs and export are part of the same model. The trade-off is that the fast path needs WebGPU (no WebGL fallback): without it the CPU implementation renders the same document in a worker, seconds instead of milliseconds for a 12 MP photo (see the [benchmarks](./docs/benchmarks.md)). *Comparison last checked in October 2026; corrections welcome.*

## Design highlights

- **Two implementations per filter**: a WGSL compute shader (fast) and a plain TypeScript CPU version (reference). Tests check GPU ↔ CPU parity pixel by pixel, within a tolerance each filter declares and the [parity table](./docs/parity.md) publishes (not bit-identical: the GPU keeps intermediates in float16); the CPU path doubles as a fallback.
- **Correct color**: linear `rgba16float` internal pipeline, sRGB decode/encode at the edges, OKLab/OKLCH for perceptual adjustments, premultiplied alpha.
- **Schema-driven parameters**: each filter declares typed parameters with ranges and defaults; the playground UI, validation and URL serialization are generated from them.
- **Looks are data**: Instagram-style filters are presets built from a 3D LUT engine plus vignette and grain.
- **Pass graph**: consecutive pointwise filters are fused into one shader; changing a parameter only recomputes downstream nodes.

## Documentation

- **Start here**: [Getting started](./docs/getting-started.md) · [Concepts](./docs/concepts.md) · [The edit document](./docs/edit-document.md) · [Troubleshooting](./docs/troubleshooting.md).
- **Guides by job**: [preview and export in the browser](./docs/guides/preview-and-export.md) · [the same edit on the server](./docs/guides/same-edit-on-the-server.md) · [looks and LUTs in your editor](./docs/guides/looks-in-your-editor.md) · [remove an object on-device](./docs/guides/remove-an-object.md) · [migrating from glfx.js and tui.image-editor](./docs/guides/migrating-from-glfx-and-tui.md).
- **Reference**: [filters](./docs/filters.md) (parameters, ranges, defaults; generated from the schemas) · [parity table](./docs/parity.md) (how far GPU and CPU may differ, per filter) · [benchmarks](./docs/benchmarks.md) (real-hardware numbers, losses included) · [API](https://stefanomasneri.com/rullino/docs/) (generated from the sources) · the edit document's [JSON Schema](./packages/core/edit.schema.json).
- **Examples**: [Konva photo editor](https://github.com/Stocastico/rullino/tree/main/examples/konva-editor) ([StackBlitz](https://stackblitz.com/github/Stocastico/rullino/tree/main/examples/konva-editor?file=main.js)), [Next.js: preview in the browser, render on the server](https://github.com/Stocastico/rullino/tree/main/examples/nextjs-server-render), [Node batch](https://github.com/Stocastico/rullino/tree/main/examples/node-batch), [CPU fallback in a worker](https://github.com/Stocastico/rullino/tree/main/examples/worker-fallback), [`<rullino-editor>` with object removal and depth](https://github.com/Stocastico/rullino/tree/main/examples/editor-with-models). Their `ts` examples and the documentation's are type-checked against the sources.
- **Project**: [PLAN.md](./PLAN.md) (design and roadmap) · [Road to 1.0](./docs/design/road-to-1.0.md) · [CLAUDE.md](./CLAUDE.md) (conventions) · [decisions](./docs/dev/decisions.md) (the reasoning behind them) · [CHANGELOG.md](./CHANGELOG.md) · [CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md).

## Development

Requirements: Node.js ≥ 22.12, pnpm 10, a browser with WebGPU (recent Chrome/Edge, or Safari/Firefox with WebGPU enabled).

```sh
pnpm install
pnpm dev              # playground at http://localhost:5173
pnpm typecheck
pnpm test             # unit tests (Node)
pnpm test:browser     # GPU tests in headless Chromium, incl. GPU <-> CPU parity
pnpm build
pnpm test:e2e         # smoke test of the built playground
pnpm test:coverage    # unit + browser tests with coverage thresholds
pnpm test:ml          # the real ML models on ONNX Runtime WASM (downloads ~69 MB once)
```

Browser tests need Playwright's Chromium (`pnpm exec playwright install chromium`). WebGPU runs on SwiftShader when no GPU is present, so they also work in CI.

See [CLAUDE.md](./CLAUDE.md) for conventions and [docs/dev/decisions.md](./docs/dev/decisions.md) for the reasoning behind them.

## License

[MIT](./LICENSE). The ML models are downloaded at run time under their own licences, see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
