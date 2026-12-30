# @rullino/editor

> **Status: usable, still 0.x (#195).** Tested in Chromium, audited with axe in CI; what is missing is listed under *Not yet*. Expect the API to change between 0.x versions.

`<rullino-editor>`: a framework-free custom element that edits an image with a [rullino](https://github.com/Stocastico/rullino) edit document. An inspector generated from the filters' schemas (sliders, switches, menus, colours, curves, kernels, looks and LUT files), crop, rotation, perspective and masks edited on the picture (gradients, brush, shapes, wand), an optional film strip and histogram, zoom, undo, compare and a split view, a live preview (WebGPU, or the CPU in a worker), and two events: `change` with the edit document, `export` with the encoded picture. The same document renders on the server with `@rullino/node`.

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
| `image` | The picture (`ImageData`, `ImageBitmap` or `Blob`); the preview is drawn at up to 960 px (2048 px while it is enlarged), the export at full size. |
| `document` | The edit document: reading gives version 3 (one chain), writing takes any version that is one chain, and throws a `ParseError` for a bad one, leaving the current edit alone. Whatever the inspector does not show (`output`) is kept and written back. Setting it starts a new undo history. |
| `strings` | Replaces the interface's texts (`{ addEffect: 'Aggiungi un effetto' }`); anything left out stays English. The filters' own texts are in `filters` and `categories`: `{ filters: { exposure: { label: 'Esposizione', params: { ev: { label: 'EV', description: '…' } } } } }` (`options` for menus, `groups` for folded params). |
| `film-strip` | An attribute (none by default: it renders the edit once per step): a strip under the picture with a frame per step, showing the picture after it, to reorder by dragging or Alt+arrows and to show the picture up to a step. |
| `histogram` | An attribute: the histogram of the picture shown, above the controls. |
| `addLut(name, lut)`, `luts` | LUTs documents may name besides the looks. The *LUT* filter also takes `.cube`, `.3dl` and HaldCLUT files, which join `luts` as `lut:<title>`. **A document holds the name, not the table**: keep the tables of `luts` and give them to whoever renders it (`resolveLut` of `@rullino/web` and `@rullino/node`). |
| `selectObject` | A function that finds the object at some points; once set, brush masks offer an *Object* tool (see below). |
| `fillArea`, `estimateDepth` | Functions that compute an image; once set, the menu offers *Remove object* and *Lens blur* (see below). |
| `addImage(name, image)`, `images` | Images documents may name: those you add before opening a document that uses them, and the fills and depth maps computed here (`fill:…`, `depth:…`). As for LUTs, **a document holds the name, not the pixels**: keep those of `images` that it names and give them to whoever renders it (`resolveImage`). |
| `whenRendered()` | A promise that resolves when the preview shows the latest state. |
| `undo()`, `redo()` | What the buttons and Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y do. One drag is one step. |
| `change`, `export` | Events (`detail.document`, `detail.blob`); they bubble and cross the shadow boundary. `change` fires while a slider or a handle moves, and once per brush stroke; not when the page sets `document`. |

**Styling**: CSS custom properties (`--rullino-font`, `--rullino-text`, `--rullino-bg`, `--rullino-accent`, `--rullino-accent-text`, `--rullino-border`, `--rullino-control`, `--rullino-canvas`, `--rullino-muted`, `--rullino-radius`, `--rullino-gap`; it follows `prefers-color-scheme` by default) and `::part()` names: `root`, `stage`, `preview`, `inspector`, `toolbar`, `undo`, `redo`, `compare`, `split`, `zoom`, `histogram`, `viewport`, `geometry`, `selection`, `strip`, `add`, `steps`, `step`, `mask`, `move`, `remove`, `export`, `status`.

**Accessibility**: every control has a label, the status line is a polite live region, focus is visible and stays where it was when the panels change, and the handles on the picture and the curve points move with the arrow keys (Shift for bigger steps). CI runs axe on the element with every kind of control on screen, light and dark. On the picture itself (Tab reaches it), `+`, `-` and `0` zoom and the arrows move it; Space with a drag, the wheel or two fingers do so with a pointer. The split view's line is a slider. The brush, shapes, wand and object tools need a pointer. A manual audit with screen readers has not been done.

**Selecting objects** needs a model, which the element does not carry; with SAM from `@rullino/ml`:

```ts
import type { RullinoEditor } from '@rullino/editor';
import type { SamEmbedding, SamSegmenter } from '@rullino/ml';

function selectObjects(editor: RullinoEditor, sam: SamSegmenter) { // from createSamSegmenter
  const seen = new WeakMap<object, Promise<SamEmbedding>>(); // the slow part, once per picture: the element passes the same `image` while the framing is the same
  editor.selectObject = async ({ image, base, points }) => {
    if (!seen.has(image)) seen.set(image, sam.encode(image));
    const { mask } = await sam.segment(await seen.get(image)!, points, base.width, base.height);
    return { ...base, data: base.data.map((v, i) => Math.max(v, mask.data[i]!)) }; // added to what was selected before
  };
}
```

**Removing objects and estimating depth** need models too:

```ts
import type { RullinoEditor } from '@rullino/editor';
import { growMask, type DepthEstimator, type Inpainter } from '@rullino/ml';

function addModels(editor: RullinoEditor, migan: Inpainter, depthAnything: DepthEstimator) { // from createMiganInpainter, createDepthEstimator
  editor.fillArea = async ({ image, hole }) => {
    const grown = growMask(hole, 3); // an object's soft edge would stay as an outline
    return { filled: await migan.inpaint(image, grown), hole: grown };
  };
  editor.estimateDepth = ({ image }) => depthAnything.estimate(image);
}
```

Both see the original as it is framed at that moment (at most 1024 px): crop and turn the picture first, or press the button again afterwards.

**A selection for several steps**: select an area once in *Selection*, then choose *The selection* in the mask menu of each step that should act there. A document has no shared masks, so it repeats the mask in each step; when the element opens a document, the mask that two or more steps have in common is the selection again.

**In a framework**: it is a plain custom element, so set `image` and `document` as properties and listen to its events.

```tsx
// React 18 or 19; call defineRullinoEditor() once, in the browser (not while rendering on a server)
function Editor({ photo, onChange }: { photo: Blob; onChange: (document: unknown) => void }) {
  const ref = useRef<RullinoEditor>(null);
  useEffect(() => { ref.current!.image = photo; }, [photo]);
  useEffect(() => {
    const node = ref.current!;
    const changed = (e: Event) => onChange((e as CustomEvent).detail.document);
    node.addEventListener('change', changed);
    return () => node.removeEventListener('change', changed);
  }, [onChange]);
  return createElement('rullino-editor', { ref });
}
```

```vue
<!-- Vue 3, with compilerOptions.isCustomElement: (tag) => tag === 'rullino-editor' -->
<rullino-editor :image.prop="photo" @change="(e) => save(e.detail.document)" />
```

```svelte
<!-- Svelte 5: properties and on* listeners go straight to a custom element -->
<rullino-editor image={photo} onchange={(e) => save(e.detail.document)}></rullino-editor>
```

With **Konva**, let the element edit and `@rullino/konva` show the result on the stage:

```ts
import { attachEdit } from '@rullino/konva';
import type { RullinoEditor } from '@rullino/editor';

async function editNode(editor: RullinoEditor, node: Parameters<typeof attachEdit>[0]) { // a Konva.Image
  const shown = await attachEdit(node);
  editor.addEventListener('change', (e) => void shown.set((e as CustomEvent).detail.document));
}
```

**Not yet**: the playground uses the element's widgets, not the element itself.

The state lives in `model.ts` (exported: `addStep`, `setParam`, `setMask`, `setGeometry`, `moveStep`, `toDocument`, `fromDocument`, `controlsFor`…), which has no DOM, so another UI can reuse it.

## License

MIT.
