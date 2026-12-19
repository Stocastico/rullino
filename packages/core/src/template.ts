// Templates (#190, docs/design/templates.md): a v3 document may declare `variables` and use them as
// `{ "$var": "name" }` in place of any value. `resolveTemplate` turns a template and values into an
// ordinary document without variables, before any parser sees it.
import { ParseError } from './parse-error';
import { isObject } from './serialize';

export type VariableType = 'number' | 'boolean' | 'enum' | 'colour';
const VARIABLE_TYPES: readonly VariableType[] = ['number', 'boolean', 'enum', 'colour'];

/** A variable as the document declares it. */
export interface VariableDef {
  readonly type: VariableType;
  readonly default?: unknown;
  readonly label?: string;
  readonly description?: string;
  readonly min?: number;
  readonly max?: number;
  readonly integer?: boolean;
  readonly options?: readonly string[];
}

const NAME = /^[a-z][a-z0-9-]*$/;
const SETTINGS = ['type', 'default', 'label', 'description', 'min', 'max', 'integer', 'options'];
/** Fields whose value names something instead of being a value: a variable cannot stand there. */
const STRUCTURAL = ['id', 'kind', 'from', 'filter', 'node', 'version'];

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseDef(name: string, raw: unknown): VariableDef {
  const where = `variable "${name}"`;
  if (!NAME.test(name)) throw new ParseError(`${where}: names are lower-case letters, digits and "-", starting with a letter`);
  if (!isObject(raw)) throw new ParseError(`${where}: must be an object`);
  for (const key of Object.keys(raw)) if (!SETTINGS.includes(key)) throw new ParseError(`${where}: unknown setting "${key}"`);
  if (!(VARIABLE_TYPES as readonly unknown[]).includes(raw.type)) throw new ParseError(`${where}: unknown type ${JSON.stringify(raw.type)} (known: ${VARIABLE_TYPES.join(', ')})`);
  for (const key of ['label', 'description'] as const) if (raw[key] !== undefined && typeof raw[key] !== 'string') throw new ParseError(`${where}: ${key} must be a string`);
  for (const key of ['min', 'max'] as const) if (raw[key] !== undefined && !finite(raw[key])) throw new ParseError(`${where}: ${key} must be a number`);
  if (raw.integer !== undefined && typeof raw.integer !== 'boolean') throw new ParseError(`${where}: integer must be true or false`);
  if (finite(raw.min) && finite(raw.max) && raw.min > raw.max) throw new ParseError(`${where}: min ${raw.min} is above max ${raw.max}`);
  if (raw.type === 'enum') {
    const options = raw.options;
    if (!Array.isArray(options) || options.length === 0 || !options.every((o) => typeof o === 'string')) throw new ParseError(`${where}: options must list at least one string`);
    for (const [i, o] of options.entries()) if (options.indexOf(o) !== i) throw new ParseError(`${where}: options has ${JSON.stringify(o)} twice`);
  }
  const def = raw as unknown as VariableDef;
  if (def.default !== undefined) checkValue(name, def, def.default);
  return def;
}

function checkValue(name: string, def: VariableDef, value: unknown): void {
  const where = `variable "${name}"`;
  switch (def.type) {
    case 'number':
      if (!finite(value)) throw new ParseError(`${where}: must be a number`);
      if (def.integer && !Number.isInteger(value)) throw new ParseError(`${where}: ${value} is not a whole number`);
      if (def.min !== undefined && value < def.min) throw new ParseError(`${where}: ${value} is below the minimum ${def.min}`);
      if (def.max !== undefined && value > def.max) throw new ParseError(`${where}: ${value} is above the maximum ${def.max}`);
      return;
    case 'boolean':
      if (typeof value !== 'boolean') throw new ParseError(`${where}: must be true or false`);
      return;
    case 'enum':
      if (typeof value !== 'string' || !def.options!.includes(value)) throw new ParseError(`${where}: ${JSON.stringify(value)} is not one of ${def.options!.join(', ')}`);
      return;
    case 'colour':
      if (!Array.isArray(value) || value.length !== 3 || !value.every((c) => finite(c) && c >= 0 && c <= 1)) throw new ParseError(`${where}: must be [r, g, b], each from 0 to 1`);
  }
}

/** Whether a document declares variables (the key is there, whatever it holds). */
const hasVariables = (doc: unknown): doc is Record<string, unknown> => isObject(doc) && 'variables' in doc;

function definitions(doc: Record<string, unknown>): Record<string, VariableDef> {
  if (doc.variables === undefined) return {};
  if (!isObject(doc.variables)) throw new ParseError('variables: must be an object');
  const defs: Record<string, VariableDef> = {};
  for (const [name, raw] of Object.entries(doc.variables)) {
    defs[name] = parseDef(name, raw);
    if (isObject(doc.inputs) && name in doc.inputs) throw new ParseError(`variable "${name}": the name is also an input`);
  }
  return defs;
}

/** Calls `visit(name, path)` for every use of a variable in `value`. */
function walk(value: unknown, path: string, visit: (name: unknown, path: string, whole: Record<string, unknown>, structural: boolean) => unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((v, i) => walk(v, `${path}[${i}]`, visit));
  if (!isObject(value)) return value;
  if ('$var' in value) return visit(value.$var, path, value, STRUCTURAL.includes(key));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = walk(v, path === '' ? k : `${path}.${k}`, visit, k);
  return out;
}

/**
 * The document without its variables: each one takes `values[name]`, else its default, is checked
 * against its type and limits, and replaces every `{ "$var": name }`. A document without `variables`
 * and without uses comes back as the very same object.
 */
export function resolveTemplate(doc: unknown, values: Readonly<Record<string, unknown>> = {}): unknown {
  const defs = hasVariables(doc) ? definitions(doc) : {};
  const known = Object.keys(defs);
  const list = `known: ${known.length === 0 ? 'none' : known.join(', ')}`;
  for (const name of Object.keys(values)) if (!(name in defs)) throw new ParseError(`no variable ${JSON.stringify(name)} (${list})`);
  const resolved = new Map<string, unknown>();
  for (const [name, def] of Object.entries(defs)) {
    const value = name in values ? values[name] : def.default;
    if (value === undefined) throw new ParseError(`variable "${name}" has no value and no default`);
    checkValue(name, def, value);
    resolved.set(name, value);
  }
  let used = false;
  const out = walk(doc, '', (name, path, whole, structural) => {
    if (structural) throw new ParseError(`${path}: a variable cannot stand here`);
    if (Object.keys(whole).length !== 1) throw new ParseError(`${path}: a variable use has only a "$var" field`);
    if (typeof name !== 'string') throw new ParseError(`${path}: "$var" must be a variable name`);
    if (!resolved.has(name)) throw new ParseError(`${path}: no variable ${JSON.stringify(name)} (${list})`);
    used = true;
    return structuredClone(resolved.get(name));
  }) as Record<string, unknown>;
  if (!hasVariables(doc) && !used) return doc;
  delete out.variables;
  return out;
}

/** What a form or a validator needs: the variables as declared, and the ones no use refers to. */
export function describeTemplate(doc: unknown): { variables: Record<string, VariableDef>; unused: string[] } {
  if (!hasVariables(doc)) return { variables: {}, unused: [] };
  const variables = definitions(doc);
  const seen = new Set<string>();
  walk({ ...doc, variables: undefined }, '', (name) => {
    if (typeof name === 'string') seen.add(name);
    return name;
  });
  return { variables, unused: Object.keys(variables).filter((n) => !seen.has(n)) };
}
