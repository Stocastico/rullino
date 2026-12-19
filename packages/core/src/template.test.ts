import { describe, expect, it } from 'vitest';
import { ParseError } from './parse-error';
import { parseEdit } from './graph';
import { describeTemplate, resolveTemplate } from './template';

const filters = [
  { id: 'exposure', params: { ev: { type: 'float', default: 0, min: -5, max: 5, label: 'EV' } } },
] as never;
const options = { filters } as never;

const template = (extra: object = {}) => ({
  version: 3,
  variables: {
    ev: { type: 'number', min: -2, max: 2, default: 0.5, label: 'Exposure' },
    long: { type: 'number', integer: true, min: 1, default: 2048 },
    on: { type: 'boolean', default: true },
    style: { type: 'enum', options: ['soft', 'hard'], default: 'soft' },
    tint: { type: 'colour', default: [1, 0.5, 0] },
    ...extra,
  },
  inputs: { photo: {} },
  nodes: [
    { id: 'grade', from: 'photo', steps: [{ filter: 'exposure', params: { ev: { $var: 'ev' } } }] },
    { id: 'small', kind: 'resize', from: 'grade', longSide: { $var: 'long' } },
  ],
  output: { node: 'small', quality: { $var: 'ev' } },
});

const fails = (f: () => unknown, message: RegExp | string) => {
  expect(f).toThrow(ParseError);
  expect(f).toThrow(message);
};

