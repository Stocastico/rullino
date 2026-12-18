import type { Readable, Writable } from 'node:stream';
import { createInterface } from 'node:readline';
import { createMcpServer, type CliRunner, type RpcMessage, type RpcResponse } from './server';

export interface StdioOptions {
  readonly run: CliRunner;
  readonly input?: Readable;
  readonly output?: Writable;
}

/**
 * Serves the MCP stdio transport: one JSON message per line in, one per line out. Messages are
 * answered in order; a line that is not JSON gets a parse error and the server goes on. Resolves
 * when the input ends.
 */
export async function serveStdio({ run, input = process.stdin, output = process.stdout }: StdioOptions): Promise<void> {
  const server = createMcpServer({ run });
  const send = (r: RpcResponse) => output.write(`${JSON.stringify(r)}\n`);
  for await (const line of createInterface({ input })) {
    if (line.trim() === '') continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error: not JSON' } });
      continue;
    }
    const m = message as Partial<RpcMessage> | null;
    if (typeof m !== 'object' || m === null || Array.isArray(m) || typeof m.method !== 'string') {
      send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid request: expected a JSON-RPC message with a method' } });
      continue;
    }
    const answer = await server.handle(m as RpcMessage);
    if (answer) send(answer);
  }
}
