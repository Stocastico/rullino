// The editor's state, free of the DOM so it can be tested in Node: an ordered list of steps (filter
// id + the params that differ from the defaults, and its mask) plus the parts of a document the editor
// does not edit (output), which it carries through unchanged: opening a document and saving it back
// must never lose anything, whether or not the inspector has a widget for it. Every function returns a new model.
import { parseChain, resolveParams, serializeChain, type EditDocument, type Geometry, type Mask, type OutputSettings, type Param, type Step } from '@rullino/core';
import { filters } from '@rullino/filters';
import { lookLutRef, resolveLookLut } from '@rullino/presets';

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

/** A control the inspector can draw for one parameter. */
export type Control =
  | { readonly kind: 'slider'; readonly key: string; readonly label: string; readonly description: string; readonly min: number; readonly max: number; readonly step: number; readonly default: number; readonly integer: boolean }
  | { readonly kind: 'switch'; readonly key: string; readonly label: string; readonly description: string; readonly default: boolean }
  | { readonly kind: 'select'; readonly key: string; readonly label: string; readonly description: string; readonly options: Readonly<Record<string, string>>; readonly default: string };

const filterOf = (id: string) => {
  const f = filters.find((x) => x.id === id);
  if (!f) throw new Error(`unknown filter "${id}"`);
  return f;
};

/** The filters the editor offers, in registry order, with their labels. */
export const availableFilters = () => filters.map((f) => ({ id: f.id, label: f.label, category: f.category }));

/** The controls for a filter's params. Params that need a richer widget (curves, kernels, LUTs, images, colours) are left out for now. */
export function controlsFor(id: string): Control[] {
  const out: Control[] = [];
  for (const [key, p] of Object.entries(filterOf(id).params as Record<string, Param>)) {
    const base = { key, label: p.label ?? key, description: p.description ?? '' };
    if (p.type === 'float' || p.type === 'int') out.push({ ...base, kind: 'slider', min: p.min, max: p.max, step: p.type === 'int' ? 1 : p.step, default: p.default, integer: p.type === 'int' });
    else if (p.type === 'bool') out.push({ ...base, kind: 'switch', default: p.default });
    else if (p.type === 'enum') out.push({ ...base, kind: 'select', options: p.options, default: p.default });
  }
  return out;
}

/** LUTs and images are compared by identity (as the pipeline caches them), everything else by value. */
const isDefault = (p: Param, v: unknown) => v === p.default || (p.type !== 'lut' && p.type !== 'image' && JSON.stringify(v) === JSON.stringify(p.default));

export const emptyModel = (): EditorModel => ({ steps: [], next: 1 });

export function addStep(m: EditorModel, filter: string): EditorModel {
  filterOf(filter);
  return { ...m, steps: [...m.steps, { uid: m.next, filter, params: {}, enabled: true }], next: m.next + 1 };
}

const update = (m: EditorModel, uid: number, f: (s: ModelStep) => ModelStep): EditorModel => {
  if (!m.steps.some((s) => s.uid === uid)) throw new Error(`no step ${uid}`);
  return { ...m, steps: m.steps.map((s) => (s.uid === uid ? f(s) : s)) };
};

/** Sets a param; a number is clamped to the schema's range, a value equal to the default removes the param. */
export function setParam(m: EditorModel, uid: number, key: string, value: number | boolean | string): EditorModel {
  return update(m, uid, (s) => {
    const c = controlsFor(s.filter).find((x) => x.key === key);
    if (!c) throw new Error(`filter "${s.filter}" has no editable parameter "${key}" (unknown parameter "${key}")`);
    let v = value;
    if (c.kind === 'slider') v = Math.min(c.max, Math.max(c.min, c.integer ? Math.round(Number(value)) : Number(value)));
    const { [key]: _old, ...rest } = s.params;
    return { ...s, params: v === c.default ? rest : { ...rest, [key]: v } };
  });
}

export const setEnabled = (m: EditorModel, uid: number, enabled: boolean) => update(m, uid, (s) => ({ ...s, enabled }));

export function moveStep(m: EditorModel, uid: number, by: -1 | 1): EditorModel {
  const i = m.steps.findIndex((s) => s.uid === uid);
  const j = i + by;
  if (i < 0 || j < 0 || j >= m.steps.length) return m;
  const steps = [...m.steps];
  [steps[i], steps[j]] = [steps[j]!, steps[i]!];
  return { ...m, steps };
}

export const removeStep = (m: EditorModel, uid: number): EditorModel => ({ ...m, steps: m.steps.filter((s) => s.uid !== uid) });

/** The model as chain steps (what a renderer or `serializeChain` takes). */
export function toSteps(m: EditorModel): Step[] {
  return m.steps.map((s) => ({ filter: filterOf(s.filter), params: s.params, ...(s.enabled ? {} : { enabled: false }), ...(s.mask ? { mask: s.mask } : {}) }));
}

/** The model as an edit document (version 3, one chain), with the geometry and output it was read with. */
export function toDocument(m: EditorModel): EditDocument {
  return serializeChain(toSteps(m), { ...(m.geometry ? { geometry: m.geometry } : {}), ...(m.output ? { output: m.output } : {}), lutRef: lookLutRef });
}

/** Reads a document the editor can show: one chain on one input, any version. A graph is refused by name. */
export function fromDocument(doc: unknown): EditorModel {
  const { steps, geometry, output } = parseChain(doc, { filters, resolveLut: resolveLookLut });
  return {
    steps: steps.map((s, i) => {
      const schema = s.filter.params as Record<string, Param>;
      const values = resolveParams(schema, (s.params ?? {}) as never) as Record<string, unknown>;
      const params = Object.fromEntries(Object.entries(values).filter(([k, v]) => !isDefault(schema[k]!, v)));
      return { uid: i + 1, filter: s.filter.id, params, enabled: s.enabled !== false, ...(s.mask ? { mask: s.mask } : {}) };
    }),
    next: steps.length + 1,
    ...(geometry ? { geometry } : {}),
    ...(output ? { output } : {}),
  };
}
