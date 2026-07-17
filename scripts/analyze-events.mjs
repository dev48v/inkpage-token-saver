/**
 * Summarize an inkpage events.jsonl measurement log.
 *
 *   node scripts/analyze-events.mjs [path-to-events.jsonl]
 *
 * Default path: ~/.inkpage/events.jsonl. Reports, overall and per-model:
 * request count, how often imaging would win, and the real token/percent delta
 * — computed from whatever traffic actually flowed through the proxy.
 */
import { readFile } from 'node:fs/promises';

const home = process.env.HOME || process.env.USERPROFILE || '.';
const path = process.argv[2] || `${home}/.inkpage/events.jsonl`;

function median(xs) {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function summarize(label, rows) {
  const scored = rows.filter((r) => typeof r.baselineTokens === 'number' && typeof r.transformedTokens === 'number');
  if (scored.length === 0) {
    console.log(`\n${label}: no scored rows (count_tokens returned nothing — check auth).`);
    return;
  }
  const totalBase = scored.reduce((a, r) => a + r.baselineTokens, 0);
  const totalXfrm = scored.reduce((a, r) => a + r.transformedTokens, 0);
  const totalSaved = totalBase - totalXfrm;
  const wins = scored.filter((r) => r.savedTokens > 0).length;
  const perReqPct = scored.map((r) => (r.baselineTokens ? (r.savedTokens / r.baselineTokens) * 100 : 0));

  console.log(`\n=== ${label} ===`);
  console.log(`requests scored     : ${scored.length}`);
  console.log(`would-save requests : ${wins}/${scored.length} (${Math.round((100 * wins) / scored.length)}%)`);
  console.log(`total baseline tok  : ${totalBase.toLocaleString()}`);
  console.log(`total imaged tok    : ${totalXfrm.toLocaleString()}`);
  console.log(`net saved tok       : ${totalSaved.toLocaleString()} (${totalBase ? Math.round((100 * totalSaved) / totalBase) : 0}% of input)`);
  console.log(`median saved / req  : ${Math.round(median(scored.map((r) => r.savedTokens))).toLocaleString()} tok`);
  console.log(`median % / req      : ${median(perReqPct).toFixed(1)}%`);
  const usd = scored.reduce((a, r) => a + (r.estimatedUsdSaved || 0), 0);
  console.log(`est. $ saved (rough): $${usd.toFixed(4)}`);
}

async function main() {
  let raw;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    console.error(`no log at ${path} — run the proxy in shadow mode first, then some traffic.`);
    process.exit(1);
  }
  const rows = raw.trim().split('\n').filter(Boolean).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);

  if (rows.length === 0) {
    console.error(`log at ${path} is empty.`);
    process.exit(1);
  }

  console.log(`log: ${path}`);
  console.log(`rows: ${rows.length}  |  shadow rows: ${rows.filter((r) => r.shadow).length}`);
  summarize('ALL MODELS', rows);

  const byModel = new Map();
  for (const r of rows) {
    const k = r.model || '(unknown)';
    if (!byModel.has(k)) byModel.set(k, []);
    byModel.get(k).push(r);
  }
  if (byModel.size > 1) for (const [m, rs] of byModel) summarize(`model: ${m}`, rs);

  console.log('\nnote: on a warm prompt cache the real bill delta is smaller than the raw');
  console.log('token delta above — cached text bills at ~0.1x, images bill at full rate.');
}

main();
