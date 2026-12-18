import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { serveStdio } from './stdio';

const lines = async (out: PassThrough) => {
  out.end();
  let text = '';
  for await (const chunk of out) text += String(chunk);
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
};

describe('serveStdio', () => {
  it('answers one JSON message per line, in order, and survives a bad line', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const done = serveStdio({ input, output, run: async (argv, io) => (io.out(argv.join(' ')), 0) });
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.write('not json\n');
    input.write('\n');
    input.write('[1]\n');
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    input.write('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"looks","arguments":{}}}\n');
    input.end();
    await done;
    const got = await lines(output);
    expect(got).toHaveLength(4);
    expect(got[0]).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    expect(got[1]).toMatchObject({ id: null, error: { code: -32700 } });
    expect(got[2]).toMatchObject({ id: null, error: { code: -32600 } });
    expect(got[3]).toMatchObject({ id: 2, result: { isError: false, content: [{ text: 'looks' }] } });
  });

  it('handles a message split over chunks', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const done = serveStdio({ input, output, run: async () => 0 });
    input.write('{"jsonrpc":"2.0","id":7,');
    input.write('"method":"ping"}\n');
    input.end();
    await done;
    expect(await lines(output)).toEqual([{ jsonrpc: '2.0', id: 7, result: {} }]);
  });
});
