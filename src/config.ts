/**
 * One typed config object, resolved once from three layers that each override
 * the previous: built-in defaults  <-  environment (INKPAGE_*)  <-  explicit
 * overrides passed by the host. Nothing mutates hidden module state — callers
 * hold their own resolved Config and pass it down.
 */

export interface Config {
  /** Master switch. When false the proxy is a transparent pass-through. */
  enabled: boolean;

  /**
   * Which Anthropic model families are allowed to receive imaged context.
   * A request qualifies when its model id equals one of these or starts with
   * `<base>-`. Default is intentionally narrow: only readers we trust to
   * decode dense pages accurately. Everything else is opt-in.
   */
  models: string[];

  /** Render the shared system prompt to image pages. */
  imageSystem: boolean;
  /** Render the tool-definition schemas to image pages. */
  imageTools: boolean;
  /** Render large historical tool_result blocks to image pages. */
  imageHistory: boolean;

  /** Keep this many most-recent conversation turns as plain text, never imaged. */
  keepRecentTurns: number;

  /** Skip imaging any single block shorter than this (chars). Small blocks
   *  rarely pay for the fixed per-image token floor. */
  minBlockChars: number;

  /** Skip the whole request if total imageable chars fall below this. */
  minTotalChars: number;

  /** Hard ceiling on PNG pages per request, to stay well under the API's
   *  100-image cap even with many tool_results. */
  maxPagesPerRequest: number;

  /** Log a per-request measurement row to `eventsLogPath`. */
  measure: boolean;
  /**
   * Shadow mode: compute the rewrite and measure the token delta, but forward
   * the ORIGINAL body untouched. Lets you learn what inkpage *would* save on
   * real traffic — on your real model, with your real prompt cache — without
   * changing a single response. Zero correctness risk.
   */
  shadow: boolean;
  /** Where the JSONL measurement log is written. */
  eventsLogPath: string;

  /** Upstream Anthropic base URL (no trailing slash). */
  upstream: string;

  /** Proxy listen host/port. */
  host: string;
  port: number;
}

const DEFAULTS: Config = {
  enabled: true,
  // Conservative default: only the strongest imaged-text reader. Widen via
  // INKPAGE_MODELS or the `models` override once you have measured a family.
  models: ['claude-fable-5'],
  imageSystem: true,
  imageTools: true,
  imageHistory: true,
  keepRecentTurns: 2,
  minBlockChars: 1500,
  minTotalChars: 3000,
  maxPagesPerRequest: 12,
  measure: true,
  shadow: false,
  eventsLogPath: defaultLogPath(),
  upstream: 'https://api.anthropic.com',
  host: '127.0.0.1',
  port: 47821,
};

function defaultLogPath(): string {
  const home =
    (typeof process !== 'undefined' &&
      (process.env?.HOME || process.env?.USERPROFILE)) ||
    '.';
  return `${home}/.inkpage/events.jsonl`;
}

/** Parse a truthy/falsey env flag. Unset returns `undefined` so it can defer. */
function envFlag(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === '' ) return undefined;
  if (/^(0|false|no|off|none)$/.test(v)) return false;
  return true;
}

function envInt(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) ? n : undefined;
}

/** Read the environment layer (INKPAGE_*) into a partial Config. */
function fromEnv(): Partial<Config> {
  const env = typeof process !== 'undefined' ? process.env ?? {} : {};
  const out: Partial<Config> = {};

  const enabled = envFlag(env.INKPAGE_ENABLED);
  if (enabled !== undefined) out.enabled = enabled;

  // INKPAGE_MODELS: CSV of model bases, or `off` to disable entirely.
  if (env.INKPAGE_MODELS !== undefined) {
    const raw = env.INKPAGE_MODELS.trim();
    if (/^(0|false|no|off|none)$/i.test(raw)) {
      out.models = [];
    } else if (raw) {
      out.models = raw.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }

  const sys = envFlag(env.INKPAGE_IMAGE_SYSTEM);
  if (sys !== undefined) out.imageSystem = sys;
  const tools = envFlag(env.INKPAGE_IMAGE_TOOLS);
  if (tools !== undefined) out.imageTools = tools;
  const hist = envFlag(env.INKPAGE_IMAGE_HISTORY);
  if (hist !== undefined) out.imageHistory = hist;

  const keep = envInt(env.INKPAGE_KEEP_RECENT_TURNS);
  if (keep !== undefined) out.keepRecentTurns = keep;
  const minBlock = envInt(env.INKPAGE_MIN_BLOCK_CHARS);
  if (minBlock !== undefined) out.minBlockChars = minBlock;
  const minTotal = envInt(env.INKPAGE_MIN_TOTAL_CHARS);
  if (minTotal !== undefined) out.minTotalChars = minTotal;
  const maxPages = envInt(env.INKPAGE_MAX_PAGES);
  if (maxPages !== undefined) out.maxPagesPerRequest = maxPages;

  const measure = envFlag(env.INKPAGE_MEASURE);
  if (measure !== undefined) out.measure = measure;
  const shadow = envFlag(env.INKPAGE_SHADOW);
  if (shadow !== undefined) out.shadow = shadow;
  if (env.INKPAGE_EVENTS_LOG) out.eventsLogPath = env.INKPAGE_EVENTS_LOG;

  if (env.INKPAGE_UPSTREAM) out.upstream = env.INKPAGE_UPSTREAM.replace(/\/$/, '');
  if (env.INKPAGE_HOST) out.host = env.INKPAGE_HOST;
  const port = envInt(env.INKPAGE_PORT);
  if (port !== undefined) out.port = port;

  return out;
}

/**
 * Resolve the effective config. Later layers win:
 *   DEFAULTS  <-  environment  <-  overrides
 */
export function resolveConfig(overrides: Partial<Config> = {}): Config {
  return { ...DEFAULTS, ...fromEnv(), ...overrides };
}

/** Expose the immutable defaults (handy for tests and the dashboard). */
export function defaultConfig(): Config {
  return { ...DEFAULTS };
}
