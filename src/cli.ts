/**
 * Command-line entry.
 *
 *   inkpage serve            start the token-saving proxy (default command)
 *   inkpage export <path>    render a file/dir/stdin to PNG pages, no proxy
 *
 * `serve` runs a tiny Node http server: `/` serves the dashboard, every other
 * path is proxied through the transform-and-forward core.
 */

import http from 'node:http';
import { Readable } from 'node:stream';
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveConfig, type Config } from './config.js';
import { createProxy } from './proxy.js';
import { LiveStats } from './stats.js';
import { renderDashboard } from './dashboard.js';
import { typeset } from './typeset.js';

async function readRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function headersToRecord(headers: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined) continue;
    out[k] = Array.isArray(v) ? v.join(', ') : v;
  }
  return out;
}

function serve(config: Config): void {
  const stats = new LiveStats();
  const proxy = createProxy(config, { onEvent: (e) => stats.record(e) });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${config.host}:${config.port}`);

    // Dashboard.
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/dashboard')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(renderDashboard(stats.snapshot(), config));
      return;
    }

    try {
      const body = await readRequestBody(req);
      const handled = await proxy.handle({
        method: req.method ?? 'GET',
        path: url.pathname,
        search: url.search,
        headers: headersToRecord(req.headers),
        body: body.length ? body : null,
      });

      res.writeHead(handled.status, handled.headers);
      if (handled.body instanceof ReadableStream) {
        Readable.fromWeb(handled.body as import('node:stream/web').ReadableStream).pipe(res);
      } else if (handled.body) {
        res.end(Buffer.from(handled.body));
      } else {
        res.end();
      }
    } catch (err) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'inkpage proxy error', detail: String(err) }));
    }
  });

  server.listen(config.port, config.host, () => {
    const base = `http://${config.host}:${config.port}`;
    process.stdout.write(
      `inkpage-token-saver listening on ${base}\n` +
        `  dashboard : ${base}/\n` +
        `  point Claude Code at it:\n` +
        `    ANTHROPIC_BASE_URL=${base} claude\n` +
        `  models imaged : ${config.models.join(', ') || '(none)'}\n`,
    );
  });
}

/** Recursively collect text from a file or directory. */
async function collectText(path: string): Promise<string> {
  const s = await stat(path);
  if (s.isDirectory()) {
    const entries = await readdir(path);
    const parts: string[] = [];
    for (const name of entries.sort()) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      parts.push(`\n===== ${join(path, name)} =====\n`);
      parts.push(await collectText(join(path, name)).catch(() => ''));
    }
    return parts.join('');
  }
  return readFile(path, 'utf8').catch(() => '');
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function exportCmd(config: Config, args: string[]): Promise<void> {
  let text = '';
  if (args.includes('--stdin')) {
    text = await readStdin();
  } else {
    const target = args.find((a) => !a.startsWith('--'));
    if (!target) {
      process.stderr.write('usage: inkpage export <file|dir> | --stdin\n');
      process.exit(1);
    }
    text = await collectText(target);
  }

  if (!text.trim()) {
    process.stderr.write('inkpage export: nothing to render\n');
    process.exit(1);
  }

  const result = typeset(text, config.maxPagesPerRequest);
  const outDir = `inkpage-export-${Date.now().toString(36)}`;
  await mkdir(outDir, { recursive: true });
  for (let i = 0; i < result.pages.length; i++) {
    await writeFile(join(outDir, `page-${String(i + 1).padStart(3, '0')}.png`), result.pages[i]);
  }
  process.stdout.write(
    `inkpage export: ${result.chars.toLocaleString()} chars -> ${result.pages.length} page(s) in ${outDir}/\n`,
  );
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'serve';
  const config = resolveConfig();

  if (cmd === 'export') {
    await exportCmd(config, argv.slice(1));
    return;
  }
  serve(config);
}

main().catch((err) => {
  process.stderr.write(`inkpage: fatal: ${String(err)}\n`);
  process.exit(1);
});
