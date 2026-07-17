/**
 * Token -> dollar estimates, and the pixels -> image-token formula.
 *
 * These numbers only drive the dashboard's "estimated $ saved" label; the
 * durable, price-independent metric is the token delta measured against the
 * live `count_tokens` counterfactual (see measure.ts). Prices move — tokens
 * don't.
 */

/** Anthropic's public rule: an image costs about width*height / 750 tokens. */
export function imageTokens(widthPx: number, heightPx: number): number {
  return Math.ceil((widthPx * heightPx) / 750);
}

/** Input price in USD per 1,000,000 tokens, keyed by model base. */
const INPUT_USD_PER_MTOK: Record<string, number> = {
  'claude-fable-5': 1.0,
  'claude-sonnet-5': 3.0,
  'claude-opus-4-8': 15.0,
  'claude-haiku-4-5': 0.8,
};

const FALLBACK_USD_PER_MTOK = 3.0;

function baseModel(model: string): string {
  return model.replace(/\[[^\]]*\]/g, '');
}

/** Look up the input price for a model, falling back to a mid-range default. */
export function inputPricePerMTok(model: string | undefined): number {
  if (!model) return FALLBACK_USD_PER_MTOK;
  const base = baseModel(model);
  for (const [key, price] of Object.entries(INPUT_USD_PER_MTOK)) {
    if (base === key || base.startsWith(`${key}-`)) return price;
  }
  return FALLBACK_USD_PER_MTOK;
}

/** Convert a token count to an estimated USD cost for the given model. */
export function tokensToUsd(tokens: number, model: string | undefined): number {
  return (tokens / 1_000_000) * inputPricePerMTok(model);
}
