# rullino edit document: specification and conformance suite

**Status: draft, started 1 Dec 2026 (#204, part of the road to 1.0, #173).** The format is described today by [docs/edit-document.md](../docs/edit-document.md) (versions 1 and 2) and the [version 3 design](../docs/design/edit-document-v3.md); the CPU reference of every filter and node (`packages/*/src`) is the normative definition of the maths, and [docs/filters.md](../docs/filters.md) and [docs/parity.md](../docs/parity.md) are generated from the schemas and tolerances. What this folder adds is the part a *second implementation* needs to check itself: a conformance suite.

Licence: the text is meant to be **CC BY 4.0**, the suite's documents, references and runner **MIT** (see [LICENSE](./LICENSE)).

## Conformance suite (`conformance/`)

`manifest.json` lists every case; paths are relative to it.

- **`parse`**: documents that must be accepted (`"result": "valid"`) or refused (`"invalid"`, with a fragment of the message: `"error"`). An implementation must refuse the same documents; the wording only has to *contain* the fragment's idea, which in our runner is an exact substring. Numbers outside a parameter's range are not errors (they are clamped), and one of the cases says so.
- **Templates** (`variables`, `{ "$var": name }`, [RFC](../docs/design/templates.md)) are part of the parse and render cases: a template is read with its defaults, and refused when a use names no variable, a default is outside its limits, or a variable is named like an input.
- **`render`**: a document, the input images it reads (by name, see `inputs`), a reference image (`references/*.png`, 16-bit sRGB, straight alpha) and a tolerance. The inputs are defined by the formulas in the manifest, so no input image needs shipping: 8-bit sRGB RGBA, decoded to linear light by the sRGB curve. A result passes when, per channel and on encoded values in [0, 1], `|result − reference| ≤ abs + rel · |reference|`.
- The references were written by rullino's CPU references (`RULLINO_WRITE_CONFORMANCE=1 npx vitest run packages/node/src/conformance.test.ts` rewrites them, for a deliberate change only). They are normative only as far as the CPU references are: when the two disagree about the maths, the specification text (when it exists) decides.

Our own runner is [`packages/node/src/conformance.test.ts`](../packages/node/src/conformance.test.ts): it runs every case through `parseEdit` and `applyEdit` (the CPU references) and through the Node renderer (Dawn when there is a GPU, else the CPU). The browser renderer is covered by `pnpm test:browser`'s own parity tests; running this suite on it is a follow-up.

## What is not here yet

The specification text itself (every node kind, parameter, mask kind, colour space with exact maths), 16-bit / HDR reference outputs, cases for the metadata, colour-space and gain-map options of `output`, and the versioning policy (spec 1.0 ≠ package 1.0). They follow the 0.9 work and the API audit (#200).
