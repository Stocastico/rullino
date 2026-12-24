# @rullino/editor

> **Status: usable, still 0.x (#195).** Tested in Chromium, audited with axe in CI; what is missing is listed under *Not yet*. Expect the API to change between 0.x versions.

`<rullino-editor>`: a framework-free custom element that edits an image with a [rullino](https://github.com/Stocastico/rullino) edit document. An inspector generated from the filters' schemas (sliders, switches, menus, colours, curves, kernels, looks), crop, rotation and masks edited on the picture, undo and compare, a live preview (WebGPU, or the CPU in a worker), and two events: `change` with the edit document, `export` with the encoded picture. The same document renders on the server with `@rullino/node`.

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
| `document` | The edit document: reading gives version 3 (one chain), writing takes any version that is one chain, and throws a `ParseError` for a bad one, leaving the current edit alone. Whatever the inspector does not show (`output`, perspective) is kept and written back. Setting it starts a new undo history. |
| `strings` | Replaces the interface's texts (`{ addEffect: 'Aggiungi un effetto' }`); anything left out stays English. |
| `whenRendered()` | A promise that resolves when the preview shows the latest state. |
| `undo()`, `redo()` | What the buttons and Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y do. One drag is one step. |
| `change`, `export` | Events (`detail.document`, `detail.blob`); they bubble and cross the shadow boundary. `change` fires while a slider or a handle moves, and once per brush stroke; not when the page sets `document`. |

**Styling**: CSS custom properties (`--rullino-font`, `--rullino-text`, `--rullino-bg`, `--rullino-accent`, `--rullino-accent-text`, `--rullino-border`, `--rullino-control`, `--rullino-canvas`, `--rullino-muted`, `--rullino-radius`, `--rullino-gap`; it follows `prefers-color-scheme` by default) and `::part()` names: `root`, `stage`, `preview`, `inspector`, `toolbar`, `undo`, `redo`, `compare`, `geometry`, `add`, `steps`, `step`, `mask`, `move`, `remove`, `export`, `status`.

**Accessibility**: every control has a label, the status line is a polite live region, focus is visible and stays where it was when the panels change, and the handles on the picture and the curve points move with the arrow keys (Shift for bigger steps). CI runs axe on the element with every kind of control on screen, light and dark. The brush needs a pointer. A manual audit with screen readers has not been done.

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

**Not yet**: LUT files (the *LUT* filter offers the built-in looks), perspective handles, the selection tools (wand, lasso, object), a film strip, translated filter names (they come from the schemas, in English), and the playground does not use the element itself yet, only its widgets.

The state lives in `model.ts` (exported: `addStep`, `setParam`, `setMask`, `setGeometry`, `moveStep`, `toDocument`, `fromDocument`, `controlsFor`…), which has no DOM, so another UI can reuse it.

## License

MIT.
