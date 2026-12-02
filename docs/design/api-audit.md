# API audit of the package roots (first pass, 2 Dec 2026, #200)

Goal of [#200](https://github.com/Stocastico/rullino/issues/200): before 1.0, every export of a package root is something we want to keep for years; the rest moves to `./internal` (outside semver). This is the first pass, made with a script that counts, for each runtime export pinned in a package's `api.test.ts`, the files outside the package (other packages, apps, examples, docs, the README) that mention it. It finds candidates; a human decision keeps or moves each one. Types are not counted yet (second pass).

## Result

| Package | Runtime exports (before the moves) | Used outside the package | Not used outside | Moved to `./internal` |
|---|---|---|---|---|
| core | 87 | 76 | 11 | `blendMasked`, `validateMask` |
| filters | 56 | 56 | 0 | – |
| presets | 8 | 7 | 1 (`lookLut`) | – |
| ml | 10 | 8 | 2 | `DEPTH_SIDE` |
| node | 1 | 1 | 0 | – |
| web | 1 | 1 | 0 | – |
| konva | 2 | 2 | 0 | – |
| codecs | 28 | 15 | 13 | – |

(The count is of names pinned in each root's `api.test.ts`; the script was run before this note was written, which itself mentions the names.) (core also has an `./internal` subpath of about 80 names; ml has 7; they were never promises.)

## Decisions on what the script flagged

**Moved (this pass).** `blendMasked` and `validateMask` (core): CPU primitives of the mask blend and the mask parser, used only by core itself; whoever draws masks has `maskValue`, `maskImage`, `createRasterMask` and `resampleRaster`. `DEPTH_SIDE` (ml): the Depth Anything model's input side, a property of one pinned model that changes if the model does. 0.x allows the move; the changelog says so.

**Kept on purpose, although nothing else in the repository uses them.**
- core: `CHAIN_VERSION`, `EDIT_VERSION`, `NODE_KINDS` (what a reader of documents checks against), `MAX_IMAGE_SIDE`, `MAX_LUT_SIZE` (documented limits), `COLOR_SPACES` (the names `output.colorSpace` accepts, for a UI), `encodePng` / `encodeSrgb16` (the dependency-free encoders: a user-facing tool), `gainMapWeight` (part of the HDR gain-map set, documented in the changelog).
- presets: `lookLut` (the baked LUT of a look, in the README).
- ml: `ModelIntegrityError` (callers catch it).
- codecs: the 13 are the package's own surface (decoders, encoders, metadata); the repository uses them through `render`, outside users call them directly.

**Open for the second pass**
1. Types: every type a public signature mentions stays public; the others in the roots should be listed and trimmed the same way.
2. Names: `parseChain` / `serializeChain` write and read what is now a graph (`parseEdit` is the general reader); decide before 1.0 whether `serializeChain` gets a clearer alias and the old name a deprecation (needs a decision, not a script).
3. Option objects: check that every options bag has only fields we document (`createRenderer`'s `pool` is advanced and says so).
4. A script in CI (`api.test.ts` already pins the lists): fail when a new root export is not mentioned in a README, a guide or the changelog, so a new export is always a conscious one.
