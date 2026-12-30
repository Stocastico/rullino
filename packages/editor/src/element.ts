// <rullino-editor>: a framework-free custom element. Set `image` (ImageData, ImageBitmap or Blob) and
// optionally `document` (any edit document that is one chain); it draws a live preview with
// @rullino/web (WebGPU, else the CPU in a worker), an inspector generated from the filters' schemas,
// crop and masks edited on the picture, undo and compare, and tells the page what the user did:
// `change` ({ document }) after each edit, `export` ({ blob }) when the Export button is pressed.
// Style it with the --rullino-* custom properties and the ::part() names (see the README); replace
// its texts with `strings`. Inside: `model.ts` is the state, without the DOM and with its own tests;
// `inspector.ts` and `panels.ts` draw the controls; `crop-overlay.ts`, `perspective-overlay.ts`
// and `mask-overlay.ts` the handles on the picture; this file ties them to the model, the history and the renderer.
import { histogramSrgb8, IDENTITY_GEOMETRY, resampleRaster, sampleImage, type Geometry, type LinearImage, type Lut, type Mask, type RasterMask, type RasterMaskData, type Vec2 } from '@rullino/core';
import { filters } from '@rullino/filters';
import { createRenderer, type OpenImage, type Renderer } from '@rullino/web';
import { createCropOverlay, type CropOverlay } from './crop-overlay';
import { el } from './dom';
import { makeDraggable } from './drag';
import { createFilmStrip, type FilmStrip } from './film-strip';
import { drawHistogram } from './histogram-view';
import { History } from './history';
import { section, stepControls, type InspectorHost } from './inspector';
import { createMaskOverlay, type MaskOverlay } from './mask-overlay';
import { addStep, availableFilters, controlsFor, emptyModel, fromDocument, maskOf, moveStep, ownArea, placeStep, removeStep, resolveLut, SELECTION, setEnabled, setGeometry, setMask, setParam, setUseSelection, toDocument, type EditorModel, type ImageLibrary, type LutLibrary, type ModelStep } from './model';
import { aspectRatio, brushRaster, frameSize, geometryPanel, maskPanel, newMask, type Aspect, type Brush } from './panels';
import { DEFAULT_STRINGS, type EditorStrings } from './strings';
import { createPerspectiveOverlay, UNIT_QUAD, type PerspectiveOverlay } from './perspective-overlay';
import { readLutFile } from './lut-file';
import { refineEdges, wandMask } from './mask-tools';
import { STYLE } from './style';
import { attachZoom, FIT, updateHandleScale, ZOOM_STEP, type View } from './zoom';

const PREVIEW_SIDE = 960;
/** The preview's longer side while the picture is enlarged beyond the pixels of the smaller one. */
const DETAIL_SIDE = 2048;
/** CSS pixels an arrow key moves the enlarged picture by. */
const PAN_STEP = 60;
/** The longer side of the film strip's frames. */
const FRAME_SIDE = 160;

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

function draw(canvas: HTMLCanvasElement, image: ImageData): void {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')!.putImageData(image, 0, 0);
}

/** The picture at the size it is rendered for the screen, and the factor. */
type Preview = ReturnType<typeof shrink>;

/** What is being edited on the picture. */
type OnPicture = { readonly kind: 'crop' | 'perspective' } | { readonly kind: 'mask'; readonly uid: number } | undefined;

const overlaySvg = (name: string) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', `overlay ${name}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  return svg;
};

