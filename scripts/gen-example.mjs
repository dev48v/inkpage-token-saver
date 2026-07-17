import { typeset } from '../dist/index.js';
import { writeFile } from 'node:fs/promises';

const sample = `You are a coding assistant operating inside a terminal harness.
Follow the user's instructions exactly. Prefer editing existing files.

# tool: read_file
Reads a UTF-8 file and returns its contents with line numbers.
input: { path: string, offset?: number, limit?: number }

# tool: run_bash
Executes a shell command and returns combined stdout/stderr.
input: { command: string, timeout_ms?: number }

===== tool_result (grep) =====
src/app.ts:12: import { createServer } from './server';
src/app.ts:40: const port = process.env.PORT ?? 3000;
src/server.ts:3: export function createServer(opts) {
src/server.ts:9:   return http.createServer(handler);
`.repeat(6);

const { pages, chars, cols, rowsPerPage } = typeset(sample, 1);
await writeFile('docs/assets/example-render.png', pages[0]);
console.log(`example render: ${chars} chars -> ${pages.length} page(s), cols=${cols}, rowsPerPage=${rowsPerPage}`);
