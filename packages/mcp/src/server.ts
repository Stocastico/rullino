import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Runs one `rullino` command line; the return value is its exit code. `runCli` of `@rullino/node/internal` has this shape. */
export type CliRunner = (argv: string[], io: { out: (line: string) => void; err: (line: string) => void }) => Promise<number>;

export interface McpServerOptions {
  readonly run: CliRunner;
}

/** A JSON-RPC 2.0 request or notification (no `id`). */
export interface RpcMessage {
  readonly jsonrpc: '2.0';
  readonly id?: number | string | null;
  readonly method: string;
  readonly params?: unknown;
}

export interface RpcResponse {
  readonly jsonrpc: '2.0';
  readonly id: number | string | null;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

export interface McpServer {
  /** Answers one message; notifications get no answer (`undefined`). */
  handle(message: RpcMessage): Promise<RpcResponse | undefined>;
}

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

type Args = Record<string, unknown>;

/** `--name=value`: one word, so a value that starts with a dash is still a value. Paths go after `--` for the same reason. */
const option = (name: string, value: string | undefined): string[] => (value === undefined ? [] : [`--${name}=${value}`]);

/** `set` (a template's values by variable name) as `--set name=value` pairs: numbers, booleans, strings, or [r, g, b] for a colour. */
const setArgs = (a: Args): string[] => {
  const v = a.set;
  if (v === undefined) return [];
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ArgError('set must be an object of values by variable name');
  return Object.entries(v).flatMap(([name, value]) => {
    const ok = typeof value === 'number' ? Number.isFinite(value) : typeof value === 'boolean' || typeof value === 'string' || (Array.isArray(value) && value.length === 3 && value.every((x) => typeof x === 'number' && Number.isFinite(x)));
    if (!ok) throw new ArgError(`set.${name} must be a number, true / false, a string, or three numbers [r, g, b]`);
    return option('set', `${name}=${Array.isArray(value) ? value.join(',') : String(value)}`);
  });
};

/** A bad argument: reported to the model as a tool error that names the field, so it can correct the call. */
class ArgError extends Error {}

const str = (a: Args, key: string, required = false): string | undefined => {
  const v = a[key];
  if (v === undefined) {
    if (required) throw new ArgError(`${key} is required (a string)`);
    return undefined;
  }
  if (typeof v !== 'string' || v === '') throw new ArgError(`${key} must be a non-empty string`);
  return v;
};

const strings = (a: Args, key: string): string[] => {
  const v = a[key];
  if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === 'string' && x !== '')) throw new ArgError(`${key} must be a non-empty array of strings`);
  return v as string[];
};

const num = (a: Args, key: string): string | undefined => {
  const v = a[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ArgError(`${key} must be a number`);
  return String(v);
};

interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: object;
  /** The command line for these arguments; `cleanup` removes what it made (a temporary edit file). */
  readonly argv: (a: Args, temp: (name: string, text: string) => Promise<string>) => Promise<string[]>;
}

const files = { type: 'array', items: { type: 'string' }, minItems: 1 } as const;

