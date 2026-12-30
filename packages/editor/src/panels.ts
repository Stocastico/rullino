// The panels that are not about a filter's params: crop and rotate, and the mask of a step. What
// has a place on the picture (the crop, a gradient, a brush stroke) is edited there by the overlays.
import { createRasterMask, fitWithin, flipGeometry, geometryFrame, IDENTITY_GEOMETRY, turnGeometry, type Geometry, type Mask } from '@rullino/core';
import { fitAspect } from './crop-overlay';
import { el } from './dom';
import type { MaskTool } from './mask-tools';
import { checkbox, menu, slider, type Edits } from './inspector';
import type { EditorStrings } from './strings';

const FULL = IDENTITY_GEOMETRY.crop;
const ASPECTS = { '1:1': 1, '4:3': 4 / 3, '3:2': 3 / 2, '16:9': 16 / 9 } as const;
export type Aspect = 'free' | 'original' | keyof typeof ASPECTS;

/** The size of the picture as the crop sees it: turned, not cropped. */
export function frameSize(g: Geometry, w: number, h: number): [number, number] {
  const f = geometryFrame({ ...g, crop: FULL }, w, h);
  return [f.width, f.height];
}

/** The width / height a choice of proportions keeps the crop to; undefined leaves it free. */
export function aspectRatio(aspect: Aspect, [w, h]: readonly [number, number]): number | undefined {
  return aspect === 'free' ? undefined : aspect === 'original' ? w / h : ASPECTS[aspect];
}

export interface GeometryHost {
  readonly strings: EditorStrings;
  /** The current geometry, read at each use: the crop also changes on the picture, without a rebuild of the panel. */
  readonly geometry: Geometry;
  /** What of the geometry is being edited on the picture. */
  readonly editing: 'crop' | 'perspective' | undefined;
  readonly aspect: Aspect;
  /** The picture's size, undefined before there is one. */
  readonly size: readonly [number, number] | undefined;
  readonly edits: Edits<Geometry>;
  /** A change made with a button. */
  set(g: Geometry): void;
  edit(what: 'crop' | 'perspective' | undefined): void;
  chooseAspect(a: Aspect): void;
}

export function geometryPanel(host: GeometryHost): Node[] {
  const t = host.strings;
  const button = (id: string, text: string, label: string, next: (g: Geometry) => Geometry) => {
    const b = el('button', { id, type: 'button', textContent: text, title: label, attrs: { 'aria-label': label } });
    b.addEventListener('click', () => host.set(next(host.geometry)));
    return b;
  };
  const onPicture = (what: 'crop' | 'perspective') => {
    const b = el('button', { id: `g-${what}`, type: 'button', textContent: t[what], disabled: !host.size, attrs: { 'aria-pressed': String(host.editing === what) } });
    b.addEventListener('click', () => host.edit(host.editing === what ? undefined : what));
    return b;
  };
  return [
    // Turns and flips act on what is shown: crop, perspective and straighten follow the content.
    el(
      'div',
      { className: 'buttons' },
      button('g-left', '⟲', t.rotateLeft, (g) => turnGeometry(g, 'ccw')),
      button('g-right', '⟳', t.rotateRight, (g) => turnGeometry(g, 'cw')),
      button('g-h', '⇋', t.flipHorizontal, (g) => flipGeometry(g, 'h')),
      button('g-v', '⇵', t.flipVertical, (g) => flipGeometry(g, 'v')),
      button('g-reset', t.resetGeometry, `${t.resetGeometry}: ${t.geometry}`, () => IDENTITY_GEOMETRY),
    ),
    slider({ id: 'g-straighten', name: 'straighten', label: t.straighten, min: -45, max: 45, step: 0.1, value: host.geometry.straighten }, { live: (straighten) => host.edits.live({ ...host.geometry, straighten }), commit: () => host.edits.commit() }),
    menu({ id: 'g-aspect', name: 'aspect', label: t.aspect, options: { free: t.aspectFree, original: t.aspectOriginal, ...Object.fromEntries(Object.keys(ASPECTS).map((k) => [k, k])) }, value: host.aspect }, (value) => {
      host.chooseAspect(value as Aspect);
      if (!host.size) return;
      const g = host.geometry;
      const size = frameSize(g, ...host.size);
      const ratio = aspectRatio(value as Aspect, size);
      if (ratio !== undefined) host.set({ ...g, crop: fitAspect(g.crop, ...size, ratio) });
    }),
    el('div', { className: 'buttons control' }, onPicture('crop'), onPicture('perspective')),
  ];
}

