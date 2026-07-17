/**
 * Decides whether a given HTTP request may have its context imaged. Kept as a
 * pure function of primitives so the proxy router and any external caller can
 * never disagree about what qualifies.
 */

import type { Config } from './config.js';

export type SkipReason =
  | 'ok'
  | 'disabled'
  | 'method'
  | 'path'
  | 'empty'
  | 'model';

/** The exact Messages routes we transform. Anything else forwards untouched. */
const MESSAGES_PATHS = new Set([
  '/v1/messages',
  '/anthropic/v1/messages',
]);

/** Variant tags like `[1m]` are stripped so a base and its variants gate alike. */
function baseModel(model: string): string {
  return model.replace(/\[[^\]]*\]/g, '');
}

/** True when `model` is inside the configured allow-list (exact or `<base>-…`). */
export function modelAllowed(model: string | undefined | null, config: Config): boolean {
  if (typeof model !== 'string' || model.length === 0) return false;
  const base = baseModel(model);
  return config.models.some((m) => base === m || base.startsWith(`${m}-`));
}

export function isMessagesPath(pathname: string): boolean {
  return MESSAGES_PATHS.has(pathname);
}

export interface EligibilityInput {
  method: string;
  path: string;
  model?: string | null;
  bodyBytes?: number;
}

/**
 * @returns `ok:true` when the request should be transformed, otherwise a
 * machine-readable reason the dashboard can surface.
 */
export function checkEligibility(
  input: EligibilityInput,
  config: Config,
): { ok: boolean; reason: SkipReason } {
  if (!config.enabled || config.models.length === 0) {
    return { ok: false, reason: 'disabled' };
  }
  if (input.method.toUpperCase() !== 'POST') {
    return { ok: false, reason: 'method' };
  }
  if (!isMessagesPath(input.path)) {
    return { ok: false, reason: 'path' };
  }
  if (input.bodyBytes !== undefined && input.bodyBytes <= 0) {
    return { ok: false, reason: 'empty' };
  }
  if (!modelAllowed(input.model, config)) {
    return { ok: false, reason: 'model' };
  }
  return { ok: true, reason: 'ok' };
}
