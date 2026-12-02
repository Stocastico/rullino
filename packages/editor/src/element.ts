// <rullino-editor>: a framework-free custom element. Set `image` (ImageData, ImageBitmap or Blob) and
// optionally `document` (any edit document that is one chain); it draws a live preview with
// @rullino/web (WebGPU, else the CPU in a worker), an inspector generated from the filters' schemas,
// and tells the page what the user did: `change` ({ document }) after each edit, `export`
// ({ blob }) when the Export button is pressed. Style it with the --rullino-* custom properties and
// the ::part() names (preview, inspector, add, steps, step, remove, export, status); replace its
// texts with `strings`. Inside, the model is `model.ts`, which has no DOM and its own tests.
import { createRenderer, type Renderer } from '@rullino/web';
import { addStep, availableFilters, controlsFor, fromDocument, moveStep, removeStep, setEnabled, setParam, toDocument, emptyModel, type Control, type EditorModel } from './model';

export interface EditorStrings {
  addEffect: string;
  export: string;
  remove: string;
  moveUp: string;
  moveDown: string;
  enabled: string;
  noEffects: string;
  rendering: string;
  ready: string;
  failed: string;
}

export const DEFAULT_STRINGS: EditorStrings = {
  addEffect: 'Add an effect',
  export: 'Export',
  remove: 'Remove',
  moveUp: 'Move up',
  moveDown: 'Move down',
  enabled: 'Enabled',
  noEffects: 'No effects yet. Add one from the menu.',
  rendering: 'Rendering…',
  ready: 'Ready',
  failed: 'Could not render',
};

const PREVIEW_SIDE = 960;

const STYLE = `
:host { display: block; font: 14px/1.4 var(--rullino-font, system-ui, sans-serif); color: var(--rullino-text, #1b1d24); background: var(--rullino-bg, #fff); }
:host([hidden]) { display: none; }
[part~="root"] { display: grid; grid-template-columns: minmax(0, 1fr) minmax(220px, 20rem); gap: var(--rullino-gap, 1rem); }
@media (max-width: 40rem) { [part~="root"] { grid-template-columns: 1fr; } }
canvas { max-width: 100%; height: auto; background: var(--rullino-canvas, #eee); border-radius: var(--rullino-radius, 6px); }
[part~="inspector"] { display: flex; flex-direction: column; gap: .75rem; min-width: 0; }
select, button, input[type=range] { font: inherit; }
select, button { padding: .35rem .6rem; border: 1px solid var(--rullino-border, #c8ccd6); border-radius: var(--rullino-radius, 6px); background: var(--rullino-control, #f6f7fa); color: inherit; }
button[part~="export"] { background: var(--rullino-accent, #2b59c3); border-color: var(--rullino-accent, #2b59c3); color: var(--rullino-accent-text, #fff); }
button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--rullino-accent, #2b59c3); outline-offset: 2px; }
ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .5rem; }
li { border: 1px solid var(--rullino-border, #c8ccd6); border-radius: var(--rullino-radius, 6px); padding: .5rem; }
li header { display: flex; align-items: center; gap: .4rem; }
li header strong { flex: 1; min-width: 0; }
.control { display: grid; grid-template-columns: 1fr auto; gap: .1rem .5rem; margin-top: .4rem; }
.control label { grid-column: 1 / -1; }
.control input[type=range] { width: 100%; }
.empty, [part~="status"] { color: var(--rullino-muted, #5b6070); margin: 0; }
@media (prefers-color-scheme: dark) { :host { color: var(--rullino-text, #e8e9ee); background: var(--rullino-bg, #16181d); } }
`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Omit<Partial<HTMLElementTagNameMap[K]>, 'part'> & { part?: string } = {} as never, ...children: (Node | string)[]) => {
  const node = document.createElement(tag);
  const { part, ...rest } = props;
  Object.assign(node, rest);
  if (part) node.setAttribute('part', part);
  node.append(...children);
  return node;
};

async function toImageData(input: ImageData | ImageBitmap | Blob): Promise<ImageData> {
  if (input instanceof ImageData) return input;
  const bitmap = input instanceof Blob ? await createImageBitmap(input, { premultiplyAlpha: 'none' }) : input;
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const g = canvas.getContext('2d')!;
  g.drawImage(bitmap, 0, 0);
  return g.getImageData(0, 0, bitmap.width, bitmap.height);
}

