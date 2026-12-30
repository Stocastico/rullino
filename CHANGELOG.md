# Changelog

All notable changes to the `@rullino/*` packages (core, filters, presets, ml, codecs, node, web, konva, editor, mcp). They share one version number. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semver](https://semver.org/), with the usual 0.x caveat: minor versions may change the API. `@rullino/core/internal`, `@rullino/ml/internal` and `@rullino/node/internal` are plumbing without any stability promise.

## Releasing (maintainer checklist)

1. One-time, per package on npmjs.com: Settings → Trusted Publisher → GitHub Actions: user `Stocastico`, repository `rullino`, workflow `release.yml`, no environment. A **new package** must exist on npm before that page is there: publish a placeholder once from a maintainer's machine (`npm publish` of a `0.0.0` package.json with just name, version and description, `--access public`), configure the Trusted Publisher, then `npm deprecate @rullino/<name>@0.0.0 "placeholder"`.
2. `node scripts/set-version.mjs X.Y.Z[-rc.N]`, add a `## [X.Y.Z[-rc.N]]` section below, merge to `main` through a pull request.
3. `git tag vX.Y.Z[-rc.N] origin/main && git push origin vX.Y.Z[-rc.N]` (from a maintainer's machine: Claude cloud sessions cannot push tags). The workflow checks the tag, runs the tests, publishes with provenance (`next` for a pre-release, `latest` otherwise) and creates the GitHub release from the section below.
4. Never `npm publish` from a package directory (`prepublishOnly` refuses): the dist exports exist only in the packed tarball.

## [Unreleased]

## [0.12.0]

`<rullino-editor>` can remove objects and blur by distance with the models you give it, and gains zoom, a split view, a histogram and a selection steps can share. A document can name the images it needs, and an image kept open renders again only from the step that changed.

**Before you upgrade**: documents written by 0.11 render as before. A document that names an image (`{ "ref": "…" }` in `patch` or `lensBlur`) needs 0.12, and the image itself, saved next to it and given back through `resolveImage` or the editor's `addImage`. If you build a full `EditorStrings` object, it needs the new texts. A `Renderer` of your own passed to `attachEdit` in `@rullino/konva` needs `open`.

### Added

- **web**: `renderer.open(image, { scale })` keeps an image open between renders: `open.pixels(edit)` and `open.apply(edit)` give what `renderer.pixels` and `renderer.apply` give, but the image is uploaded (or sent to the worker) once and a render starts from the first step that changed; `open.close()` frees it. Moving the exposure after a blur and a sharpen at 1536×1024: 598 → 73 ms on SwiftShader, 523 → 132 ms on the CPU (#195).
- **editor**: zoom and pan (buttons, Ctrl+wheel, pinch, + - 0 and the arrow keys on the picture; an enlarged large picture is rendered with more detail), *Split view* with the original on one side of a line to drag, and a histogram with the `histogram` attribute (#195).
- **core, web, node**: a document can name an image, as it names a LUT: `{ "ref": "depth:1" }` for the fill of `patch` and the depth map of `lensBlur`. `serializeChain` takes `imageRef`, `parseChain`, `parseEdit`, `applyEdit` and `createRenderer` take `resolveImage`. Documents without such names are unchanged; 0.11 refuses one that has them.
- **editor**: *Remove object* and *Lens blur*, offered when the page sets `fillArea` / `estimateDepth` (say, with the models of `@rullino/ml`), with the focus picked on the picture; `addImage` and `images` hold the images documents name. A **selection** steps can share: drawn once, chosen in their mask menus (#195). The model's functions gain `setUseSelection`, `maskOf` and `SELECTION`, and take an `images` library after `luts`.

### Changed

- **editor**: the preview ignores the document's `output.longSide`, which is the size of the export. A full `EditorStrings` object needs the new texts. In a document opened by the element, a mask that two or more steps have in common is their shared selection: editing it edits it for all of them (the document written back is the same).
- **editor, konva**: the preview is kept open in the renderer, so an edit renders from the step it changes. A `Renderer` of your own passed to `attachEdit` needs `open`.

### Fixed

- **editor**: the tool buttons of a brush mask ran over each other once the *Object* tool was offered.
- **editor**: properties set on `<rullino-editor>` before `defineRullinoEditor()` ran (`image`, `document`, `strings`, `selectObject`…) were silently ignored.

## [0.11.0]

Object removal downloads its model again (**if you use it, upgrade: 0.10.0 and earlier get a 404**), and `<rullino-editor>` gains perspective, selection tools, LUT files, a film strip and translated filters.

**Before you upgrade**: documents written by 0.10 render as before. If you build a full `EditorStrings` object in `@rullino/editor`, it needs the new texts; the partial object that `strings` takes does not.

### Added

- **editor**: perspective corners on the picture; rectangle, ellipse, lasso, wand and *Refine edges* for brush masks, and an *Object* tool when the page sets `selectObject` (e.g. SAM from `@rullino/ml`); LUT files (`.cube`, `.3dl`, HaldCLUT) and named LUTs (`addLut`, `luts`); a film strip with the `film-strip` attribute; the filters' names, params, options and groups can be translated through `strings.filters` and `strings.categories` (#195). `setParam`, `paramValue`, `toDocument` and `fromDocument` take an optional list of LUTs.

### Changed

- **editor**: a full `EditorStrings` object needs the new texts (a partial one, as `strings` takes, does not).

### Fixed

- **ml**: object removal could not download its model: the pinned revision of the MI-GAN repository on Hugging Face no longer exists (404). `MIGAN` points to the current one; the file is the same, byte for byte (SHA-256 unchanged). In 0.10.0 and before, pass `fetchModel` a file with the new URL: `{ ...MIGAN.model, url: 'https://huggingface.co/andraniksargsyan/migan/resolve/1538c135034b8cfe7a8472f34d09c8a5a45b17a7/migan_pipeline_v2.onnx' }`.

## [0.10.0]

Edits as files you can reuse: templates (an edit document with named variables, filled in from the command line or a CSV), sidecars next to the photos, `rullino watch` for a folder and `rullino diff` to compare two images. `<rullino-editor>` becomes a real editor (undo, crop, masks, curves, looks), `@rullino/mcp` (new) gives an AI assistant the `rullino` command over MCP, and eight more filters have a fast CPU path.

**Before you upgrade**: documents written by 0.9 render as before. A document with `variables` needs 0.10 to be read. In `@rullino/editor`, `ModelStep.params` is now typed `Record<string, unknown>`, and `konva` is no longer a peer dependency.

### Added

- **editor**: undo and redo (buttons, `undo()` / `redo()`, Ctrl+Z; one drag is one step), *Show the original*, crop with proportions, rotate, flip and straighten, and masks per step (linear, radial, brush), all edited on the picture; widgets for curves, colours, kernels and looks, with grouped params folded (#195). The handles and curve points also move with the arrow keys, the focus survives a redraw, and axe runs on the element in CI, light and dark. Exported from the model: `setMask`, `setGeometry`, `paramValue`; `Control` has the new kinds and a `group`.
- **mcp**: the `render` tool takes `set`, `rows` and `nameColumn` and `validate` takes `set`, for template documents (#190).
- **spec**: conformance cases for templates (a template with defaults parses and renders; an unknown use, a default out of range and a variable named like an input are refused) (#190).
- **core, node**: templates (#190, RFC `docs/design/templates.md`): a v3 edit document can have `variables` (number, boolean, enum, colour, with limits, defaults and labels) used as `{ "$var": "name" }`; `resolveTemplate` and `describeTemplate` in `@rullino/core`, `parseEdit` renders a template with its defaults, and the JSON Schema knows both. The CLI took `--set name=value`, `--rows data.csv` (one output per row) and `--name-column`, and `validate --set`.
- **mcp**: `@rullino/mcp`, a local MCP server over the `rullino` command (`npx @rullino/mcp`): tools `render`, `validate`, `looks`, `info` and `diff` over stdio, no network (#199). `@rullino/node` gained an unstable `./internal` subpath exporting `runCli` for it.
- **CLI**: `rullino diff <a> <b> [--tolerance abs[,rel]]` compares two images in 8 bits, alpha included (a channel agrees when `|a - b| <= abs + rel * |b|` on a 0–1 scale): the parity check for anyone, with the count of pixels beyond the tolerance and the worst difference's place; exit code 1 when they differ (#199).
- **filters**: fast CPU path for *Morphology* (790 → 357 ms at 1024×768, radius 2; exact, as min / max do not depend on order), which closes the round (#127).
- **filters**: fast CPU path for *Sketch* (688 → 188 ms): one plane instead of four identical channels, same arithmetic and order as the reference (#127).
- **filters**: fast CPU paths for *Pixelate* (599 → 21 ms at 1024×768: one mean per cell) and *Emboss* (405 → 151 ms), bit for bit as the references (#127).
- **CLI**: sidecars and `rullino watch` (#199). A photo's `<photo>.rullino.json` is its own edit document and wins over `--edit` / `--look` (without either, photos with no sidecar are skipped); `rullino watch <folder> -o <out>` renders the folder and then every photo that appears or changes, or whose sidecar does, until Ctrl+C.
- **filters**: fast CPU paths for *Local tone map* (2.7 s → 0.6 s at 1024×768) and *Colour grading* (0.6 s → 0.05 s), held to the reference by the same tests (#127).
- **filters**: fast CPU paths for *Gradient* (895 ms → 126 ms at 1024×768) and *Laplacian* (529 → 162 ms): the luminance is computed once per pixel instead of once per tap, bit for bit as the reference (the golden sRGB hashes pin it; a table sRGB would change them) (#127).

### Fixed

- **web**: Safari's engine (WebKit) could crash the page when a large image started the band workers, if the server answered their script with `304 Not Modified`. They now start one after the other; the first render of 2 MP or more on the CPU pays some tens of milliseconds for it.
- **editor**: opening a document and saving it back lost what the inspector had no widget for: curves, colours, kernels, looks (LUTs) and every mask. The whole document now survives. `ModelStep.params` is typed `Record<string, unknown>` for it.
- **editor**: in dark mode the buttons and menus were light on light; the element gives its GPU device back when it leaves the page; a failed export shows in the status line; `patch`, which needs an image a document cannot carry, is no longer offered, and `inpaint` starts with the mask it needs instead of failing.
- **editor**: `konva` is no longer a peer dependency (the package never used it).
- **CLI**: `rullino render` could overwrite an original when input and output folder are the same and the two names differ only in case (`IMG.JPG` rendered to `IMG.jpg` on macOS or Windows), or when the output is a link to the input. It now compares files, not names, and refuses.
- **CLI**: Ctrl+C during `rullino render` stops after the current photo and says how many are left (exit 1); the first one was ignored.

## [0.9.0]

Pixels in, pixels out: the codecs package (PNG, JPEG, TIFF, OpenEXR, Radiance, Ultra HDR), metadata kept on export, colour management with wide-gamut input and output, HDR tone mapping and gain maps. Also in this release: interop with Lightroom presets, `.3dl` LUTs and Photoshop curves (`rullino import`, `rullino lut`, a tools page), the first conformance suite for the edit document, the first slice of `<rullino-editor>` (`@rullino/editor`, new) and the first pass of the API audit.

**Before you upgrade**: `render` now reads PNG, JPEG and TIFF with `@rullino/codecs` and writes metadata (see *Changed*); two new packages are installed with `@rullino/web` and `@rullino/node` (`@rullino/codecs`) or on their own (`@rullino/editor`); `blendMasked`, `validateMask` (core) and `DEPTH_SIDE` (ml) moved to `./internal`. Documents written by 0.8 render as before, and the sRGB path is pinned bit for bit by a golden test.

### Added
- **CLI**: `rullino validate <edit.json>...` checks edit documents without rendering anything (#201): `file: ok` or what is wrong with it (unknown filter or parameter, a wrong type, an unknown LUT, a file that is not JSON), every file is checked, exit code 1 if any is invalid, 2 without a file. Numbers outside a parameter's range are clamped, as `render` does, so they are not reported.
- **codecs** (new package, `@rullino/codecs`, #179): image decoders and encoders in TypeScript with no dependencies, so a file decodes to the same pixels in every browser and in Node. `decodePng` (every colour type and bit depth, Adam7, tRNS, iCCP), `decodeJpeg` (baseline and progressive, any sampling, restarts, grey / YCbCr / RGB / CMYK / YCCK; a port of libjpeg-turbo's decoder that gives its bytes exactly), `encodeJpeg` (baseline, 4:4:4 / 4:2:2 / 4:2:0; libjpeg-turbo's file byte for byte for the same settings), `decodeTiff` and `encodeTiff` (strips and tiles, chunky and planar, none / LZW / Deflate / PackBits, predictors, 8 / 16-bit and 32-bit float, alpha, ICC), and `decode` / `detectFormat`, which take decoders you pass in for AVIF, HEIC, JPEG XL, WebP, GIF and BMP. Images come back as RGBA with straight alpha and the samples as stored (16-bit and float kept, `icc` alongside). Strict and bounded: malformed, truncated or too large files (`maxPixels`, checked before allocating) are a `CodecError`. Fuzzed in CI. `pnpm bench:codecs` compares it with sharp and the browser's decoder (see #232 below for the current numbers).
- **Metadata on export** (#180): `@rullino/web` and `@rullino/node` carry a source file's EXIF, XMP, IPTC and ICC profile onto what `render` exports, as the document's new `output.metadata` says: `"keep"` (default: everything, GPS included), `"strip"` (only the colour profile) or `{ "strip": ["gps", "personal"] }`. What is kept is made true of the export: orientation 1, the export's size, no thumbnail of the unedited original. The document is embedded in the file as XMP (`rullino:edit`) unless `output.embedEdit` is `false`, so a photo carries its own recipe. **codecs**: `readMetadata`, `writeMetadata` (JPEG, PNG, WebP), `exportMetadata`, `carryMetadata`, `readExif` / `editExif` (in place: what is kept does not move), `editXmp` / `readXmpEdit`, `readIptc` / `writeIptc`. **CLI**: `rullino render --strip-metadata[=gps,personal]` and `rullino info <photo>` (camera, date, GPS, profiles, and the edit it was rendered with). **Tools**: Apply a look to a folder takes its edit from an exported photo; the web-ready export still writes no metadata. **Playground**: opening a photo exported with rullino offers to load its edit.
- **Colour management** (#181, [design](docs/design/colour-management.md)): the working space is now *extended* linear sRGB, so colours outside sRGB survive. `render()` in `@rullino/web` and `@rullino/node` decodes PNG, JPEG and TIFF with `@rullino/codecs` (the same pixels in every browser and in Node; 16-bit kept; EXIF orientation applied) and converts an embedded matrix/TRC ICC profile (Display P3, Adobe RGB, Rec. 2020, ProPhoto, grey); a profile it cannot use is read as sRGB and reported through the new `onWarning` option (the CLI prints it). The document's `output` gains `colorSpace` (`srgb`, `display-p3`, `adobe-rgb`, `rec2020`: the samples are written in it and its ICC profile is embedded) and `gamut` (`clip`, or `map`: CSS Color 4 gamut mapping in OKLCh; the default is `map` for a wide source or output, so an sRGB photo exported as sRGB renders exactly as before, pinned by a golden test over every look and filter). `applyLut` maps a colour outside sRGB into sRGB before the lookup. **core**: `parseIcc`, `profileImage`, `manageSource`, `isSrgbProfile`, `outputProfile`, `COLOR_SPACES`. **codecs**: `orient`, `decodeOriented`, `exifOrientation`; `exportMetadata` takes the output's `icc` and sets EXIF ColorSpace. Not yet: LUT-based (CMYK, print) profiles.
- **HDR** (#182, part): **codecs** reads OpenEXR scanline files (`decodeExr`: half, float and uint channels; none, RLE, ZIPS, ZIP and PIZ compression; `chromaticities`) and Radiance `.hdr` (`decodeHdr`: RLE and flat scanlines, every orientation) as scene-linear float images (`linear: true`, `primaries`); `readUltraHdr` / `writeUltraHdr` take Ultra HDR JPEGs apart and put them together (SDR JPEG + gain map JPEG, MPF index, XMP Container directory, ISO 21496-1 and `hdrgm` metadata, after libultrahdr); `encodeJpeg` takes `grey: true`; `decode` knows `hdr` and `exr`. **core**: `applyGainMap`, `makeGainMap`, `sdrFromHdr`, `gainMapWeight`, `reconstructHdr`; float images are read as linear light by `manageSource`, and light beyond the largest half (65 504) saturates on upload instead of becoming infinity. **filters**: *Tone map* (filmic ACES fit, Reinhard on luminance, an AgX-like logarithmic sigmoid) and *Local tone map* (brilliance: base / detail separation in log luminance). **Documents**: `output.hdr: "gain-map"` (JPEG) writes an Ultra HDR file and, for an Ultra HDR input, starts from its HDR rendition. The playground does not open or display HDR yet (the display pipeline is 8-bit sRGB).
- Playground: short share links (`#l=<id>`) through rullino's short-link service, a Cloudflare Worker on the free tier that stores the edit document and the sample's name, never a photo (#208). When it does not answer, Share makes the long link as before.
- **Interop** (0.10, #198, #202, #203): **core** `parse3dl` reads Autodesk / Lustre / Nuke `.3dl` LUTs (optional input positions, red slowest, 8 / 10 / 12 / 16 bits or floats, `Mesh` lines); **filters** `parseAcv` reads Photoshop `.acv` curves into the parameters of the `curves` filter; **presets** `importLightroomPreset(xmp)` reads a Lightroom / Camera Raw preset (basic panel, point curves, HSL, split toning and colour grading, vignette, grain, black and white) into steps, an edit document and a report that lists every setting as mapped, approximated or dropped (texture, dehaze, noise reduction, local adjustments and embedded profiles are dropped and named). **CLI**: `rullino import <preset.xmp|curves.acv>... -o folder` and `rullino lut <file.3dl|.cube>... -o folder` (`.cube` output); neither overwrites a file. **Tools**: a *Lightroom preset to look and LUT* page (edit document, `.cube` and report per preset, preview on a photo). **Playground**: `.3dl` files load as LUTs. Guide: [Lightroom presets, curves and LUTs](docs/guides/lightroom-presets-and-luts.md).
- **Specification, started** (#204): [`spec/`](spec/README.md) with a conformance suite for the edit document (15 documents that must be accepted or refused, 8 documents with 16-bit reference images and tolerances, inputs defined by formulas) and its runner (`packages/node/src/conformance.test.ts`, on the CPU references and the Node renderer). The edit document reference now describes version 3 graphs (`inputs`, `chain` / `mix` / `resize` nodes), with examples that a test parses and renders.
- **editor** (new package `@rullino/editor`, #195, first slice; first published with 0.9.0): `<rullino-editor>`, a framework-free custom element: `image` and `document` in, `change` and `export` events out; an inspector generated from the filters' schemas (sliders, switches and menus; curves, kernels, LUTs, colours and images come later), a live preview through `@rullino/web`, reorder / disable / remove, themable with `--rullino-*` custom properties and `::part()`, injectable strings, labelled controls and a live status region. The DOM-free model (`addStep`, `setParam`, `toDocument`, `fromDocument`…) is exported for other UIs. Tested in Chromium; masks, geometry, film strip, compare and the axe / manual accessibility audits are still to do.
- **filters**: fast CPU paths for *Gamma*, *White balance*, *Grayscale* and *Channel mixer* (#127): two to three times faster than the reference at 1024×768, held to it by the same tests.

### Changed
- **Parity on real GPUs** ([table](docs/parity.md)): the RTX 40 report of 3 Dec (1087 cases, now including colours outside sRGB and above 1) set the looser limits used only on real GPUs for `localToneMap`, `kuwahara`, `canny`, `adaptiveThreshold` and `bilateral`; software tolerances are unchanged. Reports from an Apple M1 (Chrome, Safari), an iPhone, an Android phone (Arm Mali) and a 2016 Intel Mac (Firefox: no WebGPU, CPU backend) are in the repository's notes; no other filter needed a change.
- **API audit, first pass** (#200, [notes](docs/design/api-audit.md)): `blendMasked` and `validateMask` (core) and `DEPTH_SIDE` (ml) moved from the package roots to `./internal` (unstable, outside semver); nothing else in the repository used them.
- `render` reads PNG, JPEG and TIFF files with `@rullino/codecs` instead of the browser's or sharp's decoder (other formats keep them): a wide-gamut file keeps its colours instead of being clipped to sRGB on the way in, and 16-bit input keeps its precision. A file the codecs refuse falls back to the old decoder.
- **codecs** is faster at 12 MP (#232): PNG decoding 576 → 260 ms in Node (about the browser's own speed in Chromium), 16-bit TIFF 1029 → 458 ms, JPEG decoding 414 → 301 ms, JPEG encoding 620 → 525 ms. The output is unchanged byte for byte.
- `render` in `@rullino/web` and `@rullino/node` now writes metadata into what it exports (it wrote none): the source file's, kept by default, and the edit document. Set `output.metadata: "strip"` and `output.embedEdit: false` in the document for the previous output. `apply` and `pixels` are unchanged.

### Fixed
- **tests**: three groups failed only on Windows (an absolute file URL for a missing worker, markdown checked out with CRLF line ends, the first use of sharp slower than Vitest's 5 s); `.gitattributes` now keeps LF line ends in every checkout.
- **codecs**: a Node `Buffer` passed to the TIFF decoder with an uncompressed strip and the horizontal predictor was written into (Buffer's `slice` is a view); every entry point now works on a plain view of its input and never writes into it.
- **core**: a mask's `feather` / `opacity` or a geometry's `straighten` / `crop` that is not a JSON number is now a `ParseError` (an object such as `{ "toString": {} }` threw a `TypeError`, found by the fuzz job). Numeric strings such as `"0.5"`, accepted by accident until now, are refused like any other non-number.

## [0.8.0]

Foundations for 1.0: the edit document becomes a graph (version 3), the GPU renders images larger than a texture and within a memory budget, the parsers and planners are fuzzed, `@rullino/web` is tested in Firefox and WebKit, and rullino tools has four pages that work offline. Documents written by 0.8 are version 3, which 0.7 cannot read.

### Added
- **core**: edit document version 3, a graph of named inputs and nodes (`chain`, `mix`, `resize`; [RFC](docs/design/edit-document-v3.md)): `parseEdit` reads every version (nodes in any order, cycles and unknown names rejected with a message that names them), `migrateEdit` lifts v1 / v2 to it, and `edit.schema.json` describes v2 and v3. `applyEdit` (and `applyEditPixels`) render them on the GPU and on the CPU: one source for a one-input document or a record by input name, `scale` per input, the CPU executor (`cpu`) called once per chain node; version 2 documents render bit for bit as before. `@rullino/web` and `@rullino/node` (`apply`, `pixels`, `render`, band workers and worker threads included) and the `rullino` command render version 3 documents with one input; `parseChain` reads a version 3 document that is one chain on one input (and says to use `parseEdit` for a real graph); `konvaFilter` takes a one-chain version 3 document and refuses a graph by name. 
- **core**: tiled GPU rendering (#176). `applyEdit` / `applyEditPixels` on the GPU render an image larger than the device's largest texture in tiles, and `memoryBudget` (bytes) tiles any render whose working textures would exceed it; the result is the untiled one bit for bit, global filters included (equalize, clahe and otsu add their statistic over the tiles). `onTiling` reports the tile side. `@rullino/web` and `@rullino/node` take `createRenderer({ memoryBudget })`, which also caps the idle texture pool at half the budget. `pnpm test:large` renders a 200 MP image on a software GPU within 256 MB.
- **core**: `ParseError`: `parseEdit`, `parseChain` and `migrateEdit` throw it for anything wrong with a document (same messages as before), so an application can tell a bad document from a bug. Property tests (fast-check) feed the parsers random and mangled documents and check the band and tile planners; `pnpm test:fuzz` runs them with 20 000 runs each (also a CI workflow of its own, with 100 000 every week). `pnpm test:engines` runs `@rullino/web` in Firefox and WebKit, and CI now runs the playground without WebGPU in both (#177).
- rullino tools (#178): three new pages next to web-ready export: **Apply a look to a folder** (a folder or some photos, a built-in look or a pasted edit document, previews, export with progress and cancel into a folder or a zip), **LUT maker** (grade one photo with a look and six sliders, download the `.cube`; the preview is the LUT itself) and **Compare two renders** (tolerance in 8-bit levels, verdict, largest difference, a map of where). The tools work offline once loaded (service worker over the whole build) and can be installed (manifest).
### Changed
- **core**: `serializeChain` leaves out an empty `output` (it used to write `output: {}`, which read back as no output).
- **core**: `serializeChain` writes version 3 (one input `main`, one chain node `edit`; returns an `EditDocument`), and so do `lookEdit`, the playground's share links and Code button: rullino 0.7 and older cannot read these documents (they read v1 / v2 only). Version 1 and 2 documents are read forever.

### Fixed
- **node**: every `createRenderer()` created its own Dawn instance; the renderers of a process now share one (each with its own device). Several instances in one process are the likely cause of occasional crashes and hangs seen in tests (25 isolated runs clean afterwards, against a hang in 13 before) (#223).

## [0.7.0]

Documentation for integrators, the `rullino` command, a synchronous Konva filter for colour edits, `.cube` export, a playground that works without WebGPU, and three bug fixes.

### Added
- Documentation: [Benchmarks](docs/benchmarks.md), the real-hardware numbers (GPU against PixiJS, wasm-vips and Photon; the CPU backend on worker threads) with the machine, the code each came from, the losses and the limits.
- **node**: the `rullino` command (`npx rullino render --edit edit.json photos/ -o out/`, `--look <id>`, `rullino looks`): renders an edit document or a built-in look onto files and folders, with `--format`, `--quality`, `--long-side`, `--backend` and `--threads`. It never overwrites an input and reports a bad document once, before reading any photo. Exit codes: 0 ok, 1 a photo failed, 2 usage. `pnpm test:pack` runs it from the installed tarball.
- **konva**: `konvaFilter(doc)`, a synchronous Konva filter from an edit document, for colour edits (exposure, curves, saturation, LUTs, the looks; no masks, geometry or neighbourhood steps, which it refuses with a message): the document is baked once into a 33³ LUT and each pixel costs one lookup (about 45 ms per megapixel), so `node.filters([...])` + `cache()` and tools that look filters up by name in `Konva.Filters` (Filerobot) can use rullino. `@rullino/konva` now depends on `@rullino/filters` and `@rullino/presets` directly.
- Example `examples/filerobot-looks`: Filerobot Image Editor with rullino looks as Konva filters (`konvaFilter`), loaded by name from its design state and switched while it runs; built and driven in `pnpm test:pack`.
- **core**: `formatCube(lut)` writes a LUT as a `.cube` file (the inverse of `parseCube`). With the playground's **Export look (.cube)** (bakes the enabled colour steps of the chain into a 33³ LUT), a look made in rullino works in DaVinci Resolve, Premiere, OBS and phone apps.
- **presets**: `bakeLut` accepts per-pixel steps such as `applyLut` (a baked look can contain a LUT), refuses masked steps and skips disabled ones.
- Documentation: [Getting started](docs/getting-started.md), [Concepts](docs/concepts.md), the [edit document reference](docs/edit-document.md) (its JSON examples are parsed and rendered by a test) and [Troubleshooting](docs/troubleshooting.md); the root README now starts from the edit document and lists the packages. The `ts` blocks of `docs/*.md` are type-checked like the guides'.
- Playground: compare with any step (**Compare with** menu) and hold `\` to see the original.
- Example `examples/nextjs-server-render`: a Next.js app that previews an edit document in the browser with `@rullino/web` and renders it at full resolution in a route handler with `@rullino/node`; built and driven in `pnpm test:pack`.

### Changed
- Playground without WebGPU (Firefox, Safari, older machines): the CPU fallback now renders in `@rullino/web`'s worker with the fast paths instead of the reference on the main thread, so the page stays usable (Kuwahara on a 1024 px picture: 3.2 s frozen → 1.2 s in the background). Chains that cannot travel to a worker (a LUT file loaded by hand, an ML patch or depth map) still render on the main thread, with the fast paths. New e2e `pnpm test:e2e:cpu` runs the built playground in a browser with no WebGPU.

### Fixed
- **node**: JPEG / WebP output with `quality` below 0.005 (including 0) threw "Expected integer between 1 and 100" from sharp; the quality is now at least 1.
- **konva**: `set()` of an edit with a crop made the preview from the source at the node's size, so a crop showing half the picture was rendered at half the resolution and stretched; the source is now made large enough for the crop to fill the node. A failed preview render is no longer cached (every later `set()` used to fail with the same error until the node's size changed).
- **web**: a renderer that was destroyed started a new worker when asked to render again, one nothing would stop; it now rejects with "the renderer was destroyed".

## [0.6.0]

The CPU backend uses all the cores: `@rullino/node` and `@rullino/web` render bands of the image on worker threads, with the same result as one thread bit for bit.

### Added
- **node**: `createRenderer({ threads: n | 'auto' })` spreads CPU renders over worker threads (default 1). The image is cut into horizontal bands rendered in parallel with the same result as one thread, bit for bit; equalize, clahe and otsu run in two phases (the bands count their rows first) and images below about 2 MP stay on the calling thread. On 4 cores at 12 MP: 2.3–4.0× on the banded chains. `renderer.threads` reports the count; `pool` holds advanced options. Needs `dist/worker.js`, which ships in the package.
- **web**: `createRenderer({ threads: n | 'auto' })` (**by default 4 workers on a machine with at least 4 cores**, 1 below; `threads: 1` turns it off) does the same for the CPU backend with nested module workers (`dist/band-worker.js`); bands travel by copy through reused buffers (a shared-memory variant was measured to be no faster and is not offered). `PoolOptions` is exported. In Chromium on 4 cores at 12 MP: 2.5–3.95× at four workers; `pool.onRender` reports where a render's time went.
- **core** (internal): `Filter.reach`, `planSegments`, `planBands`, `runChainBands`, `runChainBand`, `runChainBandRows` and the `cpu` hook of `applyEdit`, the plumbing the two executors are built on (`@rullino/core/internal`, no stability promise); position-dependent filters take the frame (`RowRegion`) as a fourth argument.
- Benchmarks `pnpm bench:threads` (Node) and `pnpm bench:threads:web` (Chromium).

- **core / filters** (internal plumbing, `twoPhase` on a filter): `equalize`, `clahe` and `otsu` can run in bands: their statistic is a histogram, so the statistics of the bands add up to the one of the whole image bit for bit, and the pixel map reads nothing else. `threads` in `@rullino/node` and `@rullino/web` use it.

### Not done
- `@rullino/node` keeps `threads: 1` by default (servers scale with processes; opt in with a number or `'auto'`). Not measured on laptops or phones: the web default of 4 is the cap chosen for them.

## [0.5.1]

Documentation only: no code of any package changed since 0.5.0. The npm pages of two packages now point at the new examples; the guides, the new examples and the playground's plain-words status line live in the repository and the playground, not in the packages.

### Changed
- **konva**: the README links the complete editor in `examples/konva-editor` (with a StackBlitz link).
- **node**: the README links `examples/node-batch`, which renders one edit document onto a folder of photos.

## [0.5.0]

A first editor adapter: `@rullino/konva` edits a `Konva.Image` with the same edit documents the browser, the CPU worker and the Node renderer already share.

### Added
- **konva** (new package): `attachEdit(node)` edits a `Konva.Image` with edit documents: `set(doc)` renders a preview at the node's size on screen (WebGPU or the CPU worker, through `@rullino/web`), coalescing quick successive calls, `export(doc)` renders the full-resolution original, `detach()` restores it.
- **web**: `renderer.pixels(image, doc, { scale })` returns 8-bit `ImageData` ready for a canvas, encoded on the GPU or in the worker (an eighth of the data a linear image would send back).

### Fixed
- Release and CI: the Dawn tests no longer time out on a fresh runner, where the first render compiles every shader from scratch (#100).

## [0.4.0]

Faster image I/O on the GPU, found by the first benchmarks on real hardware ([#77](https://github.com/Stocastico/rullino/issues/77)): on an RTX 40-class GPU, loading a 12 MP image went from 473 to 22 ms and re-rendering after a change from ~36 to ~25 ms (24 MP: ~85 to ~46 ms, ahead of PixiJS on the benchmark chains).

### Added
- **core**: `uploadSrgb8(ctx, rgba, width, height)` uploads 8-bit RGBA pixels and decodes them on the GPU (also on Dawn, unlike `importImage`); `applyEdit` takes 8-bit pixels (`Rgba8Image`) as well as linear images and decodes them where it renders.

### Changed
- **core**: `readSrgb8` and `readImage` reuse their staging buffer and encode target from one read to the next (they allocated 48 MB per 12 MP read).
- **web**, **node**: `render()` hands the pixels to `applyEdit` undecoded: decoded on the GPU, or in the worker, which now receives 8-bit pixels (a quarter of the data). `apply()` accepts 8-bit pixels too.

## [0.3.0]

The CPU path becomes usable: filters can carry a fast CPU implementation held to the reference within each filter's tolerance (about 4–5× faster on typical chains), and a new `@rullino/web` package renders edit documents in the browser on WebGPU or, without it, on that CPU path in a Web Worker.

### Added
- **core**: filters can carry `fast`, a second CPU implementation held to the reference within the filter's tolerance; `runChainCpu(steps, src, { fast: true })` uses it where present, and `applyEdit` without a GPU (so `@rullino/node`'s CPU fallback) always does.
- **web** (new package `@rullino/web`): `createRenderer()` renders edit documents in the browser on WebGPU, or, when the browser has none (or `backend: 'cpu'`), with the fast CPU path in a module Web Worker; `renderer.reason` says why it fell back, `backend: 'gpu'` throws `WebGpuUnavailableError` instead. `render(file or ImageData, doc)` → a PNG / JPEG / WebP `Blob`; `apply(image, doc, { scale })` for linear images and reduced-size previews. Every filter and look built in; custom filters run on the main thread.
- **filters**: fast CPU paths for Gaussian blur, box blur, unsharp mask, exposure, curves, levels, LUT, vignette, grain and the colour mixer: about 4–5× faster than the reference on typical chains (12 MP: 24–28 s → 5–7 s in a cloud container).

### Changed
- **core**: OKLab → linear conversion cubes by multiplication instead of `** 3` (the OKLab filters' CPU references are ~2× faster); `runChainCpu` no longer copies the source up front.

## [0.2.0]

Render on the server what the browser previews: a new `@rullino/node` package runs the same WGSL shaders on Dawn (CPU fallback), and edit documents (version 2) now carry their output settings, so one JSON describes the whole render. Version 1 documents are still read (migrated on parse).

### Added
- **core**: edit documents version 2: an optional `output` (format, quality, bit depth, background, `longSide`) next to the steps and geometry (`serializeChain(steps, { output })`, `parseChain(doc).output`, type `OutputSettings`); `migrateChain` brings version 1 documents up to date, and `parseChain` accepts both. A JSON Schema of the format ships as `@rullino/core/edit.schema.json`.
- **core**: `applyEdit(image, doc, { filters, gpu?, scale? })` renders an edit document in one call (geometry, steps, `output.longSide` shrink), on the GPU when given a context, on the CPU otherwise.
- **presets**: looks as edit documents: `lookEdit(look, options)`, and `lookLutRef` / `resolveLookLut` to name a look's LUT `look:<id>` in any document (what the playground's share links already did).
- **node** (new package `@rullino/node`): `createRenderer()` renders edit documents in Node with the same WGSL shaders as the browser through Dawn (`webgpu`, optional peer), falling back to the CPU reference (`backend: 'auto' | 'gpu' | 'cpu'`, `renderer.reason`); `render(file or rgba8, doc)` → PNG 8 / 16 bit (rullino's encoder), JPEG or WebP (through `sharp`, optional peer, which also decodes input files with their EXIF orientation); every filter and look built in.
- **core**: `createGpuContext({ gpu })` takes a WebGPU entry point other than `navigator.gpu` (e.g. Dawn's); `decodeSrgb8` accepts a `Uint8Array` too.

### Changed
- **core**: `serializeChain` writes `version: 2` (`CHAIN_VERSION` is 2). Readers of version 1 keep working through `parseChain` / `migrateChain`.
- **core**: `fromFloat16Array` (and so every `readImage`) is ~20× faster: a lookup table instead of a conversion per value.

## [0.1.0]

First stable 0.x release, on the `latest` tag. Same library as `0.1.0-rc.1`, plus what is listed below.

### Added
- **core**: filters can carry `tryThis` (a suggestion for exploring them) and `preview` (params that make a filter visible on a thumbnail when it does nothing at its defaults). `Mat3`, `Json` and `ImageParam` are exported as types, since public signatures mention them.
- **filters**: every filter has a description, a "try this" and parameter help, shown by the generated reference (`docs/filters.md`).
- Docs: an [API reference](https://stefanomasneri.com/rullino/docs/) generated from the sources, and a [parity table](docs/parity.md) with the GPU ↔ CPU tolerance of each filter, generated from the tolerances the tests use.

### Changed
- npm keywords, and the homepage now points at the playground.

## [0.1.0-rc.1]

First release candidate. (`0.1.0-rc.0` was tagged but never published: the release workflow's publish step read the tarball path as a GitHub repository. Nothing was released under that version.)

### Added
- **core**: schema-driven filter parameters and `defineFilter()` (pointwise and multipass kinds, each with a WGSL shader and a TypeScript CPU reference), cached incremental filter-chain `Pipeline` with pointwise fusion, masks (linear, radial, brush, magic wand, guided-filter refinement), geometry (orientation, perspective, straighten, crop), 3D LUTs (`.cube`, Hald), colour maths in linear light and OKLab, export to PNG (8 / 16-bit), JPEG and WebP, chain serialisation, GPU errors reported to a callback (`createGpuContext({ onError })`, `ctx.limits`, `ctx.lost`).
- **filters**: adjustments (exposure, contrast, curves, levels, white balance, colour mixer, colour grading, ...), convolutions, edges (Canny, Sobel / Scharr / Prewitt, Laplacian), thresholds (Otsu, adaptive), morphology, median, bilateral, histogram equalisation and CLAHE, inpainting, stylize (halftone, dither, Kuwahara, bloom, emboss, sketch, ...), lens blur. The generated reference is `docs/filters.md`.
- **presets**: ten looks (LUT recipe, vignette, grain).
- **ml** (optional, ONNX Runtime passed in by the caller): click-to-select objects (SlimSAM), object removal (MI-GAN), depth for lens blur (Depth Anything V2 Small); model files are fetched from pinned revisions and verified by SHA-256 and size.

### Notes
- Pre-1.0: input is 8-bit sRGB; WebGPU is required for the GPU path (the CPU references run anywhere, Node included).
