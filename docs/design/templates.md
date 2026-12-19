# RFC: templates — variables in an edit document, `--set` and `--rows`

> **Status: accepted (19 Dec 2026), built**, issue [#190](https://github.com/Stocastico/rullino/issues/190). The maintainer accepted every proposal of §7. Deviations found while building: `renderer.render` takes one image, so `--set` binds variables only (a row column named like the document's one input gives the photo's path), and an output is named `<name>` when the row names its photo or one photo is given, else `<photo>-<name>`, and `<photo>-<row number>` with no name.

## 1. Problem

One edit document is one look on one photo. Two jobs repeat the same document with something changed: a batch where each photo gets its own strength or tint (a client's colour, a per-shot exposure from a spreadsheet), and a reusable recipe whose few knobs are the point (a product shot with a background colour, a watermark with an opacity, a polaroid frame with its border width). Today both mean editing JSON by hand or generating it with a script. The format should say which values are meant to change, with their types and limits, so that a tool can ask for them (a form, `--set`, a CSV column) and refuse a wrong one before rendering.

## 2. Goals and non-goals

Goals:

- **A document with variables is still a document**: one JSON, valid v3, renders with the variables' defaults.
- **Typed and checked**: a variable has a type and limits; a wrong value fails before any pixel is touched, naming the variable.
- **Substitution before everything else**: a template plus values becomes an ordinary v3 document with no variables. The parsers, the executors, the GPU and CPU backends, the schemas of the filters and the conformance suite of that document stay exactly as they are.
- **The CLI does batches**: `--set name=value` and `--rows data.csv`, one output per row.

Non-goals (now): text variables and anything that draws text (no text layers exist: #188), expressions or arithmetic (`{ "$var": "a" }` only, never `a * 2`), conditionals and loops, images chosen by variable (inputs already are named images, §4), a template gallery (#197, which will use this).

## 3. The shape

```json
{
  "version": 3,
  "variables": {
    "warmth": { "type": "number", "min": -1, "max": 1, "default": 0.2, "label": "Warmth" },
    "frame":  { "type": "colour", "default": [1, 1, 1], "label": "Frame colour" },
    "style":  { "type": "enum", "options": ["soft", "hard"], "default": "soft" },
    "width":  { "type": "number", "min": 0, "default": 2048, "label": "Long side" }
  },
  "inputs": { "photo": {} },
  "nodes": [
    { "id": "grade", "from": "photo", "steps": [{ "filter": "whiteBalance", "params": { "temperature": { "$var": "warmth" } } }] },
    { "id": "small", "kind": "resize", "from": "grade", "longSide": { "$var": "width" } }
  ],
  "output": { "node": "small", "format": "jpeg" }
}
```

- **`variables`**: an object, names `[a-z][a-z0-9-]*`, a separate namespace from inputs and nodes (a variable and an input may share a name; the CLI resolves that in §5). Each has a `type`, an optional `default`, an optional `label` and `description` (shown by forms), and limits by type:

| `type` | Value | Limits |
|---|---|---|
| `number` | a finite number | `min`, `max`, `integer` (bool) |
| `boolean` | `true` / `false` | none |
| `enum` | one of `options` (strings) | `options`, required |
| `colour` | `[r, g, b]` straight sRGB in 0..1, as the `color` filter param | none |

- **A use** is the object `{ "$var": "name" }` in place of a *value* anywhere in the document: a step's param, a mask's field, `amount`, `longSide`, `scale`, an `output` field (`quality`). Never in place of a key, an id, a `filter`, a `kind` or a `from`. A string `"$var"` that is not that object is just a string: values are never interpolated into text, which is how the schema can check types.
- **Several uses of one variable** are allowed (one knob driving a vignette and a grain).
- A variable that nothing uses is a parse warning (like an unused node), because it is a typo waiting to happen.

## 4. Images are inputs, not variables

A template that needs a second picture (a watermark, a texture) already says so with a second input, and the renderer binds one image per input by name. Adding `type: "image"` variables would be a second way to say the same thing. So `--set logo=logo.png` binds the input `logo` when the document has an input of that name (and no variable of that name; if both exist the document is ambiguous and `parseEdit` rejects it, §6).

## 5. Resolving: one pure function

```ts
resolveTemplate(doc, values?: Record<string, unknown>): EditDocument   // a v3 document without `variables`
```

1. Each variable takes `values[name]`, else its `default`; neither is an error: `variable "warmth" has no value and no default`.
2. The value is checked against the type and limits (`variable "warmth": 1.5 is above the maximum 1`); `integer` and enum membership too. Unknown names in `values` are an error that lists the known ones.
3. Every `{ "$var" }` is replaced by the value, in place; the `variables` key is removed. A use of an unknown variable fails at its path (`nodes[0].steps[0].params.temperature: no variable "warmht" (known: warmth, frame, style, width)`).
4. The result goes to `parseEdit` as any document does, so the filter's own schema decides whether the value is valid *there* (a number outside a param's range is clamped by the parser, as always: a variable's `min` / `max` are a tighter, earlier contract, not a replacement).

`parseEdit` on a document with variables resolves with the defaults, so a template renders anywhere a document does; it is what the playground, the editor element and old callers see. The result is deterministic: the same template and values give the same document, byte for byte after `JSON.stringify` with sorted keys, which is what makes batches reproducible and the conformance cases possible.

## 6. Parsing and the schema

- Additive to v3: `variables` is one more optional top-level key, and a `$var` object is accepted where a value is. No version bump: a reader that predates it rejects the unknown key by name, which 0.x allows (the changelog says so).
- `edit.schema.json` gets `variables`, and the value positions accept `{ "$var": string }` besides their type. A JSON Schema cannot check that the variable exists or that the value fits the place; `resolveTemplate` is the authority, as `parseChain` is for filter ids today.
- Rejected with names: a variable and an input with the same name used by `--set` (ambiguous), a `$var` in a key position, a `default` that violates its own limits, `min` above `max`, an enum with no options or duplicates.

## 7. The command line

```sh
rullino render --edit card.json --set warmth=0.4 --set frame=1,0.9,0.8 photos/ -o out/
rullino render --edit card.json --rows shots.csv -o out/
```

- **`--set name=value`**, repeatable. A number, `true` / `false`, an enum option or `r,g,b` for a colour, parsed by the variable's type; `name=file` for an input (§4). Values apply to every photo of the run.
- **`--rows data.csv`**: the first line names the columns; each following line is one render. A column named after a variable or an input sets it, `--set` values are the defaults the row overrides, and a column named `output` (or `--name-column <column>`) names the output file (without extension; the format sets it). Without one, outputs are `<photo>-<row number>`. A column that matches nothing is an error that lists the known names. The reader is our own and small: RFC 4180 (quoted fields, doubled quotes, CRLF or LF), UTF-8, no dependency.
- **Photos and rows**: positional photos bind to the document's *single* input as today (or to `--input name` when there are several); with `--rows`, every photo is rendered once per row, and a column bound to the input (`photo`) replaces the positional list (one output per row, the photo named in the row). Both at once is an error (`give the photos on the command line or in the rows, not both`).
- Sidecars (`<photo>.rullino.json`) may be templates; their values come from the same `--set` / row, so a folder of sidecars and one CSV work together.
- `validate` resolves with defaults and reports a variable's problems with its name; `validate --set …` checks values without rendering. `watch` takes `--set` (rows make no sense there).
- `@rullino/mcp` gets `set` (an object) and `rows` (a path) on `render` for free by mapping onto these flags.

## 8. Where the code goes

`resolveTemplate` and the variable types in `@rullino/core` (next to `parseEdit`, in the package root: it is the public contract), the CSV reader and the flags in `@rullino/node`'s CLI (its budget grows; measured apart as `node-cli`), the form generator in `@rullino/editor` and the playground later (the same `controlsFor` idea, over variables). The conformance suite gets parse cases (every error above) and render cases (a template with two value sets whose results equal the hand-written documents).

## 9. Tests (red first)

Unit: every error message of §5 and §6; defaults; limits at the edges; the colour and enum types; unused variables; a `$var` that is just a string; resolving twice is the same as once; `resolveTemplate(doc)` of a document without variables is the identity (golden over the repository's documents). Property: a mangled template returns a document or a `ParseError`, never a `TypeError` (the `parse.property.test.ts` pattern). CLI: `--set` of each type, a CSV with quotes and CRLF, the name column, the row / photo conflicts, the ambiguous name, exit codes. Mutants: ignore `min`, swap two columns, resolve before checking the type.

## 10. Questions for the maintainer

1. **Types**: are `number`, `boolean`, `enum` and `colour` enough for 0.10, with text added together with text layers (#188)? (Proposal: yes.)
2. **No version bump** for an additive key, relying on old readers rejecting it by name? Or `version: 3` documents with `variables` only after a `3.1`? (Proposal: no bump; 0.x.)
3. **`parseEdit` resolves with defaults** (a template always renders) versus refusing a document with variables unless values are given. (Proposal: resolve, so every existing tool opens a template.)
4. **A variable and an input of the same name**: reject at parse (proposal) or let `--set` decide by the type of value (a path versus a number)?
5. **CSV only**, or also JSON Lines for `--rows`? (Proposal: CSV now; JSON Lines is a few lines more and can come when asked.)
6. **Shipping the gallery templates** (watermark, Open Graph card, polaroid frame) waits for overlay / text nodes: only the product shot on a solid colour and the collage need nothing new. Start with a "grade with a strength knob" and a "frame" template to prove the format?