const TOOLS: readonly Tool[] = [
  {
    name: 'render',
    description:
      'Render an edit document (or a built-in look) onto photos and write the results to a folder. Give exactly one of edit (a path to an edit document), document (the edit document itself) or look (a look id from the looks tool); a photo\'s own sidecar <photo>.rullino.json wins over it. The output folder is created; a render never overwrites its own input.',
    inputSchema: {
      type: 'object',
      properties: {
        photos: { ...files, description: 'Photo files or folders (folders are read without descending into sub-folders).' },
        edit: { type: 'string', description: 'Path of an edit document (.json).' },
        document: { type: 'object', description: 'An edit document, inline (see https://stefanomasneri.com/rullino/).' },
        look: { type: 'string', description: 'Id of a built-in look.' },
        out: { type: 'string', description: 'Output folder (default ./rullino-out).' },
        format: { enum: ['png', 'jpeg', 'webp'] },
        quality: { type: 'number', minimum: 0, maximum: 1, description: 'JPEG / WebP quality.' },
        longSide: { type: 'number', minimum: 1, description: 'Shrink so the long side is at most this many pixels (never enlarges).' },
        backend: { enum: ['auto', 'gpu', 'cpu'] },
        set: { type: 'object', description: 'Values for the variables of a template document, by name: a number, true / false, an option (string) or [r, g, b] in 0 to 1.' },
        rows: { type: 'string', description: 'Path of a CSV file with a header line: renders every photo once per row; a column is a variable, the document\'s input (to name the photo) or the file-name column.' },
        nameColumn: { type: 'string', description: 'The rows column that names the output file (default "output").' },
        stripMetadata: { description: 'true strips all metadata but the colour profile; "gps", "personal" or "gps,personal" strips only those.', oneOf: [{ type: 'boolean' }, { type: 'string' }] },
      },
      required: ['photos'],
      additionalProperties: false,
    },
    async argv(a, temp) {
      const photos = strings(a, 'photos');
      const given = ['edit', 'document', 'look'].filter((k) => a[k] !== undefined);
      if (given.length === 0) throw new ArgError('give the edit with edit, document or look');
      if (given.length > 1) throw new ArgError(`give only one of edit, document and look (got ${given.join(' and ')})`);
      const argv = ['render'];
      const look = str(a, 'look');
      const edit = str(a, 'edit');
      argv.push(...option('look', look), ...option('edit', edit));
      if (a.document !== undefined) {
        if (typeof a.document !== 'object' || a.document === null || Array.isArray(a.document)) throw new ArgError('document must be an edit document (an object)');
        argv.push(...option('edit', await temp('edit.json', JSON.stringify(a.document))));
      }
      argv.push(...option('out', str(a, 'out')), ...option('format', str(a, 'format')), ...option('quality', num(a, 'quality')));
      argv.push(...option('long-side', num(a, 'longSide')), ...option('backend', str(a, 'backend')));
      const strip = a.stripMetadata;
      if (strip === true) argv.push('--strip-metadata');
      else if (typeof strip === 'string' && strip !== '') argv.push(`--strip-metadata=${strip}`);
      else if (strip !== undefined && strip !== false) throw new ArgError('stripMetadata must be true or a string (gps, personal, gps,personal)');
      argv.push(...setArgs(a));
      argv.push(...option('rows', str(a, 'rows')), ...option('name-column', str(a, 'nameColumn')));
      return [...argv, '--', ...photos];
    },
  },
  {
    name: 'validate',
    description: 'Check edit documents without rendering anything; reports the first problem of each file (unknown filter, bad parameter, cycle in the graph).',
    inputSchema: {
      type: 'object',
      properties: {
        files: { ...files, description: 'Paths of edit documents.' },
        set: { type: 'object', description: 'Values for the variables of template documents, checked against their types and limits.' },
      },
      required: ['files'],
      additionalProperties: false,
    },
    argv: async (a) => ['validate', ...setArgs(a), '--', ...strings(a, 'files')],
  },
  {
    name: 'looks',
    description: 'List the built-in looks (ids to use with render\'s look).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    argv: async () => ['looks'],
  },
  {
    name: 'info',
    description: 'What a photo carries: format, camera, date, GPS, profiles and the edit document it was rendered with, if any.',
    inputSchema: { type: 'object', properties: { photo: { type: 'string' } }, required: ['photo'], additionalProperties: false },
    argv: async (a) => ['info', '--', str(a, 'photo', true)!],
  },
  {
    name: 'diff',
    description: 'Compare two images channel by channel (8-bit RGBA); fails when they differ beyond the tolerance.',
    inputSchema: {
      type: 'object',
      properties: {
        a: { type: 'string' },
        b: { type: 'string' },
        tolerance: { type: 'string', description: '"abs[,rel]" on a 0-1 scale (one 8-bit level is 0.0039); default identical.' },
      },
      required: ['a', 'b'],
      additionalProperties: false,
    },
    argv: async (a) => ['diff', ...option('tolerance', str(a, 'tolerance')), '--', str(a, 'a', true)!, str(a, 'b', true)!],
  },
];

const error = (id: RpcMessage['id'], code: number, message: string): RpcResponse => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const text = (value: string, isError: boolean) => ({ isError, content: [{ type: 'text', text: value }] });

/**
 * A Model Context Protocol server over the `rullino` command: the same renders, checks and listings,
 * as tools. Transport-free (see `serveStdio`); no network, nothing leaves the machine.
 */
export function createMcpServer({ run }: McpServerOptions): McpServer {
  const call = async (name: string, args: unknown) => {
    const tool = TOOLS.find((t) => t.name === name)!;
    const temps: string[] = [];
    let dir: string | undefined;
    const temp = async (file: string, body: string) => {
      dir ??= await mkdtemp(join(tmpdir(), 'rullino-mcp-'));
      const path = join(dir, file);
      await writeFile(path, body);
      temps.push(path);
      return path;
    };
    try {
      if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new ArgError('arguments must be an object');
      const argv = await tool.argv(args as Args, temp);
      const lines: string[] = [];
      const code = await run(argv, { out: (l) => lines.push(l), err: (l) => lines.push(l) });
      return text(lines.join('\n'), code !== 0);
    } catch (e) {
      return text((e as Error).message, true);
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  };

  return {
    async handle(message) {
      const { id, method, params } = message;
      const notification = id === undefined;
      const ok = (result: unknown): RpcResponse | undefined => (notification ? undefined : { jsonrpc: '2.0', id, result });
      switch (method) {
        case 'initialize': {
          const asked = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
          const protocolVersion = typeof asked === 'string' && PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0]!;
          return ok({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'rullino', version: VERSION } });
        }
        case 'ping':
          return ok({});
        case 'tools/list':
          return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
        case 'tools/call': {
          const p = params as { name?: unknown; arguments?: unknown } | undefined;
          if (typeof p?.name !== 'string' || !TOOLS.some((t) => t.name === p.name)) return notification ? undefined : error(id, -32602, `unknown tool "${String(p?.name)}"`);
          return ok(await call(p.name, p.arguments === undefined ? {} : p.arguments));
        }
        default:
          return notification ? undefined : error(id, -32601, `method not found: ${method}`);
      }
    },
  };
}
