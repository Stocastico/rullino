#!/usr/bin/env node
import { runCli } from '@rullino/node/internal';
import { serveStdio } from './stdio';

await serveStdio({ run: runCli });
