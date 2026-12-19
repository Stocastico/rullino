# @rullino/mcp

A local [Model Context Protocol](https://modelcontextprotocol.io) server over the `rullino` command: an assistant can render an edit document onto photos, validate documents, list the built-in looks, read what a photo carries and compare two renders. It talks over stdio and opens no network connection: photos and documents never leave your machine.

```json
{
  "mcpServers": {
    "rullino": { "command": "npx", "args": ["-y", "@rullino/mcp"] }
  }
}
```

(The same entry works in Claude Desktop, Claude Code and any client that starts MCP servers over stdio. For JPEG / WebP and reading photos install `sharp`, for the GPU `webgpu`, next to it: see [`@rullino/node`](../node/README.md), whose command this is.)

| Tool | What it does |
|---|---|
| `render` | `photos` (files or folders) with one of `edit` (a path), `document` (the edit document inline) or `look` (an id); `out`, `format`, `quality`, `longSide`, `backend`, `stripMetadata`; for a template document `set` (values by variable name), `rows` (a CSV path: one output per row) and `nameColumn`. A photo's own `<photo>.rullino.json` sidecar wins. |
| `validate` | `files`: edit documents checked without rendering; `set` checks a template's values too. |
| `looks` | the built-in looks. |
| `info` | `photo`: format, camera, date, GPS, profiles and the edit it was rendered with. |
| `diff` | `a`, `b`, `tolerance`: a channel-by-channel comparison of two images (8-bit RGBA). |

Every tool runs the `rullino` command with the arguments it maps to and returns its output as text; a failing command comes back as a tool error with the same message the command prints, so a model can correct itself. The server is also a library, for other transports or your own runner:

```ts
import { createMcpServer } from '@rullino/mcp';

const server = createMcpServer({ run: async (argv, io) => (io.out(`would run: rullino ${argv.join(' ')}`), 0) });
const answer = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
console.log(answer);
```

`serveStdio({ run })` is the stdio transport the `rullino-mcp` command uses (one JSON message per line).
