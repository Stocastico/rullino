# @rullino/node

[![npm](https://img.shields.io/npm/v/@rullino/node.svg)](https://www.npmjs.com/package/@rullino/node) [![npm downloads](https://img.shields.io/npm/dm/@rullino/node.svg)](https://www.npmjs.com/package/@rullino/node) [![types: TypeScript](https://img.shields.io/badge/types-TypeScript-3178c6.svg)](https://www.typescriptlang.org/) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/Stocastico/rullino/blob/main/LICENSE)

Render [rullino](https://github.com/Stocastico/rullino) edit documents in Node: the **same WebGPU shaders** as the browser preview, through [Dawn](https://dawn.googlesource.com/dawn) (the `webgpu` package), with the CPU reference as fallback. Preview an edit live in the browser, render the final file on the server; GPU and CPU agree within the [published per-filter tolerance](https://github.com/Stocastico/rullino/blob/main/docs/parity.md).

> 0.x: the API may change between minor versions (see the [changelog](https://github.com/Stocastico/rullino/blob/main/CHANGELOG.md)).

Docs: [Getting started](https://github.com/Stocastico/rullino/blob/main/docs/getting-started.md) · [Concepts](https://github.com/Stocastico/rullino/blob/main/docs/concepts.md) · [the edit document](https://github.com/Stocastico/rullino/blob/main/docs/edit-document.md) · [Troubleshooting](https://github.com/Stocastico/rullino/blob/main/docs/troubleshooting.md)

## Install

```sh
npm install @rullino/node
npm install webgpu          # optional: GPU rendering through Dawn (~130 MB, prebuilt for Linux, macOS, Windows)
npm install sharp           # optional: read image files, write JPEG and WebP
```

Without `webgpu` (or without a GPU adapter) the renderer runs the CPU reference: same results within tolerance, much slower (seconds per 12 MP image). On Linux servers without a GPU, Dawn needs a Vulkan driver: Mesa's software one works well (`apt install mesa-vulkan-drivers`; ~0.3–1.5 s for common 12 MP chains on 4 cores).

## Render an edit

```ts
import { readFile, writeFile } from 'node:fs/promises';
import { createRenderer } from '@rullino/node';

const renderer = await createRenderer(); // 'auto': Dawn if available, else the CPU (see renderer.reason)

export async function renderFile(input: string, editJson: string, output: string): Promise<void> {
  const { bytes } = await renderer.render(await readFile(input), JSON.parse(editJson));
  await writeFile(output, bytes); // PNG (8 / 16 bit), JPEG or WebP, as the document's output says
}
```

`render` takes an image file (PNG, JPEG and TIFF are decoded by `@rullino/codecs`, with the EXIF orientation applied and an embedded colour profile converted; other formats by sharp) or 8-bit straight-alpha sRGB pixels `{ data, width, height }`, which needs no sharp. Documents come from `serializeChain` in `@rullino/core`, the playground's share links or `lookEdit` in `@rullino/presets`; every filter of `@rullino/filters` and every look (`look:<id>` LUTs) is available by default. PNG is written by rullino's own encoder (16 bit keeps the float pipeline's precision); JPEG and WebP by sharp, after flattening transparency onto `output.background` (white by default for JPEG) in linear light.

**Metadata.** Rendering a file carries its metadata onto the export (EXIF, XMP, IPTC, ICC), as the document's `output.metadata` says: everything by default, GPS included; `"strip"` for none of it but the colour profile; `{ "strip": ["gps", "personal"] }` for all but those. What is kept is made true of the export: orientation 1 (the pixels are already upright), the export's size, no thumbnail of the unedited original. The document itself is embedded as XMP (`rullino:edit`) unless `output.embedEdit` is `false`, so the file carries its own recipe (`rullino info photo.jpg` prints it). Pixels in (`{ data, width, height }`) have no metadata to carry; the document is still embedded.

- `createRenderer({ backend: 'gpu' })` fails with `WebGpuUnavailableError` instead of falling back; `'cpu'` never loads Dawn.
- `renderer.apply(image, doc)` returns the linear image instead of a file (see `applyEdit` in `@rullino/core`).
- `createRenderer({ threads: 4 })` (or `'auto'`: the cores, at most 8) spreads CPU renders over worker threads. The image is cut into bands that are rendered in parallel with the very same result, bit for bit; equalize, clahe and otsu, which need a histogram of the whole image, run in two phases (the bands count their rows, the counts are added, then the bands map their pixels), and small images stay on the calling thread (the threads start from about 2 MP, 80-240 ms; later renders use them from 0.5 MP). On 4 cores, 12 MP: blur + unsharp 5.8 s to 1.5 s, exposure + curves 2.2 s to 0.8 s, Kuwahara 14.4 s to 4.1 s (`pnpm bench:threads` in the repository measures your machine). Memory: two 12 MP images' worth of shared buffers are kept between renders; `destroy()` stops the threads and frees them. Ignored on the GPU backend and with custom `filters`.

### An HTTP endpoint

One file, no framework (the same handler body works in Express, Fastify or a serverless function):

```ts
import { createServer } from 'node:http';
import { createRenderer } from '@rullino/node';

const renderer = await createRenderer();

// POST /render?edit=<edit JSON, URL-encoded> with the image file as the body; answers with the rendered file.
createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const edit = JSON.parse(new URL(req.url ?? '/', 'http://localhost').searchParams.get('edit') ?? '');
    const { bytes, format } = await renderer.render(Buffer.concat(chunks), edit);
    res.writeHead(200, { 'content-type': `image/${format}` }).end(bytes);
  } catch (e) {
    res.writeHead(400).end((e as Error).message); // invalid documents say what is wrong
  }
}).listen(3000);
```

### From the command line

Installing `@rullino/node` also installs a `rullino` command: no script needed to render an edit onto photos.

```sh
npm install @rullino/node sharp            # sharp reads the photos; add webgpu for the GPU
npx rullino render --edit edit.json photos/ -o out/              # a document from the playground's Code button
npx rullino render --look golden photo.jpg -o out/ --format jpeg --quality 0.9 --long-side 2048
npx rullino render --look golden photos/ -o web/ --strip-metadata=gps,personal   # no location, no names
npx rullino watch in/ -o out/ --edit edit.json                    # render the folder, then every photo that appears or changes (Ctrl+C stops)
npx rullino diff a.png b.png --tolerance 0.004                  # compare two images: "agree" (exit 0) or where they differ (exit 1)
npx rullino render --edit template.json --set strength=1 photos/   # a template's variables (#190); --rows data.csv renders one output per row
npx rullino validate edit.json other.json                         # check documents without rendering: "edit.json: ok", or what is wrong
npx rullino import preset.xmp curves.acv -o looks/                # Lightroom presets and Photoshop curves as edit documents, with what was approximated or dropped
npx rullino lut grade.3dl -o cubes/                               # a .3dl (or .cube) LUT as a .cube file
npx rullino looks                                                 # the built-in looks
npx rullino info out/photo.jpg                                    # camera, date, GPS, profiles, and the edit it was rendered with
```

`--format`, `--quality`, `--long-side` and `--strip-metadata` (alone: all of it but the colour profile; `=gps`, `=personal` or both: only those) override the document's `output`; `--backend auto|gpu|cpu` and `--threads <n|auto>` choose where it runs. Folders are read without descending into sub-folders. It never overwrites an input, and a bad document is reported once, before any photo is read. Exit code 0 when every photo rendered, 1 when one failed, 2 for a usage error. `validate` reads no photo: it parses each document the way `render` does (the built-in filters and looks), prints `<file>: ok` or the problem, checks every file even after a bad one, and exits 1 if any was invalid. A number outside a parameter's range is not a problem: the parser clamps it, as `render` does. A **sidecar**, `photo.jpg.rullino.json` next to a photo, is that photo's own edit document: it wins over `--edit` / `--look`, and with neither of them photos without a sidecar are skipped (a bad sidecar fails only its photo). `watch <folder>` renders what is in the folder, then each photo that appears or changes, or whose sidecar does, into `-o` (which must be another folder); it stops on Ctrl+C with exit code 0. `diff <a> <b>` compares two images channel by channel, alpha included, in 8 bits: a channel agrees when `|a - b| <= abs + rel * |b|` on a 0–1 scale (`--tolerance abs[,rel]`, default `0,0`; one 8-bit level is 0.0039); it prints how many pixels are beyond that and the largest difference with its place, and exits 1 if any (also for two sizes). **Templates**: a document with `variables` takes `--set name=value` (repeatable; numbers, `true` / `false`, an option, or `r,g,b`), and `--rows data.csv` renders every photo once per row: the first line names the columns, each is a variable, the document's input (to name the photo) or the file-name column (`output`, or `--name-column <col>`); without a name the file is `<photo>-<row number>`, a row overrides `--set`, and the whole file is checked before anything is read. `validate` takes `--set` too and notes variables nothing uses; `watch` has no `--rows`. `import` and `lut` write into `-o` (default `./rullino-out`), never over an existing file, and go on after a bad file (exit code 1 at the end); see [Lightroom presets, curves and LUTs](https://github.com/Stocastico/rullino/blob/main/docs/guides/lightroom-presets-and-luts.md).

### A folder of photos

[`examples/node-batch`](https://github.com/Stocastico/rullino/tree/main/examples/node-batch) renders one edit document onto every photo in a folder (`node batch.mjs edit.json photos out`).

## License

MIT.
