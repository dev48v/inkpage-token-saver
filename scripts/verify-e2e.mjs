/**
 * End-to-end smoke test with a MOCK Anthropic upstream (no real API calls).
 *
 * 1. Stand up a fake upstream that implements /v1/messages and a realistic
 *    /v1/messages/count_tokens (text ~ len/4 tokens; each image a flat 1500).
 * 2. Boot the real inkpage proxy pointed at that upstream.
 * 3. Send one fat request through the proxy and assert:
 *      - the upstream received a TRANSFORMED body (image blocks, stubbed system)
 *      - the measurement log shows baselineTokens > transformedTokens
 *      - the dashboard renders.
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';

const UP_PORT = 47999;
const PROXY_PORT = 47821;
const LOG = new URL('./verify-events.jsonl', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

function countTokensOf(body) {
  let t = 0;
  const textTok = (s) => Math.ceil((s?.length ?? 0) / 4);
  if (typeof body.system === 'string') t += textTok(body.system);
  else if (Array.isArray(body.system)) for (const b of body.system) t += textTok(b.text);
  if (Array.isArray(body.tools)) t += textTok(JSON.stringify(body.tools));
  for (const m of body.messages ?? []) {
    if (typeof m.content === 'string') { t += textTok(m.content); continue; }
    for (const b of m.content ?? []) {
      if (b.type === 'image') t += 1500;
      else if (b.type === 'text') t += textTok(b.text);
      else if (b.type === 'tool_result') {
        if (typeof b.content === 'string') t += textTok(b.content);
        else for (const c of b.content ?? []) {
          if (c.type === 'image') t += 1500; else t += textTok(c.text);
        }
      }
    }
  }
  return t;
}

let received = null;

const upstream = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw || '{}');
    if (req.url.endsWith('/count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ input_tokens: countTokensOf(body) }));
      return;
    }
    received = body; // the /v1/messages call the proxy forwarded
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_mock', type: 'message', role: 'assistant',
      content: [{ type: 'text', text: 'ok' }] }));
  });
});

function makeFatRequest() {
  return {
    model: 'claude-fable-5',
    system: 'You are a meticulous coding assistant. '.repeat(200),
    tools: [{ name: 'read_file', description: 'Read a file. '.repeat(100), input_schema: { type: 'object' } }],
    messages: [
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'source line of code\n'.repeat(600) }] },
      { role: 'assistant', content: 'done reading' },
      { role: 'user', content: 'now summarise it' },
    ],
    max_tokens: 256,
    stream: false,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await rm(LOG, { force: true });
  await new Promise((r) => upstream.listen(UP_PORT, '127.0.0.1', r));

  const proxy = spawn(process.execPath, ['dist/cli.js', 'serve'], {
    env: {
      ...process.env,
      INKPAGE_UPSTREAM: `http://127.0.0.1:${UP_PORT}`,
      INKPAGE_MODELS: 'claude-fable-5',
      INKPAGE_MIN_BLOCK_CHARS: '50',
      INKPAGE_KEEP_RECENT_TURNS: '0',
      INKPAGE_PORT: String(PROXY_PORT),
      INKPAGE_EVENTS_LOG: LOG,
    },
    stdio: 'inherit',
  });

  const fail = (m) => { console.error('FAIL:', m); proxy.kill(); upstream.close(); process.exit(1); };

  await sleep(1200); // let the server bind

  // Fire the fat request through the proxy.
  const res = await fetch(`http://127.0.0.1:${PROXY_PORT}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'test', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(makeFatRequest()),
  });
  const answer = await res.json();
  if (answer.id !== 'msg_mock') fail('proxy did not forward to upstream');

  // The upstream must have seen a transformed body.
  if (!received) fail('upstream never received /v1/messages');
  const firstUser = received.messages.find((m) => m.role === 'user');
  const hasImg = Array.isArray(firstUser.content) && firstUser.content.some((b) => b.type === 'image');
  if (!hasImg) fail('forwarded body has no image blocks');
  if (typeof received.system !== 'string' || received.system.length > 300) fail('system was not stubbed');

  // Dashboard renders.
  const dash = await (await fetch(`http://127.0.0.1:${PROXY_PORT}/`)).text();
  if (!dash.includes('inkpage')) fail('dashboard did not render');

  // Measurement log shows a real token cut.
  await sleep(800);
  const log = await readFile(LOG, 'utf8').catch(() => '');
  const row = log.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).pop();
  if (!row) fail('no measurement row logged');
  if (!(row.baselineTokens > row.transformedTokens)) fail(`no token saving: ${JSON.stringify(row)}`);

  console.log('\n=== E2E PASS ===');
  console.log(`baseline tokens : ${row.baselineTokens}`);
  console.log(`imaged tokens   : ${row.transformedTokens}`);
  console.log(`saved tokens    : ${row.savedTokens} (${Math.round(100 * row.savedTokens / row.baselineTokens)}%)`);
  console.log(`pages produced  : ${row.pageCount}, chars imaged: ${row.imagedChars}`);

  proxy.kill();
  upstream.close();
  await rm(LOG, { force: true });
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
