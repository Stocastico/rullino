// The editor's state, free of the DOM so it can be tested in Node: an ordered list of steps (filter
// id + the params that differ from the defaults, and its mask) plus the parts of a document the editor
// does not edit (output), which it carries through unchanged: opening a document and saving it back
// must never lose anything, whether or not the inspector has a widget for it. Every function returns a new model.
import { isIdentityGeometry, parseChain, resolveParams, serializeChain, validateGeometry, type CurvePoints, type EditDocument, type Geometry, type Mask, type OutputSettings, type Param, type Step, type Lut } from '@rullino/core';
import { validateMask } from '@rullino/core/internal';
import { filters } from '@rullino/filters';
import { looks, lookLutRef, resolveLookLut } from '@rullino/presets';

export interface ModelStep {
  /** Stable within a model: what the UI addresses a step by. */
  readonly uid: number;
  readonly filter: string;
  /** Only the params that differ from their defaults, of any type (a look's LUT is the `Lut` itself). */
  readonly params: Readonly<Record<string, unknown>>;
  readonly enabled: boolean;
  /** Where the step acts; the whole picture without one. */
  readonly mask?: Mask;
}

export interface EditorModel {
  readonly steps: readonly ModelStep[];
  readonly geometry?: Geometry;
  readonly output?: OutputSettings;
  readonly next: number;
}

interface ControlBase {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  /** Params that share a group are shown together. */
  readonly group?: string;
}

/** A control the inspector can draw for one parameter. */
export type Control =
  | (ControlBase & { readonly kind: 'slider'; readonly min: number; readonly max: number; readonly step: number; readonly default: number; readonly integer: boolean })
  | (ControlBase & { readonly kind: 'switch'; readonly default: boolean })
  | (ControlBase & { readonly kind: 'select'; readonly options: Readonly<Record<string, string>>; readonly default: string })
  /** Straight sRGB-encoded [r, g, b] in [0, 1]. */
  | (ControlBase & { readonly kind: 'color'; readonly default: readonly [number, number, number] })
  /** `size` x `size` weights, row by row. */
  | (ControlBase & { readonly kind: 'kernel'; readonly size: number; readonly default: readonly number[] })
  | (ControlBase & { readonly kind: 'curve'; readonly default: CurvePoints })
  /** A LUT, chosen among the looks: `options` maps a reference (`look:<id>`) to the look's name; '' is none. */
  | (ControlBase & { readonly kind: 'look'; readonly options: Readonly<Record<string, string>>; readonly default: '' });

/** LUTs by the name documents refer to them with, on top of the looks (`look:<id>`). */
export type LutLibrary = Readonly<Record<string, Lut>>;

/** The LUT a name stands for: a look's, or one of the page's. */
export const resolveLut = (ref: string, luts: LutLibrary = {}): Lut | undefined => resolveLookLut(ref) ?? (Object.hasOwn(luts, ref) ? luts[ref] : undefined);

const lutRef = (lut: Lut, luts: LutLibrary): string | undefined => lookLutRef(lut) ?? Object.keys(luts).find((name) => luts[name] === lut);

const filterOf = (id: string) => {
  const f = filters.find((x) => x.id === id);
  if (!f) throw new Error(`unknown filter "${id}"`);
  return f;
};

const schemaOf = (id: string) => filterOf(id).params as Record<string, Param>;

/** The filters the editor offers, in registry order, with their labels (not those fed an image computed elsewhere, which a document cannot carry). */
export const availableFilters = () =>
  filters.filter((f) => !Object.values(f.params as Record<string, Param>).some((p) => p.type === 'image')).map((f) => ({ id: f.id, label: f.label, category: f.category }));

/** The controls for a filter's params, in schema order. Image params have none: they are computed elsewhere. */
export function controlsFor(id: string): Control[] {
  const out: Control[] = [];
  for (const [key, p] of Object.entries(schemaOf(id))) {
    const base = { key, label: p.label ?? key, description: p.description ?? '', ...(p.group ? { group: p.group } : {}) };
    if (p.type === 'float' || p.type === 'int') out.push({ ...base, kind: 'slider', min: p.min, max: p.max, step: p.type === 'int' ? 1 : p.step, default: p.default, integer: p.type === 'int' });
    else if (p.type === 'bool') out.push({ ...base, kind: 'switch', default: p.default });
    else if (p.type === 'enum') out.push({ ...base, kind: 'select', options: p.options, default: p.default });
    else if (p.type === 'color') out.push({ ...base, kind: 'color', default: p.default });
    else if (p.type === 'kernel') out.push({ ...base, kind: 'kernel', size: p.size, default: p.default });
    else if (p.type === 'curve') out.push({ ...base, kind: 'curve', default: p.default });
    else if (p.type === 'lut') out.push({ ...base, kind: 'look', options: Object.fromEntries(looks.map((l) => [`look:${l.id}`, l.label])), default: '' });
  }
  return out;
}

/** The value a control shows for a param of a step: the step's own or the default; for a LUT its name (a look's, or one in `luts`). */
export function paramValue(step: ModelStep, key: string, luts: LutLibrary = {}): unknown {
  const p = schemaOf(step.filter)[key];
  if (!p) throw new Error(`filter "${step.filter}" has no parameter "${key}"`);
  const v = step.params[key] ?? p.default;
  return p.type === 'lut' ? (lutRef(v as Lut, luts) ?? '') : v;
}

