// The widgets of a step's params, one per control of `controlsFor`. Each reports edits to an `Edits`:
// `live` while the user is still at it (a slider moving, a colour being picked), `commit` when done.
import type { CurvePoints } from '@rullino/core';
import { renderCurveEditor } from './curve-editor';
import { el } from './dom';
import { controlsFor, paramValue, type Control, type LutLibrary, type ModelStep } from './model';
import type { EditorStrings, FilterStrings } from './strings';

export interface Edits<T> {
  live(value: T): void;
  commit(): void;
}

export interface SliderOptions {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly title?: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
}

export function slider(o: SliderOptions, edits: Edits<number>): HTMLElement {
  const out = el('output', {}, String(o.value));
  out.htmlFor.add(o.id);
  const input = el('input', { id: o.id, name: o.name, type: 'range', min: String(o.min), max: String(o.max), step: String(o.step), value: String(o.value) });
  input.addEventListener('input', () => {
    out.textContent = input.value;
    edits.live(Number(input.value));
  });
  input.addEventListener('change', () => edits.commit());
  return el('div', { className: 'control' }, el('label', { htmlFor: o.id, title: o.title ?? '' }, o.label), input, out);
}

export function checkbox(o: { id: string; name: string; label: string; title?: string; checked: boolean }, onChange: (checked: boolean) => void): HTMLElement {
  const input = el('input', { id: o.id, name: o.name, type: 'checkbox', checked: o.checked });
  input.addEventListener('change', () => onChange(input.checked));
  return el('div', { className: 'control inline' }, el('label', { htmlFor: o.id, title: o.title ?? '' }, o.label), input);
}

export function menu(o: { id: string; name: string; label: string; title?: string; options: Readonly<Record<string, string>>; value: string }, onChange: (value: string) => void): HTMLElement {
  const select = el('select', { id: o.id, name: o.name });
  for (const [value, text] of Object.entries(o.options)) select.append(el('option', { value }, text));
  select.value = o.value;
  select.addEventListener('change', () => onChange(select.value));
  return el('div', { className: 'control' }, el('label', { htmlFor: o.id, title: o.title ?? '' }, o.label), select);
}

