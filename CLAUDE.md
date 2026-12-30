# CLAUDE.md

Guidance for working in this repo. This file is loaded in every session, so it stays short: details live in `docs/dev/`, to be opened when they bear on the task.

| File | Open it when |
|---|---|
| [docs/dev/layout.md](./docs/dev/layout.md) | you change a package or app: what every module does (read that area's entry) |
| [docs/dev/decisions.md](./docs/dev/decisions.md) | before changing how something works: every non-obvious choice with its reason (`grep -i` the topic) |
| [docs/dev/traps.md](./docs/dev/traps.md) | something fails oddly, or before GPU, worker, CI, release or Windows work (`grep -i` the symptom) |
| [PLAN.md](./PLAN.md), [docs/design/](./docs/design) | design, roadmap and RFCs |
| [TODO-STEFANO.md](./TODO-STEFANO.md) | what only the maintainer can do |

**Keep them current.** A decision made or reversed gets a row in `decisions.md`, anything that cost time an entry in `traps.md`, a new module a line in `layout.md`. Only a rule that applies to most sessions goes here.

## Commands

```sh
pnpm install
pnpm typecheck        # tsc over all packages and apps, then the ```ts examples of the root and package READMEs and of docs/guides (scripts/check-readmes.mjs)
pnpm test             # unit tests in Node (@rullino/node runs on Dawn: needs a Vulkan driver, `apt-get update && apt-get install -y mesa-vulkan-drivers` without a GPU)
pnpm test:browser     # GPU tests in headless Chromium (WebGPU), incl. GPU<->CPU parity (on Windows in the installed Chrome, see scripts/browser-launch.mjs)
pnpm test:all         # both
pnpm test:coverage    # both, with v8 coverage and per-area thresholds (report in coverage/index.html)
pnpm build            # builds every package into dist/ (tsc + scripts/fix-imports.mjs) and the playground (Vite)
pnpm size             # gzip sizes against size-budget.json (after build)
pnpm test:pack        # packs the packages, installs the tarballs in a temp project, runs them in Node and in Chromium (GPU)
pnpm test:e2e         # smoke-tests the built playground in headless Chromium (run after build)
pnpm test:e2e:cpu     # the built playground in headless Chromium without WebGPU: the CPU fallback in @rullino/web's worker (run after build)
pnpm test:e2e:base    # the built playground served from a sub-path, as GitHub Pages does (run after build)
pnpm test:e2e:tools   # rullino tools (apps/tools) from a sub-path: the web-ready export page end to end, its zip checked (run after build)
pnpm test:ml          # the real SlimSAM, MI-GAN and Depth Anything models on ONNX Runtime WASM (downloads 69 MB once into .cache/models)
pnpm test:large       # a 200 MP image in tiles on Dawn within a 256 MB memory budget (minutes, several GB of RAM; RULLINO_LARGE_MP=12 for a quick run); not in the required check
pnpm test:fuzz        # the property tests (*.property.test.ts: document parsers, band / tile planners) with 20 000 runs each (RULLINO_FUZZ_RUNS, RULLINO_FUZZ_SEED to replay); CI job `fuzz`
pnpm test:engines     # @rullino/web in Playwright's Firefox and WebKit (*.engines.test.ts: CPU path, backend choice); `RULLINO_E2E_BROWSERS=firefox,webkit pnpm test:e2e:cpu` runs the playground in them (CI job `engines`; locally `pnpm exec playwright install --with-deps firefox webkit` first)
pnpm test:e2e:ml      # the playground's Object, Remove object and Lens blur tools with the real models, then examples/editor-with-models (after build; models served locally)
pnpm bench            # GPU timings per filter + a chain at 1024x768 (SwiftShader numbers: compare runs, not machines)
pnpm report:parity    # how far THIS machine's GPU is from the CPU references, per filter and case (writes and prints packages/filters/report/parity-report.md; informational, never fails on numbers): run it on real hardware
pnpm bench:cpu        # CPU reference vs fast path: the PLAN chains at 12 MP (`chains --size 1155x866` for 1 MP) and every filter at 1024x768 (`filters --only <id>`)
pnpm bench:codecs     # @rullino/codecs at 12 MP against sharp in Node and the browser's decoder in Chromium (writes packages/codecs/bench/results.txt; `--runs 5 --size 4000x3000`)
pnpm bench:threads    # the Node renderer on the CPU with 1, 2, 4 worker threads: the PLAN chains at 12 MP (`--size 640x480 --threads 1,2 --runs 1 --only <text>`)
pnpm bench:threads:web # the same for @rullino/web's band workers in headless Chromium (writes packages/web/bench/results.txt; same flags)
pnpm bench:web        # comparison page (#77): rullino vs PixiJS, Photon, wasm-vips; prints a URL to open in a real browser (`--headless --strict --sizes 320x240 --runs 1` = CI smoke)
pnpm dev              # playground dev server
npx vitest run path/to/file.test.ts   # single file
npx vitest run packages/presets -u    # rewrite golden look snapshots after a deliberate recipe change
npx vitest run packages/filters -u    # rewrite docs/filters.md (filter reference) and docs/parity.md (tolerance table) after changing a filter's schema or tolerance
```

## Layout

- `packages/core` parameter schemas, filter contracts, pipeline, masks, geometry, edit documents, colour, export; `./internal` is unstable plumbing.
- `packages/filters` one directory per filter (WGSL + CPU reference + tests), registry in `src/index.ts`. `packages/presets` looks, LUT baking, Lightroom import.
- `packages/web`, `packages/node` the renderers of an edit document (WebGPU / Dawn, else CPU in workers); `node` also holds the `rullino` command. `packages/codecs` image files and metadata in pure TS.
- `packages/ml` ONNX models with the runtime injected. `packages/konva`, `packages/editor`, `packages/mcp` adapters: Konva, `<rullino-editor>`, MCP server.
- `apps/playground` the site; `apps/tools` job pages; `apps/hardware-check`, `apps/bench`, `apps/docs`, `apps/short-links` (Cloudflare Worker).
- `examples/` run on the *published* packages (not workspace members). `spec/` the document's specification and conformance suite.
- `docs/filters.md` and `docs/parity.md` are generated; the other pages in `docs/` are written by hand and their `ts` / `json` blocks are tested.
- `.claude/skills/`: `add-filter` (recipe for a filter), `finish-step` (checks before a PR).

## Rules

- **Red/green.** Write the test first, run it, see it fail, then implement. For GPU code, also check that the parity test catches a deliberately broken shader before trusting it.
- **Every filter ships with both implementations, CPU semantics tests, and is registered** in `packages/filters/src/index.ts` (which gives it the parity test). The CPU version is the specification: obvious, unoptimised, never mutates its input. Speed goes into an optional `fast` implementation next to it (tested against it by `fast.test.ts`, mutation-checked like a shader), never into the reference.
- **Every parameter has a `label`** (the registry test enforces it); the UI is generated from the schema.
- **Working space is linear, premultiplied RGBA, `rgba16float` on GPU / `Float32Array` on CPU.** sRGB exists only at the I/O edges. Filters that need straight alpha (LUTs, curves, OKLab) must un-premultiply internally.
- **Pointwise WGSL is a pure function** `fn apply(c: vec4f, p: Params) -> vec4f`; no bindings, no globals, no `Params` declaration (it is generated from the schema). This is what lets consecutive pointwise filters fuse into one shader.
- **Multipass pass WGSL** defines `fn run(xy: vec2i, p: Params) -> vec4f` and reads inputs only through the generated `load_<input>(xy)` (clamp to edge). `xy` and `size()` are whole-image coordinates and size (in a tile they differ from the texture's, #176): never call `textureDimensions` on an input in filter WGSL, and a pass that uses `xy` as an index (CLAHE's per-tile CDF) must be a `TwoPhase.gpu` finish pass. Pass lists are static: anything that varies with params goes in uniforms, so the shader cache keys stay `filter:pass`. Iteration goes through `repeat: '<int param>'` (ping-pong on `inputs[0]`), never through a params-dependent pass list.
- **Reductions** (histograms, global statistics) use filter `buffers` (zeroed `array<atomic<u32>, N>`) and `kind: 'compute'` passes (`dispatch: 'pixels'` or `'single'`); store floats with `bitcast<u32>`.
- **Filters with hard decisions** (thresholds, comparisons) mirror the GPU's f16 intermediates in their CPU reference (round each intermediate image) and may declare a small `tolerance.outliers` fraction. Measure the actual outliers before choosing it.
- **Curve params are read in WGSL only through the generated `curve_<name>(x)`** (never index the LUT yourself): it handles the fused-stage namespacing and linear extrapolation outside [0, 1].
- **Every multipass filter declares `reach`** (rows its CPU implementations read around a pixel, from the effective params, or `'global'`; pointwise filters read none). Banded rendering gives each band that many extra rows; too small is a wrong result, so `bands.test.ts` checks every filter banded against the whole image bit for bit, and that one row less changes the output (state a reason in `EXEMPT_FROM_TIGHTNESS` if it cannot). Filters that depend on a pixel's position (vignette, grain, dither, halftone, ascii, pixelate, chromatic aberration, lens blur, patch) take the frame, a `RowRegion` as the fourth argument of `cpu` / `fast` (first row of the given image in the whole one, and the whole image's height), and compute continuous coordinates from the whole image's; equalize, clahe and otsu are `'global'` (an executor that knows nothing more runs them on the whole image) and declare `twoPhase` (`stat`: counts over the rows of a band, added over the bands; `apply`: a map of each pixel from the statistic, reach 0), which banded executors use; `cpu` is `apply(stat(whole))`, and a new filter that needs a global statistic does the same.
- **Lengths in pixels are `unit: 'px'` params**, defined at the original image's resolution; chains scale them (`setSource({ scale })`, `runChainCpu({ scale })`).
- **In filter WGSL, top-level declarations (`fn`, `const`, `struct`) start at column 0 and locals are indented.** Fusion prefixes top-level names by matching line starts; an indented top-level declaration would not be namespaced and could collide with another filter's.
- **Public API changes are deliberate**: a new export goes into the package root and into its `api.test.ts` list; plumbing other packages or tests need (shaders, packing, caches) goes into `./internal`, outside semver.
- **Library code must build with `types: ["@webgpu/types"]` only** (`tsconfig.build.json`): no Node APIs in `packages/*/src` (tests may use them). The exception is `@rullino/node` (its build adds the Node types: `worker_threads`, `os`), whose public types must not mention Node's.
- **Zero runtime dependencies** in `packages/*`. `@rullino/ml` takes ONNX Runtime as an argument (optional peer dependency), it never imports it.
- Parity tests feed CPU and GPU the same **float16-quantised** input, so the tolerance only covers output rounding and math differences. Use odd image sizes to exercise workgroup bounds and row padding.
- Commit small and often; run `pnpm typecheck && pnpm test:all` before pushing (and `pnpm build && pnpm test:e2e` when the playground or filter list changes). When piping their output (`| tail`), use `set -o pipefail`, or a failure slips through to the commit.
- **Workflow**: one PR per issue, based on `main`, opened when the issue is done (maintainer's rule, 21 Nov 2026); inside it, one commit per logical change (many small commits are welcome). Claude may merge its own PR once CI is green and no review thread is open; afterwards delete the branch and start the next one from `main`.

## Traps to know in every session

- **A failed shader or bind group shows up as an all-zero output**, not as an exception: when a GPU test gets zeros, suspect WGSL validation first (reserved words as param names, `&` mixed with comparisons, `i32` shift amounts).
- **Check that a test can fail**: break the code slightly and see it go red, above all for parity and e2e checks.
- **SwiftShader timings mean nothing** beyond comparing two runs on the same machine; its parity numbers do not cover real GPUs (`hardwareTolerance`).
- **`pnpm test:all` does not cover `dist/`, the schema's shape or the built apps**: run `pnpm test:pack` after changing exports, `publishConfig` or `edit.schema.json`, `pnpm test:e2e` after changing what documents look like.
- **Changing dependencies needs the lockfile in the commit** (CI uses `--frozen-lockfile`). Playwright is pinned to the Chromium of the cloud image.
- **Read the whole output of `pnpm typecheck`**, not its last line.
- **Never `npm publish` from a package directory**, and never create a GitHub release by hand: the maintainer pushes the tag, `release.yml` does the rest. Cloud sessions cannot push tags or the wiki.
- **Coverage below a threshold on a PR that cannot have caused it** is usually a crashed test file (Dawn): look for `SIGABRT` / `Unhandled` in the log.
