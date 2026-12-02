# @rullino/editor

> **Status: first slice (2 Dec 2026, #195), not published yet.** The element works and is tested in Chromium; masks, geometry, a film strip, compare and the audits listed below are still to come, and the package is not in the release lists until the maintainer decides to publish it.

`<rullino-editor>`: a framework-free custom element that edits an image with a [rullino](https://github.com/Stocastico/rullino) edit document. An inspector generated from the filters' schemas, a live preview (WebGPU, or the CPU in a worker), and two events: `change` with the edit document, `export` with the encoded picture. The same document renders on the server with `@rullino/node`.

```ts
import { defineRullinoEditor } from '@rullino/editor';

defineRullinoEditor(); // registers <rullino-editor>; pass another tag name if you like

const editor = document.createElement('rullino-editor');
document.body.append(editor);
editor.image = await createImageBitmap(await (await fetch('/photo.jpg')).blob()); // ImageData, ImageBitmap or Blob
editor.document = { version: 2, steps: [{ filter: 'exposure', params: { ev: 0.4 } }] }; // optional: start from an edit
editor.addEventListener('change', (e) => localStorage.setItem('edit', JSON.stringify((e as CustomEvent).detail.document)));
editor.addEventListener('export', (e) => console.log((e as CustomEvent).detail.blob)); // PNG unless the document's output says otherwise
```

Or in HTML: `<rullino-editor src="/photo.jpg"></rullino-editor>`.

| | |
|---|---|
| `image` | The picture (`ImageData`, `ImageBitmap` or `Blob`); the preview is drawn at up to 960 px, the export at full size. |
| `document` | The edit document: reading gives version 3 (one chain), writing takes any version that is one chain, and throws a `ParseError` for a bad one, leaving the current edit alone. Geometry and `output` in a document are kept and written back. |
| `strings` | Replaces the interface's texts (`{ addEffect: 'Aggiungi un effetto' }`); anything left out stays English. |
| `whenRendered()` | A promise that resolves when the preview shows the latest state. |
| `change`, `export` | Events (`detail.document`, `detail.blob`); they bubble and cross the shadow boundary. |

**Styling**: CSS custom properties (`--rullino-font`, `--rullino-text`, `--rullino-bg`, `--rullino-accent`, `--rullino-accent-text`, `--rullino-border`, `--rullino-control`, `--rullino-canvas`, `--rullino-muted`, `--rullino-radius`, `--rullino-gap`; it follows `prefers-color-scheme` by default) and `::part()` names: `root`, `preview`, `inspector`, `add`, `steps`, `step`, `move`, `remove`, `export`, `status`.

**Accessibility**: every control has a label, the buttons and the menu carry accessible names, the status line is a polite live region, and focus is visible. Not yet audited with axe or by hand.

**Not yet**: parameters that need a richer widget (curves, kernels, LUTs, colours, images) are left out of the inspector; masks, geometry editing, the film strip, compare, undo, wrappers for React / Vue / Svelte / Konva (the element works in all of them as it is), and the axe and manual audits the issue asks for.

The state lives in `model.ts` (exported: `addStep`, `setParam`, `moveStep`, `toDocument`, `fromDocument`, `controlsFor`…), which has no DOM, so another UI can reuse it.

## License

MIT.
