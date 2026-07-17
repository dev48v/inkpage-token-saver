/**
 * Transport-light proxy core.
 *
 * Takes the pieces of an inbound HTTP request, decides whether it is eligible,
 * rewrites the body when it is, forwards to the upstream with global `fetch`,
 * and returns the upstream response for the host to stream back verbatim. Only
 * the *request* is ever transformed; responses pass through untouched.
 *
 * Token measurement is fired in the background so it never adds latency to the
 * user's request.
 */

import type { Config } from './config.js';
import type { MessagesBody, RewriteStats } from './types.js';
import { checkEligibility, type SkipReason } from './eligibility.js';
import { rewriteBody } from './rewrite.js';
import { toCountTokensBody, logMeasurement, type MeasurementRow } from './measure.js';
import { tokensToUsd } from './pricing.js';

export interface ProxyInput {
  method: string;
  /** Path only, e.g. `/v1/messages`. */
  path: string;
  /** Raw query string including leading `?`, or ''. */
  search: string;
  headers: Record<string, string>;
  body: Buffer | null;
}

export interface ProxyEvent {
  ts: string;
  method: string;
  path: string;
  model?: string;
  status: number;
  durationMs: number;
  /** True when the FORWARDED body was actually imaged (never true in shadow). */
  transformed: boolean;
  /** True when a rewrite was computed+measured but not forwarded (shadow mode). */
  shadow: boolean;
  reason: SkipReason;
  stats?: RewriteStats;
}

export interface HandledResponse {
  status: number;
  headers: Record<string, string>;
  body: ReadableStream<Uint8Array> | Uint8Array | null;
  event: ProxyEvent;
}

export interface ProxyHooks {
  onEvent?: (event: ProxyEvent) => void;
  /** Supplies the wall-clock timestamp; injected so the core stays testable. */
  now?: () => string;
}

/** Header names we must not forward as-is (fetch recomputes or they leak hop state). */
const STRIP_HEADERS = new Set(['host', 'content-length', 'connection', 'accept-encoding']);

function forwardHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!STRIP_HEADERS.has(k.toLowerCase())) out[k] = v;
  }
  return out;
}

function parseBody(body: Buffer | null): MessagesBody | null {
  if (!body || body.length === 0) return null;
  try {
    const obj = JSON.parse(body.toString('utf8'));
    return obj && typeof obj === 'object' ? (obj as MessagesBody) : null;
  } catch {
    return null;
  }
}

/** Create a request handler bound to a config. */
export function createProxy(config: Config, hooks: ProxyHooks = {}) {
  const now = hooks.now ?? (() => new Date().toISOString());

  async function handle(input: ProxyInput): Promise<HandledResponse> {
    const started = Date.now();
    const url = `${config.upstream}${input.path}${input.search}`;
    const parsed = parseBody(input.body);
    const model = typeof parsed?.model === 'string' ? parsed.model : undefined;

    const elig = checkEligibility(
      { method: input.method, path: input.path, model, bodyBytes: input.body?.length ?? 0 },
      config,
    );

    let outBody: Buffer | null = input.body;
    let stats: RewriteStats | undefined;

    if (elig.ok && parsed) {
      const rewritten = rewriteBody(parsed, config);
      stats = rewritten.stats;
      if (stats.applied) {
        // Shadow mode forwards the ORIGINAL untouched but still measures the
        // delta; normal mode forwards the imaged body.
        if (!config.shadow) {
          outBody = Buffer.from(JSON.stringify(rewritten.body), 'utf8');
        }
        if (config.measure) {
          void measure(config, input, parsed, rewritten.body, model, stats, now());
        }
      }
    }

    const upstream = await fetch(url, {
      method: input.method,
      headers: forwardHeaders(input.headers),
      body: outBody ?? undefined,
    });

    const event: ProxyEvent = {
      ts: now(),
      method: input.method,
      path: input.path,
      model,
      status: upstream.status,
      durationMs: Date.now() - started,
      transformed: Boolean(stats?.applied) && !config.shadow,
      shadow: config.shadow && Boolean(stats?.applied),
      reason: elig.reason,
      stats,
    };
    hooks.onEvent?.(event);

    const respHeaders: Record<string, string> = {};
    upstream.headers.forEach((v, k) => {
      if (k.toLowerCase() !== 'content-encoding' && k.toLowerCase() !== 'content-length') {
        respHeaders[k] = v;
      }
    });

    return { status: upstream.status, headers: respHeaders, body: upstream.body, event };
  }

  return { handle };
}

/** Count input tokens for a body via the free count_tokens endpoint. */
async function countTokens(
  config: Config,
  headers: Record<string, string>,
  bodyObj: Record<string, unknown>,
): Promise<number | null> {
  try {
    const res = await fetch(`${config.upstream}/v1/messages/count_tokens`, {
      method: 'POST',
      headers: { ...forwardHeaders(headers), 'content-type': 'application/json' },
      body: JSON.stringify(bodyObj),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { input_tokens?: number };
    return typeof json.input_tokens === 'number' ? json.input_tokens : null;
  } catch {
    return null;
  }
}

/** Background: measure baseline vs transformed token cost and log the row. */
async function measure(
  config: Config,
  input: ProxyInput,
  original: MessagesBody,
  transformed: MessagesBody,
  model: string | undefined,
  stats: RewriteStats,
  ts: string,
): Promise<void> {
  const [baseline, after] = await Promise.all([
    countTokens(config, input.headers, toCountTokensBody(original)),
    countTokens(config, input.headers, toCountTokensBody(transformed)),
  ]);
  const saved = baseline !== null && after !== null ? baseline - after : null;
  const row: MeasurementRow = {
    ts,
    model,
    baselineTokens: baseline,
    transformedTokens: after,
    pageCount: stats.pageCount,
    imagedChars: stats.imagedChars,
    savedTokens: saved,
    estimatedUsdSaved: saved !== null ? tokensToUsd(saved, model) : null,
    shadow: config.shadow,
  };
  await logMeasurement(config.eventsLogPath, row);
}