const hex = (c: readonly number[]) => `#${c.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;

/** What the inspector needs to know of the element it is in. */
export interface InspectorHost {
  readonly strings: EditorStrings;
  /** Which `<details>` are open, by key: the inspector is rebuilt, what the user opened stays open. */
  readonly open: Set<string>;
  /** The curve shown for each step that has several, by the step's uid. */
  readonly curveTab: Map<number, string>;
  /** The page's LUTs, offered next to the looks. */
  readonly luts: LutLibrary;
  /** Reads a LUT file and sets it. */
  loadLut(uid: number, key: string, file: File): void;
  edits(uid: number, key: string): Edits<unknown>;
  /** An edit made by dragging, or by arrow keys: done when the pointer is released, or at once without one. */
  dragged(uid: number, key: string, value: unknown): void;
}

/** A `<details>` that remembers across rebuilds whether it is open. */
export function section(host: Pick<InspectorHost, 'open'>, key: string, title: string, ...children: Node[]): HTMLDetailsElement {
  const node = el('details', { open: host.open.has(key) }, el('summary', { id: `d-${key}` }, title), ...children);
  node.addEventListener('toggle', () => (node.open ? host.open.add(key) : host.open.delete(key)));
  return node;
}

function widget(host: InspectorHost, step: ModelStep, c: Exclude<Control, { kind: 'curve' }>): HTMLElement {
  const base = { id: `s${step.uid}-${c.key}`, name: c.key, label: c.label, title: c.description };
  const value = paramValue(step, c.key, host.luts);
  const edits = host.edits(step.uid, c.key);
  const set = (v: unknown) => {
    edits.live(v);
    edits.commit();
  };
  switch (c.kind) {
    case 'slider':
      return slider({ ...base, min: c.min, max: c.max, step: c.step, value: value as number }, edits);
    case 'switch':
      return checkbox({ ...base, checked: value as boolean }, set);
    case 'select':
      return menu({ ...base, options: c.options, value: value as string }, set);
    case 'look': {
      const own = Object.fromEntries(Object.keys(host.luts).map((name) => [name, name.replace(/^lut:/, '')]));
      const file = el('input', { id: `${base.id}-file`, name: `${c.key}-file`, type: 'file', accept: '.cube,.3dl,image/*' });
      file.addEventListener('change', () => file.files?.[0] && host.loadLut(step.uid, c.key, file.files[0]));
      return el(
        'div',
        {},
        menu({ ...base, options: { '': host.strings.noLook, ...c.options, ...own }, value: value as string }, set),
        el('div', { className: 'control' }, el('label', { htmlFor: file.id }, host.strings.lutFile), file),
      );
    }
    case 'color': {
      // <input type=color> speaks #rrggbb, i.e. 8-bit sRGB: the param's own encoding.
      const input = el('input', { id: base.id, name: c.key, type: 'color', value: hex(value as readonly number[]) });
      input.addEventListener('input', () => edits.live([1, 3, 5].map((i) => parseInt(input.value.slice(i, i + 2), 16) / 255)));
      input.addEventListener('change', () => edits.commit());
      return el('div', { className: 'control inline' }, el('label', { htmlFor: base.id, title: c.description }, c.label), input);
    }
    case 'kernel': {
      const weights = [...(value as readonly number[])];
      const grid = el('div', { className: 'kernel', title: c.description, attrs: { role: 'group', 'aria-label': c.label } });
      grid.style.gridTemplateColumns = `repeat(${c.size}, 1fr)`;
      weights.forEach((w, i) => {
        const at = `${host.strings.row} ${Math.floor(i / c.size) + 1}, ${host.strings.column} ${(i % c.size) + 1}`;
        const cell = el('input', { id: `${base.id}-${i}`, name: `${c.key}-${i}`, type: 'number', step: 'any', value: String(w), attrs: { 'aria-label': `${c.label}: ${at}` } });
        cell.addEventListener('input', () => {
          if (!Number.isFinite(cell.valueAsNumber)) return; // half typed ("-", "")
          weights[i] = cell.valueAsNumber;
          edits.live([...weights]);
        });
        cell.addEventListener('change', () => edits.commit());
        grid.append(cell);
      });
      return el('div', { className: 'control' }, grid);
    }
  }
}

/** The curves of a step share one editor; buttons choose the channel. */
function curveWidget(host: InspectorHost, step: ModelStep, curves: readonly Extract<Control, { kind: 'curve' }>[]): HTMLElement {
  const shown = curves.find((c) => c.key === host.curveTab.get(step.uid)) ?? curves[0]!;
  const points = new Map(curves.map((c) => [c.key, paramValue(step, c.key) as CurvePoints]));
  const box = el('div', { className: 'curve-host' });
  const show = (c: (typeof curves)[number]) => {
    host.curveTab.set(step.uid, c.key);
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(curves[i] === c)));
    renderCurveEditor(
      box,
      points.get(c.key)!,
      c.label,
      (next) => {
        points.set(c.key, next);
        host.dragged(step.uid, c.key, next);
      },
      (i, x, y) => `${c.label}, ${host.strings.curvePoint} ${i + 1}: ${x.toFixed(2)}, ${y.toFixed(2)}`,
    );
  };
  const buttons = curves.map((c) => {
    const b = el('button', { id: `s${step.uid}-tab-${c.key}`, type: 'button', textContent: c.label, title: c.description });
    b.addEventListener('click', () => show(c));
    return b;
  });
  show(shown);
  return el('div', { className: 'curve' }, ...(curves.length > 1 ? [el('div', { className: 'buttons' }, ...buttons)] : []), box);
}

/** A control with the texts the page gave for it. */
function translated<C extends Control>(c: C, filter: FilterStrings | undefined): C {
  const t = filter?.params?.[c.key];
  if (!t) return c;
  return { ...c, label: t.label ?? c.label, description: t.description ?? c.description, ...(c.kind === 'select' && t.options ? { options: { ...c.options, ...t.options } } : {}) };
}

/** All the widgets of a step; params that share a group fold together. */
export function stepControls(host: InspectorHost, step: ModelStep): Node[] {
  const texts = host.strings.filters[step.filter];
  const controls = controlsFor(step.filter).map((c) => translated(c, texts));
  const curves = controls.filter((c) => c.kind === 'curve');
  const out: Node[] = curves.length ? [curveWidget(host, step, curves)] : [];
  const groups = new Map<string, HTMLDetailsElement>();
  for (const c of controls) {
    if (c.kind === 'curve') continue;
    const node = widget(host, step, c);
    if (c.group === undefined) {
      out.push(node);
      continue;
    }
    let g = groups.get(c.group);
    if (!g) {
      groups.set(c.group, (g = section(host, `${step.uid}-${c.group}`, texts?.groups?.[c.group] ?? c.group)));
      out.push(g);
    }
    g.append(node);
  }
  return out;
}