/** Brush masks are drawn at the proportions of the picture (so dabs stay round), at up to this many pixels. */
const BRUSH_SIDE = 1024;

export type MaskKind = 'none' | 'selection' | 'linear' | 'radial' | 'brush';

/** The size of a brush mask's raster for a picture of w x h pixels under a geometry. */
export function brushRaster(g: Geometry, w: number, h: number): [number, number] {
  const f = geometryFrame(g, w, h);
  return fitWithin(f.width, f.height, BRUSH_SIDE);
}

/** A new mask of a kind, keeping the inversion and opacity of the one it replaces. */
export function newMask(kind: Exclude<MaskKind, 'none' | 'selection'>, old: Mask | undefined, raster: readonly [number, number]): Mask {
  const keep = { ...(old?.invert ? { invert: true } : {}), ...(old?.opacity !== undefined ? { opacity: old.opacity } : {}) };
  if (kind === 'linear') return { kind, from: [0.5, 0.25], to: [0.5, 0.75], ...keep };
  if (kind === 'radial') return { kind, center: [0.5, 0.5], radius: [0.3, 0.3], feather: 0.5, ...keep };
  return { kind: 'raster', raster: createRasterMask(...raster), ...keep };
}

/** The brush, shared by the masks of an editor: a tool, not part of the document. */
export interface Brush {
  tool: MaskTool;
  /** The wand's settings (see `WandSettings`). */
  tolerance: number;
  contiguous: boolean;
  /** In units of the picture's longer side. */
  radius: number;
  hardness: number;
}

export interface MaskHost {
  readonly strings: EditorStrings;
  /** Whether the step acts on the shared selection; undefined where that is not a choice. */
  readonly shared: boolean | undefined;
  editSelection(): void;
  /** The step's current mask (or the selection itself), read at each use: it also changes on the picture, without a rebuild of the panel. */
  readonly mask: Mask | undefined;
  readonly brush: Brush;
  /** Whether the step's filter cannot do without a mask. */
  readonly required: boolean;
  /** Whether this mask is the one shown on the picture. */
  readonly editing: boolean;
  readonly size: readonly [number, number] | undefined;
  readonly edits: Edits<Mask>;
  choose(kind: MaskKind): void;
  set(mask: Mask): void;
  edit(on: boolean): void;
  /** Whether the page gave a way to select objects. */
  readonly objects: boolean;
  chooseTool(tool: MaskTool): void;
  refine(): void;
}

