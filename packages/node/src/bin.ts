#!/usr/bin/env node
import { runCli } from './cli';

const stop = new AbortController();
process.once('SIGINT', stop.abort.bind(stop)); // ends `rullino watch`, and `render` after the current photo; a second Ctrl+C kills
process.exitCode = await runCli(process.argv.slice(2), { out: (s) => console.log(s), err: (s) => console.error(s), signal: stop.signal });