/** LUTs and images are compared by identity (as the pipeline caches them), everything else by value. */
const isDefault = (p: Param, v: unknown) => v === p.default || (p.type !== 'lut' && p.type !== 'image' && JSON.stringify(v) === JSON.stringify(p.default));

export const emptyModel = (): EditorModel => ({ steps: [], next: 1 });

const needsMask = (id: string) => (filterOf(id) as { usesMask?: boolean }).usesMask === true;

/** Adds a step at the end. A filter that works on a masked area (inpainting) starts with one in the middle. */
export function addStep(m: EditorModel, filter: string): EditorModel {
  const mask: { mask?: Mask } = needsMask(filter) ? { mask: { kind: 'radial', center: [0.5, 0.5], radius: [0.1, 0.1], feather: 0 } } : {};
  return { ...m, steps: [...m.steps, { uid: m.next, filter, params: {}, enabled: true, ...mask }], next: m.next + 1 };
}

const update = (m: EditorModel, uid: number, f: (s: ModelStep) => ModelStep): EditorModel => {
  if (!m.steps.some((s) => s.uid === uid)) throw new Error(`no step ${uid}`);
  return { ...m, steps: m.steps.map((s) => (s.uid === uid ? f(s) : s)) };
};

/**
 * Sets a param (a LUT by its name, a look's or one in `luts`, '' for none): a number is clamped to the schema's
 * range, a malformed value throws, and a value equal to the default removes the param.
 */
export function setParam(m: EditorModel, uid: number, key: string, value: unknown, luts: LutLibrary = {}): EditorModel {
  return update(m, uid, (s) => {
    const p = schemaOf(s.filter)[key];
    if (!p || p.type === 'image') throw new Error(`filter "${s.filter}" has no editable parameter "${key}" (unknown parameter "${key}")`);
    let v = value;
    if (p.type === 'lut') {
      v = value === '' ? p.default : resolveLut(String(value), luts);
      if (!v) throw new Error(`unknown look "${value}"`);
    } else v = (resolveParams({ [key]: p }, { [key]: value } as never) as Record<string, unknown>)[key];
    const { [key]: _old, ...rest } = s.params;
    return { ...s, params: isDefault(p, v) ? rest : { ...rest, [key]: v } };
  });
}

/** Restricts a step to a mask, or removes it with `undefined`. Throws on an invalid mask, and for a filter that cannot do without one. */
export function setMask(m: EditorModel, uid: number, mask: Mask | undefined): EditorModel {
  if (mask) validateMask(mask);
  return update(m, uid, (s) => {
    if (!mask && needsMask(s.filter)) throw new Error(`filter "${s.filter}" needs a mask`);
    const { mask: _old, ...rest } = s;
    return mask ? { ...rest, mask } : rest;
  });
}

/** Crop, turns, flips, straighten and perspective of the whole picture; the identity removes them. */
export function setGeometry(m: EditorModel, geometry: Geometry): EditorModel {
  validateGeometry(geometry);
  const { geometry: _old, ...rest } = m;
  return isIdentityGeometry(geometry) ? rest : { ...rest, geometry };
}

export const setEnabled = (m: EditorModel, uid: number, enabled: boolean) => update(m, uid, (s) => ({ ...s, enabled }));

/** Moves a step so that it ends up at index `to`; anywhere outside the list changes nothing. */
export function placeStep(m: EditorModel, uid: number, to: number): EditorModel {
  const from = m.steps.findIndex((s) => s.uid === uid);
  if (from < 0 || to < 0 || to >= m.steps.length || to === from) return m;
  const steps = [...m.steps];
  steps.splice(to, 0, ...steps.splice(from, 1));
  return { ...m, steps };
}

export const moveStep = (m: EditorModel, uid: number, by: -1 | 1): EditorModel => placeStep(m, uid, m.steps.findIndex((s) => s.uid === uid) + by);

export const removeStep = (m: EditorModel, uid: number): EditorModel => ({ ...m, steps: m.steps.filter((s) => s.uid !== uid) });

/** The model as chain steps (what a renderer or `serializeChain` takes). */
export function toSteps(m: EditorModel): Step[] {
  return m.steps.map((s) => ({ filter: filterOf(s.filter), params: s.params, ...(s.enabled ? {} : { enabled: false }), ...(s.mask ? { mask: s.mask } : {}) }));
}

/** The model as an edit document (version 3, one chain), with the geometry and output it was read with. LUTs that are not a look's need their names in `luts`. */
export function toDocument(m: EditorModel, luts: LutLibrary = {}): EditDocument {
  return serializeChain(toSteps(m), { ...(m.geometry ? { geometry: m.geometry } : {}), ...(m.output ? { output: m.output } : {}), lutRef: (lut) => lutRef(lut, luts) });
}

/** Reads a document the editor can show: one chain on one input, any version. A graph is refused by name. */
export function fromDocument(doc: unknown, luts: LutLibrary = {}): EditorModel {
  const { steps, geometry, output } = parseChain(doc, { filters, resolveLut: (ref) => resolveLut(ref, luts) });
  return {
    steps: steps.map((s, i) => {
      const schema = schemaOf(s.filter.id);
      const values = resolveParams(schema, (s.params ?? {}) as never) as Record<string, unknown>;
      const params = Object.fromEntries(Object.entries(values).filter(([k, v]) => !isDefault(schema[k]!, v)));
      return { uid: i + 1, filter: s.filter.id, params, enabled: s.enabled !== false, ...(s.mask ? { mask: s.mask } : {}) };
    }),
    next: steps.length + 1,
    ...(geometry ? { geometry } : {}),
    ...(output ? { output } : {}),
  };
}
