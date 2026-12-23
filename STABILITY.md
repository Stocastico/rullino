# Stability policy (draft, for 1.0)

> **Status: proposal of 1 Dec 2026 (#200), not yet adopted.** Until the maintainer accepts it and rullino reaches 1.0, the rule in the [changelog](./CHANGELOG.md) holds: 0.x minor versions may change the API, with a note. Nothing here is a promise before then.

## What is covered

- **The packages' public roots** (`@rullino/core`, `filters`, `presets`, `ml`, `node`, `web`, `konva`, `codecs`, `editor`, `mcp`): every export listed in the package's `api.test.ts` follows [semver](https://semver.org/) from 1.0. Adding an export is a minor version, removing or changing one is a major version.
- **The edit document**: every version rullino has written (1, 2, 3 and any later one) is read by every later release, forever. A new version of the format is a new `version` number with a migration, and a library never writes a format older than the one it was released with. The format has its own number, separate from the packages': see [`spec/`](./spec/README.md).
- **The CLI** (`rullino render | watch | validate | diff | import | lut | looks | info`): command names, flags and exit codes (0 ok, 1 a file failed, 2 usage). Text printed for people can change.
- **Published tolerances** ([`docs/parity.md`](./docs/parity.md)): a filter's tolerance can be tightened in a minor version, never loosened except in a major one (or with a `hardwareTolerance` for a measured GPU, which is documented there).

## What is not covered

- `@rullino/core/internal`, `@rullino/ml/internal` and `@rullino/node/internal`: plumbing for the other packages and the tests, unstable, outside semver. A symbol that others depend on moves to the root first (a minor version) and is then covered.
- Rendering details inside a tolerance: pixels may change within a filter's published tolerance between versions (a faster shader, a better rounding). A *look* may be re-tuned in a minor version only if its golden chart snapshot is rewritten deliberately and the changelog says so.
- The playground and the tools pages (apps, not libraries); the examples; model weights and their pinned revisions (they change with a minor version and the changelog says which).

## Deprecation

A deprecated export keeps working for **at least one minor version** and warns once (`console.warn` in development, a note in the changelog and the API reference) before it is removed in the next major version. A document field is deprecated the same way: still read, never written.

## Supported runtimes

- **Browsers**: the current and previous major version of Chrome, Edge, Safari and Firefox, with WebGPU where the browser has it and the CPU backend (worker threads, module workers) where it does not. Both are tested in CI (Chromium with WebGPU, Firefox and WebKit on the CPU path).
- **Node**: the active LTS and the maintenance LTS releases (22 and 24 in 2026). `@rullino/node` needs `webgpu` (Dawn, plus a Vulkan driver on Linux) for the GPU path and `sharp` for JPEG / WebP; without them it renders on the CPU in PNG.
- **Dropping a runtime** is a major version, announced one minor version before.

## Quality bars for 1.0

Not met today; each is checked by a test or a recorded measurement, not by a promise:

1. Parity numbers on real hardware from at least two GPU vendors in Chrome, Safari and Firefox ([#209](https://github.com/Stocastico/rullino/issues/209); done: RTX 40, Apple M1, an iPhone, an Arm Mali phone).
2. Performance and size budgets per package in CI (`size-budget.json`, `pnpm bench`), and a measured CPU path at 12 MP.
3. Every decoder fuzzed (PNG, JPEG, TIFF, EXR, Radiance, the Ultra HDR container: done for the first three at least; see `*.property.test.ts`).
4. The specification and its conformance suite complete for every node kind, parameter, mask kind and colour space ([#204](https://github.com/Stocastico/rullino/issues/204)).
5. An API audit of every root before 1.0 ([#200](https://github.com/Stocastico/rullino/issues/200)): each export is something we want to keep for years; the rest moves to `./internal`. First pass done on 2 Dec ([api-audit.md](./docs/design/api-audit.md): runtime exports counted, three moved; types and names still to do). The 0.x audit of the first roots is in [docs/dev/decisions.md](./docs/dev/decisions.md) ("Public API = the package root").
6. An accessibility audit of any editor UI we ship ([#195](https://github.com/Stocastico/rullino/issues/195)).