/** `image` shrunk to fit `side`, and the factor (pixel-unit params are scaled by it, as in the library's previews). */
function shrink(image: ImageData, side: number): { image: ImageData; scale: number } {
  const k = Math.min(1, side / Math.max(image.width, image.height));
  if (k === 1) return { image, scale: 1 };
  const big = new OffscreenCanvas(image.width, image.height);
  big.getContext('2d')!.putImageData(image, 0, 0);
  const small = new OffscreenCanvas(Math.max(1, Math.round(image.width * k)), Math.max(1, Math.round(image.height * k)));
  const g = small.getContext('2d')!;
  g.drawImage(big, 0, 0, small.width, small.height);
  return { image: g.getImageData(0, 0, small.width, small.height), scale: small.width / image.width };
}

export function defineRullinoEditor(tag = 'rullino-editor'): void {
  if (customElements.get(tag)) return;
  customElements.define(tag, class RullinoEditorElement extends HTMLElement implements RullinoEditor {
    #root = this.attachShadow({ mode: 'open' });
    #model: EditorModel = emptyModel();
    #source: ImageData | undefined;
    #preview: { image: ImageData; scale: number } | undefined;
    #strings: EditorStrings = DEFAULT_STRINGS;
    #renderer: Promise<Renderer> | undefined;
    #pending: Promise<unknown> = Promise.resolve();
    #dirty = false;
    #running = false;
    #canvas = el('canvas', { part: 'preview' });
    #status = el('p', { part: 'status' });
    #steps = el('ol', { part: 'steps' });

    connectedCallback() {
      if (this.#root.childElementCount === 0) this.#build();
      const src = this.getAttribute('src');
      if (src && !this.#source) void this.#load(fetch(src).then((r) => r.blob()));
    }

    get strings(): EditorStrings {
      return this.#strings;
    }
    set strings(s: Partial<EditorStrings>) {
      this.#strings = { ...DEFAULT_STRINGS, ...s };
      this.#build();
    }

    get document() {
      return toDocument(this.#model);
    }
    set document(doc: unknown) {
      this.#model = fromDocument(doc); // throws on a bad document: the current edit stays
      this.#build();
      this.#schedule();
    }

    set image(input: ImageData | ImageBitmap | Blob) {
      void this.#load(Promise.resolve(input));
    }

    async whenRendered(): Promise<void> {
      let seen: Promise<unknown>;
      do {
        seen = this.#pending;
        await seen;
      } while (seen !== this.#pending); // loading an image schedules a render, which extends the chain
    }

    addStep(filter: string) {
      this.#edit(addStep(this.#model, filter));
    }

    #load(input: Promise<ImageData | ImageBitmap | Blob>) {
      const done = input.then(toImageData).then((image) => {
        this.#source = image;
        this.#preview = shrink(image, PREVIEW_SIDE);
        this.#schedule();
      });
      this.#pending = Promise.all([this.#pending, done.catch((e) => this.#say(`${this.#strings.failed}: ${(e as Error).message}`))]);
      return done;
    }

    #say(text: string) {
      this.#status.textContent = text;
    }

    /** A change made by the user: update, redraw, tell the page. */
    #edit(model: EditorModel) {
      this.#model = model;
      this.#build();
      this.#schedule();
      this.dispatchEvent(new CustomEvent('change', { detail: { document: toDocument(model) }, bubbles: true, composed: true }));
    }

    /** Renders the latest state; edits that arrive during a render coalesce into one more. */
    #schedule() {
      this.#dirty = true;
      if (this.#running) return;
      this.#running = true;
      const run = async () => {
        while (this.#dirty) {
          this.#dirty = false;
          const preview = this.#preview;
          if (!preview) continue;
          this.#say(this.#strings.rendering);
          try {
            const r = await (this.#renderer ??= createRenderer());
            const out = await r.pixels(preview.image, toDocument(this.#model), { scale: preview.scale });
            this.#canvas.width = out.width;
            this.#canvas.height = out.height;
            this.#canvas.getContext('2d')!.putImageData(out, 0, 0);
            this.#say(this.#strings.ready);
          } catch (e) {
            this.#say(`${this.#strings.failed}: ${(e as Error).message}`);
          }
        }
        this.#running = false;
      };
      const p = run();
      this.#pending = Promise.all([this.#pending, p]);
    }

    async #export() {
      if (!this.#source) return;
      const r = await (this.#renderer ??= createRenderer());
      const blob = await r.render(this.#source, toDocument(this.#model));
      this.dispatchEvent(new CustomEvent('export', { detail: { blob }, bubbles: true, composed: true }));
    }

    #control(uid: number, c: Control): HTMLElement {
      const id = `s${uid}-${c.key}`;
      const step = this.#model.steps.find((s) => s.uid === uid)!;
      const value = step.params[c.key] ?? c.default;
      const box = el('div', { className: 'control' });
      const label = el('label', { htmlFor: id, title: c.description }, c.label);
      if (c.kind === 'slider') {
        const out = el('output', { htmlFor: id } as never, String(value));
        const input = el('input', { id, name: c.key, type: 'range', min: String(c.min), max: String(c.max), step: String(c.step), value: String(value) });
        input.addEventListener('input', () => {
          out.textContent = input.value;
          this.#model = setParam(this.#model, uid, c.key, Number(input.value));
          this.#schedule();
          this.dispatchEvent(new CustomEvent('change', { detail: { document: toDocument(this.#model) }, bubbles: true, composed: true }));
        });
        box.append(label, input, out);
      } else if (c.kind === 'switch') {
        const input = el('input', { id, name: c.key, type: 'checkbox', checked: Boolean(value) });
        input.addEventListener('change', () => this.#edit(setParam(this.#model, uid, c.key, input.checked)));
        box.append(label, input);
      } else {
        const select = el('select', { id, name: c.key });
        for (const [k, text] of Object.entries(c.options)) select.append(el('option', { value: k, selected: k === value }, text));
        select.addEventListener('change', () => this.#edit(setParam(this.#model, uid, c.key, select.value)));
        box.append(label, select);
      }
      return box;
    }

    #build() {
      const t = this.#strings;
      this.#steps.replaceChildren();
      const labels = new Map(availableFilters().map((f) => [f.id, f.label]));
      for (const s of this.#model.steps) {
        const enabled = el('input', { type: 'checkbox', checked: s.enabled, title: t.enabled });
        enabled.setAttribute('aria-label', `${t.enabled}: ${labels.get(s.filter)}`);
        enabled.addEventListener('change', () => this.#edit(setEnabled(this.#model, s.uid, enabled.checked)));
        const button = (label: string, text: string, part: string, f: () => void) => {
          const b = el('button', { type: 'button', textContent: text, title: label, part });
          b.setAttribute('aria-label', `${label}: ${labels.get(s.filter)}`);
          b.addEventListener('click', f);
          return b;
        };
        const header = el('header', {}, enabled, el('strong', {}, labels.get(s.filter) ?? s.filter),
          button(t.moveUp, '↑', 'move', () => this.#edit(moveStep(this.#model, s.uid, -1))),
          button(t.moveDown, '↓', 'move', () => this.#edit(moveStep(this.#model, s.uid, 1))),
          button(t.remove, '×', 'remove', () => this.#edit(removeStep(this.#model, s.uid))));
        this.#steps.append(el('li', { part: 'step' }, header, ...controlsFor(s.filter).map((c) => this.#control(s.uid, c))));
      }
      if (this.#model.steps.length === 0) this.#steps.append(el('li', { className: 'empty' }, t.noEffects));

      const menu = el('select', { part: 'add' });
      menu.setAttribute('aria-label', t.addEffect);
      menu.append(el('option', { value: '', textContent: t.addEffect }));
      const groups = new Map<string, HTMLOptGroupElement>();
      for (const f of availableFilters().filter((f) => controlsFor(f.id).length > 0)) {
        let g = groups.get(f.category);
        if (!g) groups.set(f.category, (g = el('optgroup', { label: f.category })));
        g.append(el('option', { value: f.id }, f.label));
      }
      menu.append(...groups.values());
      menu.addEventListener('change', () => {
        if (menu.value) this.#edit(addStep(this.#model, menu.value));
      });
      const exportButton = el('button', { type: 'button', part: 'export', textContent: t.export });
      exportButton.addEventListener('click', () => void this.#export());
      this.#status.setAttribute('aria-live', 'polite');

      this.#root.replaceChildren(
        el('style', { textContent: STYLE }),
        el('div', { part: 'root' }, this.#canvas, el('div', { part: 'inspector' }, menu, this.#steps, exportButton, this.#status)),
      );
    }
  });
}

/** The element's public surface (what `document.querySelector('rullino-editor')` gives you). */
export interface RullinoEditor extends HTMLElement {
  /** The edit document of what the user did; setting it replaces the edit (throws a `ParseError` on a bad one, the current edit stays). Version 3, one chain. */
  document: unknown;
  /** The picture to edit. */
  image: ImageData | ImageBitmap | Blob;
  /** Replaces the interface's texts (a partial object is merged over the English ones). */
  strings: EditorStrings | Partial<EditorStrings>;
  /** Resolves when the preview shows the latest state. */
  whenRendered(): Promise<void>;
  addStep(filter: string): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'rullino-editor': RullinoEditor;
  }
}