export function maskPanel(host: MaskHost, uid: number): Node[] {
  const { strings: t } = host;
  const m = host.mask;
  const id = (name: string) => `m${uid}-${name}`;
  const kinds = { ...(host.required ? {} : { none: t.maskNone }), ...(host.shared === undefined ? {} : { selection: t.selectionUse }), linear: t.maskLinear, radial: t.maskRadial, ...(host.size || m?.kind === 'raster' ? { brush: t.maskBrush } : {}) };
  const kind = menu({ id: id('kind'), name: 'mask', label: t.mask, options: kinds, value: host.shared ? 'selection' : !m ? 'none' : m.kind === 'raster' ? 'brush' : m.kind }, (k) => host.choose(k as MaskKind));
  if (host.shared) {
    const edit = el('button', { id: id('edit-selection'), type: 'button', textContent: t.selectionEdit });
    edit.addEventListener('click', () => host.editSelection());
    return [kind, el('div', { className: 'buttons control' }, edit)];
  }
  if (!m) return [kind];
  const edit = el('button', { id: id('edit'), type: 'button', textContent: t.maskEdit, attrs: { 'aria-pressed': String(host.editing) } });
  edit.addEventListener('click', () => host.edit(!host.editing));
  const changed = (change: object) => ({ ...host.mask, ...change }) as Mask;
  const live = (change: object) => host.edits.live(changed(change));
  const unit = (name: string, label: string, value: number, f: (v: number) => void) =>
    slider({ id: id(name), name: `mask-${name}`, label, min: 0, max: 1, step: 0.01, value }, { live: f, commit: () => host.edits.commit() });
  const out: Node[] = [
    kind,
    el('div', { className: 'buttons control' }, edit),
    checkbox({ id: id('invert'), name: 'mask-invert', label: t.maskInvert, checked: m.invert === true }, (invert) => host.set(changed({ invert }))),
    unit('opacity', t.maskOpacity, m.opacity ?? 1, (opacity) => live({ opacity })),
  ];
  if (m.kind === 'radial') out.push(unit('feather', t.maskFeather, m.feather, (feather) => live({ feather })));
  if (m.kind === 'raster') {
    const { brush } = host;
    const button = (name: string, text: string, onClick: () => void, pressed?: boolean) => {
      const b = el('button', { id: id(name), type: 'button', textContent: text, ...(pressed === undefined ? {} : { attrs: { 'aria-pressed': String(pressed) } }) });
      b.addEventListener('click', onClick);
      return b;
    };
    const tools: Record<MaskTool, string> = { paint: t.toolPaint, erase: t.brushErase, rect: t.toolRectangle, ellipse: t.toolEllipse, lasso: t.toolLasso, wand: t.toolWand, object: t.toolObject };
    const offered = (Object.keys(tools) as MaskTool[]).filter((k) => k !== 'object' || host.objects);
    out.push(el('div', { className: 'buttons control', attrs: { role: 'group', 'aria-label': t.maskBrush } }, ...offered.map((k) => button(`tool-${k}`, tools[k], () => host.chooseTool(k), brush.tool === k))));
    const hint = (text: string) => el('p', { className: 'hint' }, text);
    if (brush.tool === 'paint' || brush.tool === 'erase') {
      out.push(
        slider({ id: id('size'), name: 'brush-size', label: t.brushSize, min: 0.01, max: 0.25, step: 0.01, value: brush.radius }, { live: (v) => void (brush.radius = v), commit() {} }),
        slider({ id: id('hardness'), name: 'brush-hardness', label: t.brushHardness, min: 0, max: 1, step: 0.01, value: brush.hardness }, { live: (v) => void (brush.hardness = v), commit() {} }),
      );
    } else if (brush.tool === 'wand') {
      out.push(
        slider({ id: id('tolerance'), name: 'wand-tolerance', label: t.wandTolerance, min: 0, max: 1, step: 0.01, value: brush.tolerance }, { live: (v) => void (brush.tolerance = v), commit() {} }),
        checkbox({ id: id('contiguous'), name: 'wand-contiguous', label: t.wandContiguous, checked: brush.contiguous }, (on) => void (brush.contiguous = on)),
        hint(t.wandHint),
      );
    } else if (brush.tool === 'object') out.push(hint(t.objectHint), button('new-object', t.objectNew, () => host.chooseTool('object')));
    else out.push(hint(t.shapeHint));
    out.push(el('div', { className: 'buttons control' }, button('refine', t.maskRefine, () => host.refine()), button('clear', t.maskClear, () => host.set(changed({ raster: createRasterMask(m.raster.width, m.raster.height) })))));
  }
  return out;
}
