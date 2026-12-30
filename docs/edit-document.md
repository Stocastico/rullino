# The edit document

A rullino edit is a piece of JSON: the steps to apply, optionally a frame for the picture (crop, turn, perspective) and how to export the result. The same document is previewed in the browser, replayed in a worker or on a server, stored next to a photo, put in a link, and sent between languages. This page is the reference for the format. For the ideas behind it, read [Concepts](./concepts.md); for the filters that go in `steps`, the [filter reference](./filters.md).

- Current version: **3** (a graph of named inputs and nodes, [below](#version-3-a-graph)); what `serializeChain` writes. Versions 1 and 2 (a list of `steps`, optionally with `geometry` and `output`: most of this page) are read forever and migrated.
- Machine-readable description: [`@rullino/core/edit.schema.json`](../packages/core/edit.schema.json) (JSON Schema 2020-12), for validating documents outside JavaScript. The schema covers the shape only; `parseChain` in `@rullino/core` is the authority, because it also knows the filters (ids, parameter ranges and types), that a perspective quad is convex and that a crop lies inside the frame.
- Documents are made by `serializeChain`, the playground (**Code** button, share links: a short link stores the document, never the photo, on rullino's [short-link service](https://github.com/Stocastico/rullino/tree/main/apps/short-links), the long one carries it in the URL) or by hand, and rendered by `applyEdit` or by a renderer (`@rullino/web`, `@rullino/node`, `@rullino/konva`).

## A complete document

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

Order of work: **geometry** (if present), then **steps** in order, then the **`longSide` shrink**, then encoding as `output` says. The document never contains pixels (apart from raster masks), so it is small enough for a URL.

## `steps`

An array, possibly empty (a document with no steps renders the framed, resized original). Each step:

| Field | Type | Meaning |
|---|---|---|
| `filter` | string | The filter's id: `exposure`, `gaussianBlur`, `applyLut`... All ids are in the [filter reference](./filters.md). Unknown ids are an error. |
| `params` | object | The parameters that differ from the defaults. Leave a parameter out to get its default. Unknown parameter names are an error. |
| `enabled` | `false` | Only present to switch a step off; the step stays in the document but is skipped. |
| `mask` | object | Restricts the step to part of the picture, see [Masks](#masks). |

```json
{
  "version": 2,
  "steps": [
    { "filter": "gaussianBlur", "params": { "sigma": 4 }, "mask": { "kind": "radial", "center": [0.5, 0.5], "radius": [0.35, 0.25], "feather": 0.4, "invert": true } },
    { "filter": "grain", "params": {}, "enabled": false }
  ]
}
```

### Parameter values

| Parameter type | JSON | Notes |
|---|---|---|
| number (`float`, `int`) | `0.3` | Out-of-range numbers are **clamped** to the parameter's range; `int` is rounded. `NaN` and strings are errors. |
| `bool` | `true` | |
| `enum` | `"square"` | One of the listed option names. |
| `color` | `[r, g, b]` | Straight sRGB, each channel in [0, 1] (what a colour picker shows). |
| `curve` | `[[0, 0], [0.3, 0.2], [1, 1]]` | 2 to 16 points `[x, y]` in [0, 1], x increasing. Sampled as a smooth monotone curve. |
| `kernel` | `[…25 numbers…]` | The 5×5 custom kernel, row by row. |
| `lut` | `{ "ref": "look:warm" }` | A 3D LUT **by name**: a table is too large for a document. The renderer resolves the name (the built-in looks are `look:<id>`; pass `resolveLut` for your own). |
| `image` | `{ "ref": "depth:1" }` | An image **by name**, like a LUT: the fill of *Remove object*, the depth map of *Lens blur*. There are no built-in ones: keep the pixels next to the document and pass `resolveImage`. |

Lengths in pixels (blur `sigma`, grain `size`, ...) are always given **for the full-resolution original**. A renderer working on a smaller copy passes `scale` (for example `0.25`) and the lengths follow, so a preview looks like the export.

```json
{
  "version": 2,
  "steps": [
    { "filter": "curves", "params": { "rgb": [[0, 0], [0.25, 0.18], [0.75, 0.84], [1, 1]] } },
    { "filter": "applyLut", "params": { "look": { "ref": "look:tealOrange" }, "intensity": 0.7 } },
    { "filter": "whiteBalance", "params": {} }
  ]
}
```

## Masks

`mask` makes a step act on part of the image: the result is `mix(before, after, mask)`, so a masked blur blurs only where the mask is 1 and fades out where it falls to 0. All coordinates are **normalised** to the image (0 to 1 across the width and the height), so a mask means the same thing at every resolution. Distances (a radius, the length of a gradient) are measured in units of the image's **longer side**, so a circle stays a circle on a portrait photo.

Every kind accepts `invert` (swap inside and outside) and `opacity` (multiplies the mask, 0 to 1).

| `kind` | Fields | Shape |
|---|---|---|
| `linear` | `from`, `to` (`[x, y]`) | 0 at `from`, 1 at `to`, a smooth blend between, constant beyond. `from` and `to` must differ. |
| `radial` | `center`, `radius` (`[rx, ry]`, > 0), `feather` (0 to 1) | 1 inside an ellipse, 0 outside; `feather` is the fraction of the radius over which it fades (0 is a hard edge). |
| `raster` | `width`, `height`, `data` | Any shape you can draw: `data` is `width × height` bytes of coverage (0 to 255), row by row, **base64**. Sampled with bilinear interpolation at any image size. |

```json
{
  "version": 2,
  "steps": [
    { "filter": "exposure", "params": { "ev": 0.8 }, "mask": { "kind": "linear", "from": [0.5, 0], "to": [0.5, 0.6] } },
    { "filter": "saturation", "params": { "amount": 0.4 }, "mask": { "kind": "raster", "width": 2, "height": 2, "data": "AP8A/w==", "opacity": 0.8 } }
  ]
}
```

Filters that need to know *where* they act (*Remove (inpaint)*) require a mask and fail without one; the rest ignore the question.

## `geometry`

The frame put on the photo **before** the steps (as Lightroom does): the steps then see the straightened, cropped picture, and masks refer to it. Optional; leave it out for the untouched photo.

| Field | Type | Meaning |
|---|---|---|
| `rotate` | `0`, `90`, `180`, `270` | Quarter turns, clockwise. |
| `flipH`, `flipV` | boolean | Mirror left-right / top-bottom, applied with `rotate` (together: the orientation). |
| `perspective` | four `[x, y]` | Optional. Top-left, top-right, bottom-right, bottom-left, normalised to the oriented picture; these points become the corners of the frame (keystone correction). The quad must be convex. |
| `straighten` | number, −45 to 45 | Degrees, positive turns the content clockwise about the centre. |
| `crop` | `{ x, y, width, height }` | The rectangle that is kept, normalised to the oriented frame; non-empty and inside [0, 1]². |

```json
{
  "version": 2,
  "steps": [{ "filter": "contrast", "params": { "amount": 0.2 } }],
  "geometry": {
    "rotate": 90,
    "flipH": false,
    "flipV": false,
    "straighten": -1.5,
    "crop": { "x": 0.1, "y": 0.05, "width": 0.8, "height": 0.9 }
  }
}
```

All the parts compose into one transform and one resampling (bilinear, in linear light). Areas the transform brings in from outside the photo are transparent, so crop them away or flatten them with `output.background`.

## `output`

How to encode the result. Everything is optional; unknown keys are rejected so a typo does not pass silently.

| Field | Values | Meaning |
|---|---|---|
| `format` | `"png"` (default), `"jpeg"`, `"webp"` | |
| `quality` | 0 to 1 | JPEG / WebP quality; the encoder's default if left out. |
| `bitDepth` | `8` (default), `16` | 16-bit PNG only: keeps the precision of the float16 pipeline. |
| `background` | `[r, g, b]` in [0, 1] | Flatten transparency onto this sRGB colour, composited in linear light. JPEG has no alpha and defaults to white. |
| `longSide` | integer ≥ 1 | Shrink so the longer side is at most this many pixels (never enlarges). Done after the steps, in linear light, so pixel-sized parameters keep their full-resolution meaning. |
| `metadata` | `"keep"` (default), `"strip"`, `{ "strip": ["gps", "personal"] }` | What the export keeps of the source file's EXIF, XMP, IPTC and ICC when a renderer renders from a file. `"keep"` keeps everything, GPS included; `"strip"` keeps only the colour profile (it says how to read the pixels); `{ "strip": [...] }` removes GPS coordinates and / or the fields that name or identify a person or a device (artist, creator, owner, serial numbers, comments). Whatever is kept is made true of the export: orientation 1 (the pixels are already upright), the export's size, no thumbnail (it would show the unedited original). |
| `embedEdit` | `true` (default), `false` | Embed this document in the exported file as XMP (`rullino:edit`), so the file carries its own recipe; never with `"metadata": "strip"`. A document over about 64 KB (large raster masks) does not fit in a JPEG's XMP and is left out. |
| `colorSpace` | `"srgb"` (default), `"display-p3"`, `"adobe-rgb"`, `"rec2020"` | The primaries and transfer function of the samples written; `render()` embeds the matching ICC profile. `apply()` and `encodeImage()` are not affected (they write no profile, and `encodeImage` refuses a space other than sRGB). |
| `gamut` | `"map"`, `"clip"` | Colours the output space cannot hold: `"clip"` clamps each channel (what rullino always did for sRGB), `"map"` reduces chroma at constant lightness and hue in OKLCh (CSS Color 4). Default `"map"` when `colorSpace` is not sRGB or the source file had a wide-gamut profile, else `"clip"`: an sRGB document on an sRGB photo writes exactly what it always wrote. |
| `hdr` | `"gain-map"` | JPEG only. The result is HDR light (values above 1 are kept through the steps): write it as an **Ultra HDR** file, an SDR picture with its highlights rolled off plus a gain map (ISO 21496-1 and Adobe's `hdrgm` metadata) that an HDR-capable viewer uses to show the full range and any other one ignores. For an input that is an Ultra HDR file, the renderer also starts from its HDR rendition (SDR picture and gain map combined) instead of the SDR picture. Without `hdr`, an Ultra HDR input is read as its plain SDR JPEG, as before. |

```json
{
  "version": 2,
  "steps": [{ "filter": "unsharpMask", "params": { "amount": 0.6 } }],
  "output": { "format": "png", "bitDepth": 16, "background": [1, 1, 1], "longSide": 4096, "metadata": { "strip": ["gps"] } }
}
```

`output` describes *export*. Interactive previews (`@rullino/konva`'s `set`, a slider-driven canvas) ignore `longSide` and render at the size they show.

## Version 3: a graph

A version 3 document names its **inputs** (the images it needs) and lists **nodes**, each reading inputs or other nodes: a version 2 document is the special case of one input and one node. It is what you write when two images or two chains have to meet: a grade at partial strength, a selective black and white, a resize followed by output sharpening, the before and after of a look in one render.

```json graph
{
  "version": 3,
  "inputs": { "photo": {} },
  "nodes": [
    { "id": "out", "kind": "mix", "from": ["colour", "mono"], "amount": 0.6 },
    { "id": "mono", "from": "colour", "steps": [{ "filter": "grayscale", "params": {} }] },
    { "id": "colour", "from": "photo", "steps": [{ "filter": "exposure", "params": { "ev": 0.3 } }] }
  ],
  "output": { "node": "out", "format": "jpeg", "quality": 0.9 }
}
```

- **`inputs`**: names (`[a-z][a-z0-9-]*`) with an object for future hints (`{}` today). A renderer is given one image per input: a single image for a document with one input, otherwise a record by name.
- **`nodes`**: each has an `id` (same rules, one namespace with the inputs, no duplicates), a `kind` (default `chain`) and `from` (a name, or a list of two for `mix`), which may name **any node in the list, in any order**: the renderer sorts them (ties in list order), says so by name when they form a cycle, and does not render nodes the output does not need.
- **`output`**: what version 2 has, plus `node`, the node to render (default: the last one).

| `kind` | `from` | Fields | Result |
|---|---|---|---|
| `chain` (default) | one | `steps`, `geometry` | Exactly what a version 2 document does: the frame, then the steps (masks included). |
| `mix` | two | `amount` (0 to 1, default 0.5), `mask` (optional) | `a + (b − a) · amount · mask`, in linear premultiplied light. The two inputs must have the same size; resize one first otherwise. |
| `resize` | one | `longSide` (whole pixels) or `scale` (0 to 1) | Linear-light area downscale (what `output.longSide` does), never enlarges. Steps can follow it in another node, so sharpening for screens comes after the resize. |

```json graph
{
  "version": 3,
  "inputs": { "main": {} },
  "nodes": [
    { "id": "small", "kind": "resize", "from": "main", "longSide": 1600 },
    { "id": "web", "from": "small", "steps": [{ "filter": "unsharpMask", "params": { "amount": 0.5, "sigma": 0.6 } }] }
  ],
  "output": { "node": "web", "format": "webp", "quality": 0.85 }
}
```

Lengths in pixels (`sigma` above) are pixels of the image the node reads: after the resize, of the 1600 px picture. Version 3 documents are checked by `parseEdit`, which reads every version; `parseChain` reads the ones that are a single chain on a single input. [`spec/`](../spec/README.md) has the conformance suite: documents that must be accepted or refused, and documents with their expected pixels.

## Templates: variables

A version 3 document can say which values are meant to change. `variables` names them, with a type and limits; a use is the object `{ "$var": "name" }` in place of a value (a step's param, a mask's field, `amount`, `longSide`, `scale`, `output.quality`; never an id, a `filter`, a `kind` or a `from`).

```json graph
{
  "version": 3,
  "variables": {
    "strength": { "type": "number", "min": -3, "max": 3, "default": 0.5, "label": "Exposure" },
    "width": { "type": "number", "min": 16, "integer": true, "default": 1600, "label": "Long side" }
  },
  "inputs": { "photo": {} },
  "nodes": [
    { "id": "grade", "from": "photo", "steps": [{ "filter": "exposure", "params": { "ev": { "$var": "strength" } } }] },
    { "id": "web", "kind": "resize", "from": "grade", "longSide": { "$var": "width" } }
  ],
  "output": { "node": "web", "format": "jpeg" }
}
```

Types: `number` (`min`, `max`, `integer`), `boolean`, `enum` (`options`, strings) and `colour` (`[r, g, b]` in 0 to 1). A variable name follows the rules of an input's and must not be one. `parseEdit` renders a template with its defaults, so every tool opens one; `resolveTemplate(doc, { strength: 1 })` returns the plain document for other values and says which variable is unknown, missing or out of range. `describeTemplate(doc)` lists the variables (for a form) and the ones nothing uses. Values are never interpolated into text: a string `"$var"` is just a string.

From a shell: `rullino render --edit template.json --set strength=1 photos/`, or `--rows data.csv` for one output per row (the first line names the columns; a column is a variable, or the document's input to name the photo; the `output` column, or `--name-column`, names the file). The whole file is checked before the first photo is read. `rullino validate template.json --set strength=9` checks values without rendering.

## Errors

`parseEdit` and `parseChain` (and so every renderer) validate a whole document before rendering anything, and say which node, step and parameter is wrong. Everything wrong with a document is thrown as a `ParseError` (exported by `@rullino/core`), so an application can tell a bad document (show the message to whoever wrote it) from a failure of rullino itself (any other error: a bug, please report it). Property tests feed the parsers random and mangled documents to keep it that way.

From a shell, `npx rullino validate edit.json other.json` runs the same check without a photo or a GPU: `edit.json: ok`, or the message below for each file that fails (exit code 1 if any does). It also reads files that are not JSON or not a document. Numbers outside a parameter's range are clamped, not errors, so they pass.

```text
chain step 1: unknown filter "exposur"
chain step 0 (exposure): unknown parameter "stops"
chain step 2 (gaussianBlur): parameter "sigma" (float): invalid value "big"
node "small" (resize): needs longSide or scale
mask (radial): radius must be > 0
geometry: crop must be a non-empty rectangle inside [0, 1]²
output: bitDepth 16 needs format png
edit: unsupported version 4
```

Treat documents from users as untrusted input and render them with a limit on image size and a timeout, like any file you decode: a document cannot run code, but a large raster mask or a very large `sigma` is real work.

## Versioning

The `version` field is the format, not the library. **Version 3** (named inputs and a graph of nodes, so that two images or two chains can meet: see the [design](./design/edit-document-v3.md)) came in 0.8: `parseEdit` reads it, `applyEdit` renders it (pass a record of images by input name), and so do `@rullino/web`, `@rullino/node` and the `rullino` command for documents with one input. `serializeChain` writes version 3 (one input `main`, one chain node `edit`, the shape `migrateEdit` gives a version 2 document); version 2, described above, is shorter to write by hand and is read forever. A new library version reads every older document; writing always produces the current one. `migrateChain` lifts old documents explicitly (version 1 → 2 is a copy with `version: 2`). While rullino is 0.x the format may still change between minor versions, with a migration and a note in the [changelog](../CHANGELOG.md); a document you keep for years should be stored with the library version that wrote it.
