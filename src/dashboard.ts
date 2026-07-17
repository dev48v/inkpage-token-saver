/**
 * Zero-dependency dashboard page. Renders a snapshot of live stats plus the
 * effective config as a single self-contained HTML string.
 */

import type { Config } from './config.js';
import type { StatsSnapshot } from './stats.js';

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;',
  );
}

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

export function renderDashboard(stats: StatsSnapshot, config: Config): string {
  const rate =
    stats.requests > 0 ? Math.round((stats.transformed / stats.requests) * 100) : 0;

  const rows = stats.recent
    .map((e) => {
      const badge = e.transformed
        ? '<span class="ok">imaged</span>'
        : `<span class="skip">${esc(e.reason)}</span>`;
      const pages = e.stats ? e.stats.pageCount : 0;
      return `<tr>
        <td>${esc(e.ts.replace('T', ' ').replace('Z', ''))}</td>
        <td>${esc(e.model ?? '—')}</td>
        <td>${e.status}</td>
        <td>${e.durationMs} ms</td>
        <td>${badge}</td>
        <td>${pages}</td>
      </tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>inkpage-token-saver</title>
<style>
  :root { color-scheme: light dark; --fg:#111; --muted:#666; --bg:#fafafa; --card:#fff; --line:#e5e5e5; --ok:#0a7; --skip:#b60; }
  @media (prefers-color-scheme: dark) {
    :root { --fg:#eee; --muted:#999; --bg:#111; --card:#1b1b1b; --line:#2a2a2a; }
  }
  * { box-sizing: border-box; }
  body { margin:0; font:14px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif; color:var(--fg); background:var(--bg); }
  header { padding:24px 32px; border-bottom:1px solid var(--line); }
  h1 { margin:0; font-size:20px; } h1 span { color:var(--muted); font-weight:400; }
  main { padding:24px 32px; max-width:960px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:16px; margin-bottom:24px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px; }
  .card b { display:block; font-size:28px; font-weight:600; } .card small { color:var(--muted); }
  table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  th,td { text-align:left; padding:8px 12px; border-bottom:1px solid var(--line); font-variant-numeric:tabular-nums; }
  th { font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); }
  tr:last-child td { border-bottom:none; }
  .ok { color:var(--ok); font-weight:600; } .skip { color:var(--skip); }
  .cfg { color:var(--muted); font-size:13px; margin-top:24px; }
  code { background:var(--line); padding:1px 5px; border-radius:4px; }
</style>
</head>
<body>
<header>
  <h1>inkpage <span>· token-saver dashboard</span></h1>
</header>
<main>
  <div class="grid">
    <div class="card"><b>${fmt(stats.requests)}</b><small>requests seen</small></div>
    <div class="card"><b>${fmt(stats.transformed)}</b><small>imaged (${rate}%)</small></div>
    <div class="card"><b>${fmt(stats.pages)}</b><small>PNG pages made</small></div>
    <div class="card"><b>${fmt(stats.imagedChars)}</b><small>chars moved to images</small></div>
  </div>

  <table>
    <thead><tr><th>time</th><th>model</th><th>status</th><th>latency</th><th>outcome</th><th>pages</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6">no requests yet — point Claude Code at this proxy</td></tr>'}</tbody>
  </table>

  <p class="cfg">
    upstream <code>${esc(config.upstream)}</code> ·
    models <code>${esc(config.models.join(', ') || 'none')}</code> ·
    keep-recent <code>${config.keepRecentTurns}</code> turns ·
    measurement <code>${config.measure ? 'on' : 'off'}</code> →
    <code>${esc(config.eventsLogPath)}</code>
  </p>
</main>
</body>
</html>`;
}