describe('resolveTemplate', () => {
  it('uses the defaults, drops `variables` and replaces every use in place', () => {
    const out = resolveTemplate(template()) as { variables?: unknown; nodes: { steps?: { params: { ev: number } }[]; longSide?: number }[]; output: { quality: number } };
    expect(out.variables).toBeUndefined();
    expect(out.nodes[0]!.steps![0]!.params.ev).toBe(0.5);
    expect(out.nodes[1]!.longSide).toBe(2048);
    expect(out.output.quality).toBe(0.5); // one variable, two uses
  });

  it('takes values over defaults and does not touch its input', () => {
    const t = template();
    const before = JSON.stringify(t);
    const out = resolveTemplate(t, { ev: -1, long: 1024 }) as { nodes: { longSide?: number; steps?: { params: { ev: number } }[] }[] };
    expect(out.nodes[0]!.steps![0]!.params.ev).toBe(-1);
    expect(out.nodes[1]!.longSide).toBe(1024);
    expect(JSON.stringify(t)).toBe(before);
  });

  it('is the identity on a document with no variables, and resolving twice is resolving once', () => {
    const plain = { version: 3, inputs: { main: {} }, nodes: [{ id: 'a', from: 'main', steps: [] }] };
    expect(resolveTemplate(plain)).toBe(plain);
    const once = resolveTemplate(template());
    expect(resolveTemplate(once)).toEqual(once);
  });

  it('requires a value when there is no default', () => {
    const t = template({ extra: { type: 'number' } });
    fails(() => resolveTemplate(t), 'variable "extra" has no value and no default');
    expect(() => resolveTemplate(t, { extra: 3 })).not.toThrow();
  });

  it('checks values against the type and the limits, naming the variable', () => {
    fails(() => resolveTemplate(template(), { ev: 3 }), 'variable "ev": 3 is above the maximum 2');
    fails(() => resolveTemplate(template(), { ev: -3 }), 'variable "ev": -3 is below the minimum -2');
    fails(() => resolveTemplate(template(), { ev: '1' }), 'variable "ev": must be a number');
    fails(() => resolveTemplate(template(), { ev: Number.NaN }), 'variable "ev": must be a number');
    fails(() => resolveTemplate(template(), { long: 10.5 }), 'variable "long": 10.5 is not a whole number');
    fails(() => resolveTemplate(template(), { on: 1 }), 'variable "on": must be true or false');
    fails(() => resolveTemplate(template(), { style: 'medium' }), 'variable "style": "medium" is not one of soft, hard');
    fails(() => resolveTemplate(template(), { tint: [1, 0] }), 'variable "tint": must be [r, g, b]');
    fails(() => resolveTemplate(template(), { tint: [1, 2, 0] }), 'variable "tint": must be [r, g, b]');
    expect(() => resolveTemplate(template(), { ev: 2, long: 1, on: false, style: 'hard', tint: [0, 0, 0] })).not.toThrow();
  });

  it('rejects values for variables that do not exist, listing the known ones', () => {
    fails(() => resolveTemplate(template(), { warmht: 1 }), 'no variable "warmht" (known: ev, long, on, style, tint)');
  });

  it('rejects a use of an unknown variable at its path', () => {
    const t = template();
    (t.nodes[0] as { steps: { params: { ev: unknown } }[] }).steps[0]!.params.ev = { $var: 'evv' };
    fails(() => resolveTemplate(t), 'nodes[0].steps[0].params.ev: no variable "evv" (known: ev, long, on, style, tint)');
    const plain = { version: 3, inputs: { main: {} }, nodes: [{ id: 'a', from: 'main', steps: [{ filter: 'exposure', params: { ev: { $var: 'x' } } }] }] };
    fails(() => resolveTemplate(plain), 'no variable "x" (known: none)');
  });

  it('does not accept a use as a key-like value, nor with other keys, nor a non-string name', () => {
    for (const key of ['id', 'kind', 'from', 'filter']) {
      const t = template();
      (t.nodes[0] as Record<string, unknown>)[key] = { $var: 'style' };
      fails(() => resolveTemplate(t), `nodes[0].${key}: a variable cannot stand here`);
    }
    const mixed = template();
    (mixed.nodes[1] as Record<string, unknown>).longSide = { $var: 'long', extra: 1 };
    fails(() => resolveTemplate(mixed), 'nodes[1].longSide: a variable use has only a "$var" field');
    const named = template();
    (named.nodes[1] as Record<string, unknown>).longSide = { $var: 3 };
    fails(() => resolveTemplate(named), 'nodes[1].longSide: "$var" must be a variable name');
  });

  it('leaves a string that merely says $var alone', () => {
    const t = { version: 3, variables: {}, inputs: { main: {} }, nodes: [{ id: 'a', from: 'main', steps: [], note: '$var' }] };
    expect((resolveTemplate(t) as { nodes: { note: string }[] }).nodes[0]!.note).toBe('$var');
  });

  it('rejects bad definitions', () => {
    fails(() => resolveTemplate(template({ Bad: { type: 'number', default: 1 } })), 'variable "Bad": names are lower-case letters, digits and "-"');
    fails(() => resolveTemplate(template({ x: { type: 'text' } })), 'variable "x": unknown type "text" (known: number, boolean, enum, colour)');
    fails(() => resolveTemplate(template({ x: { type: 'number', default: 1, colour: 1 } })), 'variable "x": unknown setting "colour"');
    fails(() => resolveTemplate(template({ x: { type: 'number', min: 2, max: 1, default: 1 } })), 'variable "x": min 2 is above max 1');
    fails(() => resolveTemplate(template({ x: { type: 'number', max: 1, default: 3 } })), 'variable "x": 3 is above the maximum 1');
    fails(() => resolveTemplate(template({ x: { type: 'enum', options: [], default: 'a' } })), 'variable "x": options must list at least one string');
    fails(() => resolveTemplate(template({ x: { type: 'enum', options: ['a', 'a'], default: 'a' } })), 'variable "x": options has "a" twice');
    fails(() => resolveTemplate(template({ x: { type: 'number', min: 'a' } })), 'variable "x": min must be a number');
    fails(() => resolveTemplate(template({ x: { type: 'number', label: 3 } })), 'variable "x": label must be a string');
    fails(() => resolveTemplate({ version: 3, variables: [], inputs: {}, nodes: [] }), 'variables: must be an object');
    fails(() => resolveTemplate({ version: 3, variables: { x: 1 }, inputs: {}, nodes: [] }), 'variable "x": must be an object');
  });

  it('rejects a variable named like an input only when it is ambiguous for --set (both exist)', () => {
    fails(() => resolveTemplate(template({ photo: { type: 'number', default: 1 } })), 'variable "photo": the name is also an input');
  });
});

describe('parseEdit on a template', () => {
  it('renders a template with its defaults, so every tool opens one', () => {
    const graph = parseEdit(template(), options);
    const step = (graph.nodes[0] as unknown as { steps: { params: { ev: number } }[] }).steps[0]!;
    expect(step.params.ev).toBe(0.5);
  });
});

describe('describeTemplate', () => {
  it('lists the variables in order with their settings and the ones nothing uses', () => {
    const d = describeTemplate(template());
    expect(Object.keys(d.variables)).toEqual(['ev', 'long', 'on', 'style', 'tint']);
    expect(d.variables.ev).toMatchObject({ type: 'number', min: -2, max: 2, default: 0.5, label: 'Exposure' });
    expect(d.unused).toEqual(['on', 'style', 'tint']);
  });

  it('describes a document with no variables as empty', () => {
    expect(describeTemplate({ version: 3, inputs: { main: {} }, nodes: [] })).toEqual({ variables: {}, unused: [] });
  });
});
