import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { createMcpServer, type CliRunner } from './server';

/** A runner that records the arguments it got and prints them, like the CLI would print its result. */
const fakeRunner = (code = 0): { run: CliRunner; calls: string[][] } => {
  const calls: string[][] = [];
  return {
    calls,
    run: async (argv, io) => {
      calls.push(argv);
      io.out(`ran ${argv.join(' ')}`);
      if (code !== 0) io.err('it failed');
      return code;
    },
  };
};

const ask = async (server: ReturnType<typeof createMcpServer>, method: string, params?: unknown) => server.handle({ jsonrpc: '2.0', id: 1, method, params });

describe('mcp server', () => {
  it('answers initialize with its capabilities and the client protocol version it knows', async () => {
    const server = createMcpServer({ run: fakeRunner().run });
    const res = (await ask(server, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } }))!;
    expect(res).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'rullino' } } });
    const unknown = (await ask(server, 'initialize', { protocolVersion: '1999-01-01' }))!;
    expect((unknown as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-06-18');
  });

  it('answers nothing to notifications and pings back', async () => {
    const server = createMcpServer({ run: fakeRunner().run });
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
    expect(await ask(server, 'ping')).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('lists the tools with an input schema each', async () => {
    const server = createMcpServer({ run: fakeRunner().run });
    const res = (await ask(server, 'tools/list'))! as { result: { tools: { name: string; description: string; inputSchema: { type: string } }[] } };
    expect(res.result.tools.map((t) => t.name)).toEqual(['render', 'validate', 'looks', 'info', 'diff']);
    for (const t of res.result.tools) {
      expect(t.description.length).toBeGreaterThan(10);
      expect(t.inputSchema.type).toBe('object');
    }
  });

  it('maps render arguments onto the command line', async () => {
    const r = fakeRunner();
    const server = createMcpServer({ run: r.run });
    const res = (await ask(server, 'tools/call', {
      name: 'render',
      arguments: { photos: ['a.jpg', 'dir'], look: 'noir', out: 'o', format: 'webp', quality: 0.8, longSide: 1600, backend: 'cpu', stripMetadata: 'gps,personal' },
    }))! as { result: { isError: boolean; content: { type: string; text: string }[] } };
    expect(r.calls).toEqual([['render', '--look=noir', '--out=o', '--format=webp', '--quality=0.8', '--long-side=1600', '--backend=cpu', '--strip-metadata=gps,personal', '--', 'a.jpg', 'dir']]);
    expect(res.result.isError).toBe(false);
    expect(res.result.content[0]!.text).toContain('ran render');
  });

  it('passes paths after --, so a file whose name starts with a dash is never read as an option', async () => {
    const r = fakeRunner();
    const server = createMcpServer({ run: r.run });
    await ask(server, 'tools/call', { name: 'render', arguments: { photos: ['--out=/elsewhere'], look: 'noir' } });
    await ask(server, 'tools/call', { name: 'validate', arguments: { files: ['-x.json'], set: { a: 1 } } });
    await ask(server, 'tools/call', { name: 'info', arguments: { photo: '-p.jpg' } });
    await ask(server, 'tools/call', { name: 'diff', arguments: { a: '-a.png', b: 'b.png', tolerance: '0.1' } });
    expect(r.calls).toEqual([
      ['render', '--look=noir', '--', '--out=/elsewhere'],
      ['validate', '--set=a=1', '--', '-x.json'],
      ['info', '--', '-p.jpg'],
      ['diff', '--tolerance=0.1', '--', '-a.png', 'b.png'],
    ]);
  });

  it('reports the version of its package', async () => {
    const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    const res = await ask(createMcpServer({ run: fakeRunner().run }), 'initialize', {});
    expect(res).toMatchObject({ result: { serverInfo: { version } } });
  });

  it('strips all metadata when stripMetadata is true, and takes an edit file', async () => {
    const r = fakeRunner();
    const server = createMcpServer({ run: r.run });
    await ask(server, 'tools/call', { name: 'render', arguments: { photos: ['a.jpg'], edit: 'e.json', stripMetadata: true } });
    expect(r.calls[0]).toEqual(['render', '--edit=e.json', '--strip-metadata', '--', 'a.jpg']);
  });

  it('writes an inline edit document to a file for the command and removes it afterwards', async () => {
    const seen: string[] = [];
    const server = createMcpServer({
      run: async (argv, io) => {
        const file = argv.find((x) => x.startsWith('--edit='))!.slice('--edit='.length);
        seen.push(file);
        const { readFileSync } = await import('node:fs');
        io.out(readFileSync(file, 'utf8'));
        return 0;
      },
    });
    const doc = { version: 3, inputs: ['main'], nodes: [] };
    const res = (await ask(server, 'tools/call', { name: 'render', arguments: { photos: ['a.jpg'], document: doc } }))! as { result: { content: { text: string }[] } };
    expect(JSON.parse(res.result.content[0]!.text)).toEqual(doc);
    const { existsSync } = await import('node:fs');
    expect(existsSync(seen[0]!)).toBe(false);
  });

  it('maps a template\'s values (set) and a rows file to --set, --rows and --name-column', async () => {
    const r = fakeRunner();
    const server = createMcpServer({ run: r.run });
    await ask(server, 'tools/call', { name: 'render', arguments: { photos: ['a.jpg'], edit: 't.json', set: { ev: 0.5, on: false, mode: 'grey', tint: [1, 0.5, 0] }, rows: 'r.csv', nameColumn: 'file' } });
    await ask(server, 'tools/call', { name: 'validate', arguments: { files: ['t.json'], set: { ev: 2 } } });
    expect(r.calls).toEqual([
      ['render', '--edit=t.json', '--set=ev=0.5', '--set=on=false', '--set=mode=grey', '--set=tint=1,0.5,0', '--rows=r.csv', '--name-column=file', '--', 'a.jpg'],
      ['validate', '--set=ev=2', '--', 't.json'],
    ]);
  });

  it('rejects a set value that is not a number, boolean, string or three numbers', async () => {
    const server = createMcpServer({ run: fakeRunner().run });
    const bad = async (name: string, args: unknown) => ((await ask(server, 'tools/call', { name, arguments: args }))! as { result: { isError: boolean; content: { text: string }[] } }).result;
    for (const set of [{ a: { x: 1 } }, { a: [1, 2] }, { a: null }, 'ev=1'])
      expect((await bad('render', { photos: ['a.jpg'], edit: 'e.json', set })).content[0]!.text).toMatch(/set/);
  });

  it('maps the other tools', async () => {
    const r = fakeRunner();
    const server = createMcpServer({ run: r.run });
    await ask(server, 'tools/call', { name: 'validate', arguments: { files: ['a.json', 'b.json'] } });
    await ask(server, 'tools/call', { name: 'looks', arguments: {} });
    await ask(server, 'tools/call', { name: 'info', arguments: { photo: 'p.jpg' } });
    await ask(server, 'tools/call', { name: 'diff', arguments: { a: 'x.png', b: 'y.png', tolerance: '0.004,0.001' } });
    expect(r.calls).toEqual([['validate', '--', 'a.json', 'b.json'], ['looks'], ['info', '--', 'p.jpg'], ['diff', '--tolerance=0.004,0.001', '--', 'x.png', 'y.png']]);
  });

  it('reports a failing command as a tool error with its output, not as a protocol error', async () => {
    const server = createMcpServer({ run: fakeRunner(1).run });
    const res = (await ask(server, 'tools/call', { name: 'looks', arguments: {} }))! as { result: { isError: boolean; content: { text: string }[] }; error?: unknown };
    expect(res.error).toBeUndefined();
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0]!.text).toBe('ran looks\nit failed');
  });

  it('turns a throwing runner into a tool error', async () => {
    const server = createMcpServer({ run: async () => { throw new Error('boom'); } });
    const res = (await ask(server, 'tools/call', { name: 'looks', arguments: {} }))! as { result: { isError: boolean; content: { text: string }[] } };
    expect(res.result).toEqual({ isError: true, content: [{ type: 'text', text: 'boom' }] });
  });

  it('rejects bad arguments with a tool error naming the field, without running anything', async () => {
    const r = fakeRunner();
    const server = createMcpServer({ run: r.run });
    const bad = async (name: string, args: unknown) => ((await ask(server, 'tools/call', { name, arguments: args }))! as { result: { isError: boolean; content: { text: string }[] } }).result;
    expect((await bad('render', { photos: [] })).content[0]!.text).toMatch(/photos/);
    expect((await bad('render', { photos: ['a.jpg'] })).content[0]!.text).toMatch(/edit, document or look/);
    expect((await bad('render', { photos: ['a.jpg'], look: 'x', edit: 'e.json' })).content[0]!.text).toMatch(/only one/);
    expect((await bad('render', { photos: ['a.jpg'], look: 3 })).content[0]!.text).toMatch(/look/);
    expect((await bad('render', { photos: ['a.jpg'], look: 'x', quality: 'high' })).content[0]!.text).toMatch(/quality/);
    expect((await bad('validate', {})).content[0]!.text).toMatch(/files/);
    expect((await bad('info', { photo: 1 })).content[0]!.text).toMatch(/photo/);
    expect((await bad('diff', { a: 'x' })).content[0]!.text).toMatch(/b/);
    expect((await bad('render', null)).content[0]!.text).toMatch(/arguments/);
    expect(r.calls).toEqual([]);
  });

  it('answers unknown tools and methods with protocol errors', async () => {
    const server = createMcpServer({ run: fakeRunner().run });
    expect(await ask(server, 'tools/call', { name: 'nope', arguments: {} })).toMatchObject({ error: { code: -32602 } });
    expect(await ask(server, 'tools/call', undefined)).toMatchObject({ error: { code: -32602 } });
    expect(await ask(server, 'resources/list')).toMatchObject({ error: { code: -32601 } });
  });
});

describe('mcp server notifications', () => {
  it('stays silent on unknown notifications and unknown tools called as notifications', async () => {
    const server = createMcpServer({ run: async () => 0 });
    expect(await server.handle({ jsonrpc: '2.0', method: 'whatever' })).toBeUndefined();
    expect(await server.handle({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'nope' } })).toBeUndefined();
    expect(await server.handle({ jsonrpc: '2.0', method: 'ping' })).toBeUndefined();
  });
});
