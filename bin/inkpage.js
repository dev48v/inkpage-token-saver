#!/usr/bin/env node
// Thin launcher — the real CLI lives in src/cli.ts, compiled to dist/cli.js.
import('../dist/cli.js').catch((err) => {
  console.error('[inkpage] failed to start:', err);
  console.error('[inkpage] did you run `npm run build`?');
  process.exit(1);
});