export function defineRullinoEditor(tag = 'rullino-editor'): void {
  if (customElements.get(tag)) return;
  customElements.define(tag, class RullinoEditorElement extends HTMLElement implements RullinoEditor {
    static observedAttributes = ['film-strip', 'histogram'];

    #root = this.attachShadow({ mode: 'open' });
    /** What is on screen; `#history` gets it when the gesture that is changing it ends. */
    #model: EditorModel = emptyModel();
    #history = new History(this.#model);
    #source: ImageData | undefined;
    /** The picture at PREVIEW_SIDE and, once it has been needed, at DETAIL_SIDE; `#preview` is the one in use. */
    #previews: { readonly fit: Preview; detail?: Preview } | undefined;
    #preview: Preview | undefined;
    #strings: EditorStrings = DEFAULT_STRINGS;
    #luts: LutLibrary = {};
    #images: ImageLibrary = {};
    #renderer: Promise<Renderer> | undefined;
    /** The preview kept open in the renderer, so an edit renders from the step it changes. */
    #kept: { preview: object; image: OpenImage } | undefined;
    #pending: Promise<unknown> = Promise.resolve();
    #dirty = false;
    #running = false;
    /** The scale of the preview on the canvas. */
    #drawnScale = 1;
    /** A pointer is down in the editor: its edits are one undo step. */
    #gesture = false;
    /** The page has not been told of the last edit yet (brush strokes are told when they end: a document with a raster is large). */
    #untold = false;
    #comparing = false;
    /** The original beside the edit, up to `#splitAt` of the width. */
    #splitting = false;
    #splitAt = 0.5;
    /** What `#before` shows: the preview it was made from and the document. */
    #beforeOf: { readonly preview: Preview; readonly doc: string } | undefined;
    #onPicture: OnPicture;
    #aspect: Aspect = 'free';
    #brush: Brush = { tool: 'paint', radius: 0.05, hardness: 0.5, tolerance: 0.1, contiguous: true };
    /** Selections that need the picture run one after another, each from the mask the previous one left. */
    #selections: Promise<unknown> = Promise.resolve();
    /** Changes with the document: a selection started in the previous one is dropped (steps are numbered from 1 again). */
    #edition = 0;
    #framed: { source: ImageData; geometry: Geometry | undefined; image: Promise<LinearImage> } | undefined;
    #selectObject: ObjectSelection | undefined;
    #fillArea: AreaFill | undefined;
    #estimateDepth: DepthEstimation | undefined;
    /** Steps whose image is being computed, with the edition they belong to. */
    #computing = new Set<string>();
    /** The next click on the picture gives this step its focus. */
    #picking: number | undefined;
    /** The object being selected: each click refines it, from the mask as it was before (`base`), until the mask changes otherwise. */
    #object: { base: RasterMaskData; result: Mask; points: ObjectPoint[] } | undefined;
    /** The film strip, while the attribute asks for it. */
    #strip: { readonly root: HTMLElement; readonly view: FilmStrip } | undefined;
    /** The strip's frames lag behind the edit (they wait for the end of a drag). */
    #framesDirty = false;
    /** The step the strip marks. */
    #selected: number | undefined;
    /** View only: the picture is shown up to this step. */
    #upTo: number | undefined;
    #open = new Set<string>();
    #curveTab = new Map<number, string>();

    #canvas = el('canvas', { part: 'preview', attrs: { role: 'img' } });
    #status = el('p', { part: 'status', attrs: { 'aria-live': 'polite' } });
    #steps = el('ol', { part: 'steps' });
    #undo = el('button', { id: 'undo', type: 'button', part: 'undo' });
    #redo = el('button', { id: 'redo', type: 'button', part: 'redo' });
    #compare = el('button', { id: 'compare', type: 'button', part: 'compare' });
    #split = el('button', { id: 'split', type: 'button', part: 'split' });
    #zoomOut = el('button', { id: 'zoom-out', type: 'button', part: 'zoom', textContent: '−' });
    #zoomFit = el('button', { id: 'zoom-fit', type: 'button', part: 'zoom' });
    #zoomIn = el('button', { id: 'zoom-in', type: 'button', part: 'zoom', textContent: '+' });
    #before = el('canvas', { className: 'before', attrs: { 'aria-hidden': 'true' } });
    #splitLine = el('div', { id: 'split-line', className: 'split-line', tabIndex: 0, attrs: { role: 'slider', 'aria-valuemin': '0', 'aria-valuemax': '100' } });
    #histogram = el('canvas', { part: 'histogram', attrs: { role: 'img' } });
    #stage = el('div', { part: 'stage' }, this.#canvas);
    #viewport = el('div', { id: 'viewport', part: 'viewport', tabIndex: 0, attrs: { role: 'group' } }, this.#stage);
    #cropSvg = overlaySvg('crop-overlay');
    #maskSvg = overlaySvg('mask-overlay');
    #crop: CropOverlay = createCropOverlay(
      this.#cropSvg,
      (crop) => this.#dragged(setGeometry(this.#model, { ...this.#geometry, crop })),
      (h) => this.#strings[({ body: 'cropFrame', tl: 'cropTopLeft', tr: 'cropTopRight', br: 'cropBottomRight', bl: 'cropBottomLeft' } as const)[h]],
    );
    #perspective: PerspectiveOverlay = createPerspectiveOverlay(
      this.#cropSvg, // one of the two at a time
      (perspective) => this.#dragged(setGeometry(this.#model, { ...this.#geometry, perspective })),
      (h) => this.#strings[({ tl: 'perspectiveTopLeft', tr: 'perspectiveTopRight', br: 'perspectiveBottomRight', bl: 'perspectiveBottomLeft' } as const)[h]],
    );
    #mask: MaskOverlay = createMaskOverlay(this.#maskSvg, (mask) => this.#onPicture?.kind === 'mask' && this.#dragged(setMask(this.#model, this.#onPicture.uid, mask)), () => {}, {
      tool: () => this.#brush.tool,
      brush: () => ({ radius: this.#brush.radius, hardness: this.#brush.hardness, erase: this.#brush.tool === 'erase' }),
      wand: (uv, subtract) => this.#select((mask, image) => wandMask(mask, image, uv, this.#brush, subtract)),
      object: (uv, subtract) => this.#select((mask, image) => this.#objectAt(mask, image, uv, subtract)),
      fit: (m) => this.#fit(m),
      label: (h) => this.#strings[({ from: 'maskStart', to: 'maskEnd', center: 'maskCenter', rx: 'maskWidth', ry: 'maskHeight' } as const)[h]],
    });

    #zoom = attachZoom(this.#viewport, this.#stage, (v) => this.#zoomed(v), this.#root);

    constructor() {
      super();
      this.#stage.append(this.#maskSvg, this.#cropSvg);
      this.#zoomOut.addEventListener('click', () => this.#zoom.zoomBy(1 / ZOOM_STEP));
      this.#zoomFit.addEventListener('click', () => this.#zoom.set(FIT));
      this.#zoomIn.addEventListener('click', () => this.#zoom.zoomBy(ZOOM_STEP));
      this.#viewport.addEventListener('keydown', (e) => this.#viewKey(e));
      this.#split.addEventListener('click', () => {
        this.#splitting = !this.#splitting;
        this.#refresh();
        if (this.#splitting) this.#schedule();
      });
      makeDraggable(this.#splitLine, this.#stage, () => (u) => this.#moveSplit(u));
      this.#splitLine.addEventListener('keydown', (e) => {
        const by = { ArrowLeft: -0.01, ArrowDown: -0.01, ArrowRight: 0.01, ArrowUp: 0.01, Home: -1, End: 1 }[e.key];
        if (by === undefined) return;
        e.preventDefault();
        this.#moveSplit(this.#splitAt + by * (e.shiftKey ? 10 : 1));
      });
      this.#moveSplit(this.#splitAt);
      this.#stage.addEventListener('pointerdown', (e) => this.#pickFocus(e), { capture: true }); // before the handles
      this.#undo.addEventListener('click', () => this.undo());
      this.#redo.addEventListener('click', () => this.redo());
      this.#compare.addEventListener('click', () => {
        this.#comparing = !this.#comparing;
        this.#refresh();
        this.#schedule();
      });
      this.#root.addEventListener('pointerdown', () => this.#startGesture(), { capture: true });
      this.addEventListener('keydown', (e) => this.#key(e));
    }

    /**
     * What the page set before the element was defined are plain properties of the node, which hide the
     * accessors: set again through them. The document last: a bad one throws.
     */
    #takeEarlyProperties() {
      for (const name of ['strings', 'selectObject', 'fillArea', 'estimateDepth', 'image', 'document'] as const) {
        if (!Object.hasOwn(this, name)) continue;
        const self = this as Record<string, unknown>;
        const value = self[name];
        delete self[name];
        self[name] = value;
      }
    }

    connectedCallback() {
      const pictured = Object.hasOwn(this, 'image');
      this.#takeEarlyProperties();
      if (this.#root.childElementCount === 0) this.#build();
      const src = this.getAttribute('src');
      if (src && !this.#source && !pictured) void this.#load(fetch(src).then((r) => r.blob()));
    }

    attributeChangedCallback(name: string) {
      if (name === 'film-strip') this.#makeStrip();
      else this.#schedule(); // the histogram is drawn with the picture
      if (this.#root.childElementCount > 0) this.#build();
    }

    /** Gives the GPU back once the element has left the page (not when it only moves within it). */
    disconnectedCallback() {
      void this.whenRendered().then(() => {
        if (this.isConnected) return;
        void this.#renderer?.then((r) => r.destroy(), () => {});
        this.#renderer = this.#kept = undefined;
      });
    }

    get strings(): EditorStrings {
      return this.#strings;
    }
    set strings(s: Partial<EditorStrings>) {
      this.#strings = { ...DEFAULT_STRINGS, ...s };
      this.#makeStrip();
      this.#build();
    }

    get document() {
      return toDocument(this.#model, this.#luts, this.#images);
    }
    set document(doc: unknown) {
      this.#model = fromDocument(doc, this.#luts, this.#images); // throws on a bad document: the current edit stays
      this.#edition++;
      this.#history = new History(this.#model); // the page's doing, not the user's: nothing to undo
      this.#onPicture = this.#upTo = this.#selected = this.#picking = undefined;
      this.#untold = false;
      this.#build();
      this.#schedule();
    }

    set image(input: ImageData | ImageBitmap | Blob) {
      void this.#load(Promise.resolve(input));
    }

    get selectObject(): ObjectSelection | undefined {
      return this.#selectObject;
    }
    set selectObject(f: ObjectSelection | undefined) {
      this.#selectObject = f;
      if (!f && this.#brush.tool === 'object') this.#brush.tool = 'paint';
      this.#build();
    }

    get fillArea(): AreaFill | undefined {
      return this.#fillArea;
    }
    set fillArea(f: AreaFill | undefined) {
      this.#fillArea = f;
      this.#build();
    }

    get estimateDepth(): DepthEstimation | undefined {
      return this.#estimateDepth;
    }
    set estimateDepth(f: DepthEstimation | undefined) {
      this.#estimateDepth = f;
      this.#build();
    }

    async whenRendered(): Promise<void> {
      let seen: Promise<unknown>;
      do {
        seen = this.#pending;
        await seen;
      } while (seen !== this.#pending); // loading an image schedules a render, which extends the chain
    }

    addStep(filter: string) {
      const uid = this.#model.next;
      this.#selected = uid;
      let model = addStep(this.#model, filter);
      if (filter === 'patch' && this.#size) {
        // It starts with something to select: a brush mask, being edited.
        model = setMask(model, uid, newMask('brush', undefined, brushRaster(this.#geometry, ...this.#size)));
        this.#onPicture = { kind: 'mask', uid };
        this.#open.add(`${uid}-mask`);
      }
      this.#edit(model);
    }

    get images(): ImageLibrary {
      return this.#images;
    }

    addImage(name: string, image: LinearImage) {
      if (Object.hasOwn(this.#images, name) && this.#images[name] !== image) throw new Error(`"${name}" is another image already`);
      this.#images = { ...this.#images, [name]: image };
    }

    get luts(): LutLibrary {
      return this.#luts;
    }

    addLut(name: string, lut: Lut) {
      if (name.startsWith('look:')) throw new Error(`"${name}": names in look: are the looks' own`);
      // The steps hold the table itself: under a second one the name would no longer be theirs.
      if (Object.hasOwn(this.#luts, name) && this.#luts[name] !== lut) throw new Error(`"${name}" is another LUT already`);
      this.#luts = { ...this.#luts, [name]: lut };
      this.#build();
    }

    undo() {
      this.#travel(() => this.#history.undo());
    }

    redo() {
      this.#travel(() => this.#history.redo());
    }

    get #geometry(): Geometry {
      return this.#model.geometry ?? IDENTITY_GEOMETRY;
    }

    get #size(): [number, number] | undefined {
      return this.#source && [this.#source.width, this.#source.height];
    }

    #load(input: Promise<ImageData | ImageBitmap | Blob>) {
      const done = input.then(toImageData).then((image) => {
        this.#source = image;
        this.#previews = { fit: shrink(image, PREVIEW_SIDE) };
        this.#preview = this.#previews.fit;
        this.#zoom.set(FIT);
        this.#build(); // the crop and the brush need a picture
        this.#schedule();
      });
      this.#track(done.catch((e) => this.#fail(e)));
    }

    #createRenderer(): Promise<Renderer> {
      return createRenderer({ resolveLut: (ref) => resolveLut(ref, this.#luts), resolveImage: (ref) => this.#images[ref] });
    }

    #track(work: Promise<unknown>) {
      this.#pending = Promise.all([this.#pending, work]);
    }

    #say(text: string) {
      this.#status.textContent = text;
    }

    #fail(e: unknown) {
      this.#say(`${this.#strings.failed}: ${(e as Error).message}`);
    }

    // ---- Edits. Three ways in: #edit (a click: the panels may change with it), #live + #commit
    // (a control that keeps its own state while it moves) and #dragged (handles on the picture and curves).

    /** One finished change that may add or remove controls. */
    #edit(model: EditorModel) {
      this.#live(model);
      this.#commit();
      this.#build();
    }

    #live(model: EditorModel, tell = true) {
      this.#model = model;
      this.#comparing = false; // an edit is made to be seen
      this.#untold = true;
      this.#refresh();
      this.#schedule();
      if (tell) this.#tell();
    }

    #commit() {
      this.#history.record(this.#model);
      if (this.#untold) this.#tell();
      this.#refresh();
    }

    #dragged(model: EditorModel) {
      const painting = this.#gesture && this.#onPicture?.kind === 'mask' && this.#maskOnPicture()?.kind === 'raster';
      this.#live(model, !painting);
      if (!this.#gesture) this.#commit();
    }

    #tell() {
      this.#untold = false;
      this.dispatchEvent(new CustomEvent('change', { detail: { document: toDocument(this.#model, this.#luts, this.#images) }, bubbles: true, composed: true }));
    }

    /** From a press inside the editor to its release anywhere. */
    #startGesture() {
      if (this.#gesture) return;
      this.#gesture = true;
      const targets = [window, this.#root];
      const end = () => {
        for (const t of targets) for (const type of ['pointerup', 'pointercancel']) t.removeEventListener(type, end);
        this.#gesture = false;
        this.#commit();
        this.#drawFrames();
      };
      for (const t of targets) for (const type of ['pointerup', 'pointercancel']) t.addEventListener(type, end);
    }

    #travel(go: () => EditorModel | undefined) {
      this.#commit(); // a change still under way is undone as a whole
      const model = go();
      if (!model) return;
      this.#live(model);
      this.#build();
    }

    #key(e: KeyboardEvent) {
      if (e.key === 'Escape' && this.#picking !== undefined) this.#pick(undefined);
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const typed = e.composedPath()[0];
      if (typed instanceof HTMLInputElement && typed.type === 'number') return; // the field's own undo
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) this.redo();
      else this.undo();
    }

    // ---- The picture.

    /** The original beside the edit: not while something is edited on the picture (its handles need the place) or the original is shown whole. */
    get #splitShown() {
      return this.#splitting && !this.#comparing && !this.#onPicture;
    }

    #moveSplit(to: number) {
      this.#splitAt = Math.min(1, Math.max(0, to));
      this.#stage.style.setProperty('--split', `${this.#splitAt * 100}%`);
      this.#splitLine.setAttribute('aria-valuenow', String(Math.round(this.#splitAt * 100)));
    }

    #zoomed({ zoom }: View) {
      this.#viewport.classList.toggle('clipped', zoom > 1);
      this.#stage.style.setProperty('--zoom', String(zoom));
      updateHandleScale([this.#maskSvg, this.#cropSvg]);
      this.#showZoom();
      const p = this.#previews;
      if (!p) return;
      // Enlarged beyond the preview's pixels: more of the picture's own, if it has them.
      const shown = zoom * this.#canvas.offsetWidth * devicePixelRatio;
      const detail = zoom > 1 && p.fit.scale < 1 && shown > this.#fitWidth;
      const wanted = detail ? (p.detail ??= shrink(this.#source!, DETAIL_SIDE)) : p.fit;
      this.#stage.classList.toggle('pixelated', shown > 2 * this.#fitWidth * (wanted.scale / p.fit.scale));
      if (wanted === this.#preview) return;
      this.#preview = wanted;
      this.#schedule();
    }

    /** The width of the shown picture when rendered from the smaller preview: its CSS size, whatever it is rendered from. */
    get #fitWidth() {
      return (this.#canvas.width * (this.#previews?.fit.scale ?? 1)) / this.#drawnScale;
    }

    #showZoom() {
      const { zoom } = this.#zoom.view;
      const t = this.#strings;
      this.#zoomFit.textContent = zoom === 1 ? t.zoomFit : `${Math.round(zoom * 100)}%`;
      this.#zoomFit.setAttribute('aria-label', zoom === 1 ? t.zoomFit : `${t.zoomFit}: ${Math.round(zoom * 100)}%`);
    }

    /** Keys on the picture: + - 0 zoom, the arrows move an enlarged one. */
    #viewKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') this.#zoom.zoomBy(ZOOM_STEP);
      else if (e.key === '-') this.#zoom.zoomBy(1 / ZOOM_STEP);
      else if (e.key === '0') this.#zoom.set(FIT);
      else {
        const d = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
        if (!d || e.target !== this.#viewport || this.#zoom.view.zoom === 1) return; // the handles have their own arrows
        this.#zoom.panBy(d[0]! * PAN_STEP, d[1]! * PAN_STEP);
      }
      e.preventDefault();
    }

    /** What the preview shows: the edit (up to a step, if the strip says so), the original while comparing, the uncropped frame while cropping, the picture only turned while its corners are placed. */
    #shown() {
      const last = this.#model.steps.findIndex((s) => s.uid === this.#upTo);
      let m = this.#comparing ? { ...this.#model, steps: [] } : last < 0 ? this.#model : { ...this.#model, steps: this.#model.steps.slice(0, last + 1) };
      if (this.#onPicture?.kind === 'crop' && !this.#comparing) m = setGeometry(m, { ...this.#geometry, crop: IDENTITY_GEOMETRY.crop });
      if (this.#onPicture?.kind === 'perspective' && !this.#comparing) {
        const { perspective: _, ...rest } = this.#geometry;
        m = setGeometry(m, { ...rest, straighten: 0, crop: IDENTITY_GEOMETRY.crop });
      }
      return this.#forScreen(m);
    }

    /** A model as the document to show: `output.longSide` is the size of the export, not of the preview. */
    #forScreen({ output, ...m }: EditorModel) {
      const { longSide: _, ...rest } = output ?? {};
      return toDocument({ ...m, output: rest }, this.#luts, this.#images);
    }

    /** Renders the latest state; edits that arrive during a render coalesce into one more. */
    #schedule() {
      this.#dirty = this.#framesDirty = true;
      this.#run();
    }

    /** Draws the strip's frames if they lag behind. */
    #drawFrames() {
      if (this.#strip && this.#framesDirty) this.#run();
    }

    #run() {
      if (this.#running) return;
      this.#running = true;
      const run = async () => {
        for (;;) {
          if (!this.#dirty) {
            if (!this.#strip || !this.#framesDirty || this.#gesture || !this.#source) break;
            await this.#renderFrames().catch((e) => this.#fail(e));
            continue;
          }
          this.#dirty = false;
          const preview = this.#preview;
          if (!preview) continue;
          this.#say(this.#strings.rendering);
          try {
            const r = await (this.#renderer ??= this.#createRenderer());
            if (this.#kept?.preview !== preview) {
              this.#kept?.image.close();
              this.#kept = { preview, image: r.open(preview.image, { scale: preview.scale }) };
            }
            const out = await this.#kept.image.pixels(this.#shown());
            const before = this.#splitShown ? { preview, doc: JSON.stringify(this.#forScreen({ ...this.#model, steps: [] })) } : undefined;
            if (before && (this.#beforeOf?.preview !== preview || this.#beforeOf.doc !== before.doc)) {
              // Not through the open image: that one keeps what the edit needs.
              draw(this.#before, await r.pixels(preview.image, JSON.parse(before.doc), { scale: preview.scale }));
              this.#beforeOf = before;
            }
            draw(this.#canvas, out);
            this.#drawnScale = preview.scale;
            this.#canvas.style.width = `${this.#fitWidth}px`;
            if (this.hasAttribute('histogram')) drawHistogram(this.#histogram, histogramSrgb8(out.data));
            this.#refresh();
            this.#showOverlays();
            this.#say(this.#strings.ready);
          } catch (e) {
            this.#fail(e);
          }
        }
        this.#running = false;
      };
      this.#track(run());
    }

    /** The picture after each step, small; given up as soon as there is a newer edit to show. */
    async #renderFrames() {
      this.#framesDirty = false;
      const model = this.#model;
      const { width, height } = this.#geometry.crop;
      // Shrunk before it is cropped, so a tight crop starts from a larger picture.
      const small = shrink(this.#source!, Math.min(PREVIEW_SIDE, Math.ceil(FRAME_SIDE / Math.max(width, height))));
      const r = await (this.#renderer ??= this.#createRenderer());
      const frames: ImageData[] = [];
      const open = r.open(small.image, { scale: small.scale }); // each frame goes on from the one before
      try {
        for (let n = 0; n <= model.steps.length; n++) {
          if (this.#dirty) return;
          frames.push(await open.pixels(toDocument({ ...model, steps: model.steps.slice(0, n) }, this.#luts, this.#images)));
        }
      } finally {
        open.close();
      }
      this.#strip?.view.setThumbnails(frames[0], new Map(model.steps.map((s, i) => [String(s.uid), frames[i + 1]!])));
    }

    #makeStrip() {
      this.#strip = undefined;
      if (!this.hasAttribute('film-strip')) return;
      const t = this.#strings;
      const named = (text: string) => (label: string) => `${text}: ${label}`;
      const root = el('div', { part: 'strip', attrs: { role: 'group', 'aria-label': t.filmStrip } });
      const view = createFilmStrip(
        root,
        {
          select: (uid) => {
            this.#selected = Number(uid);
            this.#showStrip();
            const controls = this.#root.getElementById(`s${uid}-enabled`);
            controls?.scrollIntoView({ block: 'nearest' });
            controls?.focus({ preventScroll: true });
          },
          toggle: (uid, enabled) => this.#edit(setEnabled(this.#model, Number(uid), enabled)),
          remove: (uid) => this.#edit(removeStep(this.#model, Number(uid))),
          move: (from, to) => this.#edit(placeStep(this.#model, this.#model.steps[from]!.uid, to)),
          solo: (uid) => {
            this.#upTo = uid === undefined ? undefined : Number(uid);
            this.#showStrip();
            this.#schedule();
          },
        },
        { original: t.original, steps: t.filmStrip, empty: t.noEffects, toHere: t.toHere, showUpTo: named(t.toHere), enable: named(t.enabled), edit: named(t.editStep), remove: named(t.remove) },
      );
      this.#strip = { root, view };
      this.#framesDirty = true;
      this.#drawFrames();
    }

    #showStrip() {
      const { filters: texts } = this.#strings;
      this.#strip?.view.set({
        steps: this.#model.steps.map((s) => ({ uid: String(s.uid), label: texts[s.filter]?.label ?? filters.find((f) => f.id === s.filter)!.label, enabled: s.enabled })),
        selected: String(this.#selected),
      });
      this.#strip?.view.setSolo(this.#upTo === undefined ? undefined : String(this.#upTo));
    }

    /** A step's own mask, unless it waits while the step uses the selection; or the selection. */
    #maskInUse(uid: number): Mask | undefined {
      return this.#model.steps.some((s) => s.uid === uid && s.useSelection) ? undefined : maskOf(this.#model, uid);
    }

    #maskOnPicture(): Mask | undefined {
      const p = this.#onPicture;
      return p?.kind === 'mask' ? this.#maskInUse(p.uid) : undefined;
    }

    /** A brush mask at the resolution of the picture as framed now. */
    #fit(m: RasterMask): RasterMask {
      const raster = resampleRaster(m.raster, ...brushRaster(this.#geometry, ...this.#size!));
      return raster === m.raster ? m : { ...m, raster };
    }

    /** The original as framed, at the size of brush masks: what the wand and the like look at. */
    async #framedOriginal(): Promise<LinearImage> {
      const source = this.#source!;
      const { geometry } = this.#model;
      if (this.#framed?.source !== source || this.#framed.geometry !== geometry) {
        const longSide = Math.max(...brushRaster(this.#geometry, source.width, source.height));
        const document = toDocument({ steps: [], next: 1, ...(geometry ? { geometry } : {}), output: { longSide } });
        const image = (this.#renderer ??= this.#createRenderer()).then((r) => r.apply(source, document));
        this.#framed = { source, geometry, image };
        image.catch(() => (this.#framed = undefined)); // tried again at the next click
      }
      return this.#framed.image;
    }

    /**
     * Work on the original as framed, one at a time. `about` is what it is about (a mask, a step), read again
     * each time: the change `f` gives is made only if that and the framing are still the same by then.
     */
    #task<T extends object>(saying: string, about: () => T | undefined, f: (about: T, image: LinearImage) => Promise<((m: EditorModel) => EditorModel) | undefined>, done: (m: EditorModel) => void): Promise<void> {
      if (!this.#source) return Promise.resolve();
      const edition = this.#edition;
      const now = () => (edition === this.#edition ? about() : undefined);
      const job = this.#selections.then(async () => {
        if (!now()) return;
        this.#say(saying);
        try {
          const source = this.#source;
          const { geometry } = this.#model;
          const image = await this.#framedOriginal();
          const from = now();
          if (!from) return;
          const change = await f(from, image);
          if (!change) return;
          if (now() === from && this.#model.geometry === geometry && this.#source === source) done(change(this.#model));
          else this.#say(this.#strings.ready);
        } catch (e) {
          this.#fail(e);
        }
      });
      this.#selections = job;
      this.#track(job);
      return job;
    }

    /** The mask at the size of the picture; undefined if that was turned or cropped since `image` (the click was on another picture). */
    #fitTo(mask: RasterMask, image: LinearImage): RasterMask | undefined {
      const fitted = this.#fit(mask);
      return fitted.raster.width === image.width && fitted.raster.height === image.height ? fitted : undefined;
    }

    #rasterOf(uid: number): RasterMask | undefined {
      const m = this.#maskInUse(uid);
      return m?.kind === 'raster' ? m : undefined;
    }

    /** Changes the brush mask on the picture by `f`; dropped if by then the mask is gone. */
    #select(f: (mask: RasterMask, image: LinearImage) => RasterMask | Promise<RasterMask | undefined>) {
      const step = this.#onPicture;
      if (step?.kind !== 'mask') return;
      void this.#task(
        this.#strings.selecting,
        () => this.#rasterOf(step.uid),
        async (from, image) => {
          const mask = this.#fitTo(from, image);
          const next = mask && (await f(mask, image));
          return next && ((m) => setMask(m, step.uid, next));
        },
        (m) => {
          this.#live(m);
          if (!this.#gesture) this.#commit();
        },
      );
    }

    /** Runs `job` for a step unless one is running for it already. */
    #compute(uid: number, job: () => Promise<void>) {
      const key = `${this.#edition}-${uid}`;
      if (this.#computing.has(key)) return;
      this.#computing.add(key);
      void job().then(() => this.#computing.delete(key));
    }

    /** `image` as the param `key` of a step, under a new name: the page may keep the images of many edits. */
    #setImage(m: EditorModel, uid: number, key: string, kind: string, image: LinearImage): EditorModel {
      const name = `${kind}:${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
      this.addImage(name, image);
      return setParam(m, uid, key, name, this.#luts, this.#images);
    }

    /** What the step's mask selects is removed: the page's fill becomes the step's image, the hole it filled its mask. */
    #fill(uid: number): Promise<void> {
      return this.#task(
        this.#strings.computing,
        () => this.#rasterOf(uid),
        async (from, image) => {
          const mask = this.#fitTo(from, image);
          if (!mask || !this.#fillArea) return undefined;
          const { invert, raster, ...rest } = mask;
          const hole = invert ? { ...raster, data: raster.data.map((v) => 1 - v) } : raster;
          if (!hole.data.some((v) => v > 0.5)) {
            this.#say(this.#strings.fillNothing);
            return undefined;
          }
          const made = await this.#fillArea({ image, hole });
          return (m) => this.#setImage(setMask(m, uid, { ...rest, raster: made.hole ?? hole }), uid, 'patch', 'fill', made.filled);
        },
        (m) => this.#edit(m),
      );
    }

    #depth(uid: number): Promise<void> {
      return this.#task(
        this.#strings.computing,
        () => (this.#model.steps.some((s) => s.uid === uid) ? this : undefined),
        async (_, image) => {
          const depth = await this.#estimateDepth?.({ image });
          return depth && ((m) => this.#setImage(m, uid, 'depth', 'depth', depth));
        },
        (m) => this.#edit(m),
      );
    }

    /** Whether the next click on the picture picks the focus of a step. */
    #pick(uid: number | undefined) {
      this.#picking = uid;
      if (uid !== undefined) this.#onPicture = undefined;
      this.#build();
      this.#schedule();
    }

    #pickFocus(e: PointerEvent) {
      const step = this.#model.steps.find((s) => s.uid === this.#picking);
      const depth = step?.params.depth as LinearImage | undefined;
      if (!step || !depth) return;
      e.stopPropagation();
      e.preventDefault();
      const r = this.#canvas.getBoundingClientRect();
      const [focus] = sampleImage(depth, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      this.#picking = undefined;
      this.#edit(setParam(this.#model, step.uid, 'focus', Math.round(focus * 100) / 100));
    }

    /** The buttons of a step whose image is computed: what the page gave a way for. */
    #imageTools(s: ModelStep): Node[] {
      const t = this.#strings;
      const button = (name: string, text: string, disabled: boolean, onClick: () => void, pressed?: boolean) => {
        const b = el('button', { id: `s${s.uid}-${name}`, type: 'button', textContent: text, disabled, ...(pressed === undefined ? {} : { attrs: { 'aria-pressed': String(pressed) } }) });
        b.addEventListener('click', onClick);
        return b;
      };
      const out: Node[] = [];
      if (s.filter === 'patch' && this.#fillArea) out.push(button('fill-area', t.fill, s.mask?.kind !== 'raster', () => this.#compute(s.uid, () => this.#fill(s.uid))));
      if (s.filter === 'lensBlur') {
        if (this.#estimateDepth) out.push(button('estimate-depth', t.depth, !this.#source, () => this.#compute(s.uid, () => this.#depth(s.uid))));
        const picking = this.#picking === s.uid;
        out.push(button('pick-focus', t.focusPick, !s.params.depth, () => this.#pick(picking ? undefined : s.uid), picking));
      }
      return out.length ? [el('div', { className: 'buttons control' }, ...out)] : [];
    }

    async #objectAt(mask: RasterMask, image: LinearImage, [x, y]: Vec2, subtract: boolean): Promise<RasterMask | undefined> {
      const going = this.#object?.result === mask ? this.#object : undefined;
      const base = going?.base ?? mask.raster;
      const points = [...(going?.points ?? []), { x, y, positive: !subtract }];
      const raster = await this.#selectObject?.({ image, base, points });
      if (!raster) return undefined;
      const result = { ...mask, raster };
      this.#object = { base, result, points };
      return result;
    }

    #showOverlays() {
      const size = this.#comparing ? undefined : this.#size;
      if (size && this.#onPicture?.kind === 'crop') {
        const frame = frameSize(this.#geometry, ...size);
        this.#crop.show(this.#geometry.crop, ...frame, aspectRatio(this.#aspect, frame));
      } else if (size && this.#onPicture?.kind === 'perspective') this.#perspective.show(this.#geometry.perspective ?? UNIT_QUAD, this.#canvas.width, this.#canvas.height);
      else this.#crop.hide();
      this.#mask.show(size && this.#maskOnPicture(), this.#canvas.width, this.#canvas.height);
    }

    async #export() {
      if (!this.#source) return;
      const r = await (this.#renderer ??= this.#createRenderer());
      const blob = await r.render(this.#source, toDocument(this.#model, this.#luts, this.#images));
      this.dispatchEvent(new CustomEvent('export', { detail: { blob }, bubbles: true, composed: true }));
    }

    // ---- The panels.

    /** What changes without a rebuild. */
    #refresh() {
      this.#undo.disabled = !this.#history.canUndo && this.#history.current === this.#model;
      this.#redo.disabled = !this.#history.canRedo;
      this.#compare.setAttribute('aria-pressed', String(this.#comparing));
      this.#split.setAttribute('aria-pressed', String(this.#splitting));
      if (!this.#splitShown || !this.#beforeOf) {
        this.#before.remove();
        this.#splitLine.remove();
      } else if (!this.#before.isConnected) this.#stage.append(this.#before, this.#splitLine);
    }

    #editOnPicture(what: OnPicture) {
      this.#picking = undefined;
      this.#onPicture = what;
      this.#build();
      this.#schedule(); // cropping shows the whole frame
    }

    #inspectorHost(): InspectorHost {
      return {
        strings: this.#strings,
        open: this.#open,
        curveTab: this.#curveTab,
        luts: this.#luts,
        loadLut: (uid, key, file) => this.#track(this.#loadLut(uid, key, file)),
        edits: (uid, key) => ({ live: (v) => this.#live(setParam(this.#model, uid, key, v, this.#luts, this.#images)), commit: () => this.#commit() }),
        dragged: (uid, key, v) => this.#dragged(setParam(this.#model, uid, key, v, this.#luts, this.#images)),
      };
    }

    /** A LUT file as a named LUT (`lut:<title>`, numbered when another has that name), chosen for the param. */
    async #loadLut(uid: number, key: string, file: File) {
      const edition = this.#edition;
      try {
        const lut = await readLutFile(file);
        const title = `lut:${lut.title}`;
        let name = title;
        for (let i = 2; Object.hasOwn(this.#luts, name); i++) name = `${title} ${i}`;
        this.#luts = { ...this.#luts, [name]: lut };
        if (edition === this.#edition && this.#model.steps.some((s) => s.uid === uid)) this.#edit(setParam(this.#model, uid, key, name, this.#luts, this.#images));
        else this.#build();
      } catch (e) {
        this.#say(`${this.#strings.lutFailed} ${file.name}: ${(e as Error).message}`);
      }
    }

    #geometrySection(): HTMLElement {
      const editor = this;
      const panel = geometryPanel({
        strings: this.#strings,
        get geometry() {
          return editor.#geometry;
        },
        editing: this.#onPicture?.kind === 'mask' ? undefined : this.#onPicture?.kind,
        aspect: this.#aspect,
        size: this.#size,
        edits: { live: (g) => this.#live(setGeometry(this.#model, g)), commit: () => this.#commit() },
        set: (g) => this.#edit(setGeometry(this.#model, g)),
        edit: (kind) => this.#editOnPicture(kind && { kind }),
        chooseAspect: (a) => {
          this.#aspect = a;
          this.#showOverlays();
        },
      });
      const node = section({ open: this.#open }, 'geometry', this.#strings.geometry, ...panel);
      node.setAttribute('part', 'geometry');
      return node;
    }

    /** The mask of a step, or the selection steps can share. */
    #maskSection(step: ModelStep | undefined): HTMLElement {
      const editor = this;
      const uid = step?.uid ?? SELECTION;
      const set = (mask: Mask | undefined) => this.#edit(setMask(this.#model, uid, mask));
      const current = () => maskOf(this.#model, uid);
      const panel = maskPanel(
        {
          strings: this.#strings,
          brush: this.#brush,
          get mask() {
            return maskOf(editor.#model, uid);
          },
          required: step !== undefined && (filters.find((f) => f.id === step.filter) as { usesMask?: boolean }).usesMask === true,
          shared: step && !ownArea(step.filter) && (this.#model.selection || step.useSelection) ? step.useSelection === true : undefined,
          editSelection: () => {
            this.#open.add('selection');
            this.#editOnPicture({ kind: 'mask', uid: SELECTION });
          },
          editing: this.#onPicture?.kind === 'mask' && this.#onPicture.uid === uid,
          size: this.#size,
          edits: { live: (m) => this.#live(setMask(this.#model, uid, m)), commit: () => this.#commit() },
          choose: (kind) => {
            if (kind === 'selection') return this.#edit(setUseSelection(this.#model, uid, true));
            this.#onPicture = kind === 'none' ? undefined : { kind: 'mask', uid }; // a new mask is there to be placed
            set(kind === 'none' ? undefined : newMask(kind, current(), this.#size ? brushRaster(this.#geometry, ...this.#size) : [1, 1]));
          },
          set,
          edit: (on) => this.#editOnPicture(on ? { kind: 'mask', uid } : undefined),
          objects: this.#selectObject !== undefined,
          chooseTool: (tool) => {
            this.#brush.tool = tool;
            this.#object = undefined; // choosing the tool again starts another object
            this.#onPicture = { kind: 'mask', uid }; // a tool is chosen to be used
            this.#build();
          },
          refine: () => {
            this.#onPicture = { kind: 'mask', uid };
            this.#build();
            this.#select(refineEdges);
          },
        },
        uid,
      );
      const t = this.#strings;
      const node = step ? section({ open: this.#open }, `${uid}-mask`, t.mask, ...panel) : section({ open: this.#open }, 'selection', t.selection, el('p', { className: 'hint' }, t.selectionHint), ...panel);
      node.setAttribute('part', step ? 'mask' : 'selection');
      return node;
    }

    #step(s: ModelStep, label: string): HTMLElement {
      const t = this.#strings;
      const enabled = el('input', { id: `s${s.uid}-enabled`, type: 'checkbox', checked: s.enabled, title: t.enabled, attrs: { 'aria-label': `${t.enabled}: ${label}` } });
      enabled.addEventListener('change', () => this.#edit(setEnabled(this.#model, s.uid, enabled.checked)));
      const button = (name: string, title: string, text: string, part: string, f: () => EditorModel) => {
        const b = el('button', { id: `s${s.uid}-${name}`, type: 'button', textContent: text, title, part, attrs: { 'aria-label': `${title}: ${label}` } });
        b.addEventListener('click', () => this.#edit(f()));
        return b;
      };
      const header = el('div', { className: 'step-header' }, enabled, el('strong', {}, label),
        button('up', t.moveUp, '↑', 'move', () => moveStep(this.#model, s.uid, -1)),
        button('down', t.moveDown, '↓', 'move', () => moveStep(this.#model, s.uid, 1)),
        button('remove', t.remove, '×', 'remove', () => removeStep(this.#model, s.uid)));
      return el('li', { part: 'step' }, header, ...stepControls(this.#inspectorHost(), s), ...this.#imageTools(s), this.#maskSection(s));
    }

    #effectMenu(): HTMLElement {
      const t = this.#strings;
      const node = el('select', { id: 'add', part: 'add', attrs: { 'aria-label': t.addEffect } }, el('option', { value: '' }, t.addEffect));
      const groups = new Map<string, HTMLOptGroupElement>();
      for (const f of availableFilters([...(this.#fillArea ? ['patch'] : []), ...(this.#estimateDepth ? ['lensBlur'] : [])])) {
        let g = groups.get(f.category);
        if (!g) groups.set(f.category, (g = el('optgroup', { label: t.categories[f.category] ?? DEFAULT_STRINGS.categories[f.category] ?? f.category })));
        g.append(el('option', { value: f.id }, t.filters[f.id]?.label ?? f.label));
      }
      node.append(...groups.values());
      node.addEventListener('change', () => node.value && this.addStep(node.value));
      return node;
    }

    /** Draws the interface again from the state. The focus stays on the control it was on, or goes to the menu if that is gone. */
    #build() {
      const t = this.#strings;
      const focused = this.#root.activeElement?.id;
      const labels = new Map(filters.map((f) => [f.id, t.filters[f.id]?.label ?? f.label]));
      if (this.#onPicture?.kind === 'mask' && !this.#maskOnPicture()) this.#onPicture = undefined;

      this.#stage.classList.toggle('picking', this.#picking !== undefined);
      this.#canvas.setAttribute('aria-label', t.preview);
      this.#undo.textContent = t.undo;
      this.#redo.textContent = t.redo;
      this.#compare.textContent = t.compare;
      this.#split.textContent = t.split;
      this.#splitLine.setAttribute('aria-label', t.splitLine);
      this.#viewport.setAttribute('aria-label', t.preview);
      this.#histogram.setAttribute('aria-label', t.histogram);
      for (const [b, label] of [[this.#zoomOut, t.zoomOut], [this.#zoomIn, t.zoomIn]] as const) {
        b.title = label;
        b.setAttribute('aria-label', label);
      }
      this.#showZoom();
      this.#steps.replaceChildren(...this.#model.steps.map((s) => this.#step(s, labels.get(s.filter)!)));
      if (this.#model.steps.length === 0) this.#steps.append(el('li', { className: 'empty' }, t.noEffects));
      const exportButton = el('button', { id: 'export', type: 'button', part: 'export', textContent: t.export });
      exportButton.addEventListener('click', () => this.#track(this.#export().catch((e) => this.#fail(e))));

      this.#root.replaceChildren(
        el('style', { textContent: STYLE }),
        el(
          'div',
          { part: 'root' },
          el('div', { className: 'picture' }, this.#viewport, ...(this.#strip ? [this.#strip.root] : [])),
          el(
            'div',
            { part: 'inspector' },
            el('div', { className: 'buttons', part: 'toolbar' }, this.#undo, this.#redo, this.#compare, this.#split, this.#zoomOut, this.#zoomFit, this.#zoomIn),
            ...(this.hasAttribute('histogram') ? [this.#histogram] : []),
            this.#geometrySection(),
            this.#maskSection(undefined),
            this.#effectMenu(),
            this.#steps,
            exportButton,
            this.#status,
          ),
        ),
      );
      this.#refresh();
      this.#showStrip();
      this.#showOverlays();
      if (focused) {
        const again = this.#root.getElementById(focused);
        (again && !(again as HTMLButtonElement).disabled ? again : this.#root.getElementById('add'))?.focus();
      }
    }
  });
}

/** A point given for an object, normalised to the picture; `positive: false` leaves that part out. */
export interface ObjectPoint {
  readonly x: number;
  readonly y: number;
  readonly positive: boolean;
}

/**
 * Finds the object at `points` in `image` (the original as framed, linear and premultiplied) and
 * answers with its mask added to `base`, at the same size; undefined selects nothing.
 */
export type ObjectSelection = (request: { readonly image: LinearImage; readonly base: RasterMaskData; readonly points: readonly ObjectPoint[] }) => Promise<RasterMaskData | undefined>;

/**
 * Removes what `hole` (0 to 1, at the size of `image`) selects from `image`, the original as framed (linear and
 * premultiplied), and answers with the picture without it. A `hole` in the answer (say, one grown to cover
 * the object's soft edge) becomes the step's mask.
 */
export type AreaFill = (request: { readonly image: LinearImage; readonly hole: RasterMaskData }) => Promise<{ readonly filled: LinearImage; readonly hole?: RasterMaskData }>;

/** The depth map of `image`, the original as framed: grey, 1 = near, at any size. */
export type DepthEstimation = (request: { readonly image: LinearImage }) => Promise<LinearImage>;

/** The element's public surface (what `document.querySelector('rullino-editor')` gives you). */
export interface RullinoEditor extends HTMLElement {
  /** The edit document of what the user did; setting it replaces the edit (throws a `ParseError` on a bad one, the current edit stays). Version 3, one chain. */
  document: unknown;
  /** The picture to edit. */
  image: ImageData | ImageBitmap | Blob;
  /** Replaces the interface's texts (a partial object is merged over the English ones). */
  strings: EditorStrings | Partial<EditorStrings>;
  /**
   * The LUTs documents may name besides the looks: those given to `addLut` and the files the user loaded
   * (`lut:<title>`). A document holds only the name: whoever renders it elsewhere needs these tables.
   */
  readonly luts: LutLibrary;
  /** Adds a named LUT, before opening a document that uses it. A name keeps its table: throws for another one. */
  addLut(name: string, lut: Lut): void;
  /** Selects objects for a brush mask (e.g. with SAM of `@rullino/ml`). The Object tool is offered once this is set. */
  selectObject: ObjectSelection | undefined;
  /** Fills a hole in the picture (e.g. with MI-GAN of `@rullino/ml`). *Remove object* is offered once this is set. */
  fillArea: AreaFill | undefined;
  /** Estimates depth (e.g. with Depth Anything of `@rullino/ml`). *Lens blur* is offered once this is set. */
  estimateDepth: DepthEstimation | undefined;
  /**
   * The images documents may name: those given to `addImage`, and the fills and depth maps computed here
   * (`fill:…`, `depth:…`). A document holds only the name: keep these pixels with it.
   */
  readonly images: ImageLibrary;
  /** Adds a named image, before opening a document that uses it. A name keeps its image: throws for another one. */
  addImage(name: string, image: LinearImage): void;
  /** Resolves when the preview shows the latest state. */
  whenRendered(): Promise<void>;
  addStep(filter: string): void;
  /** Takes back the user's last edit, or makes it again; both fire `change`. */
  undo(): void;
  redo(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'rullino-editor': RullinoEditor;
  }
}
