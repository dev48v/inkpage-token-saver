/**
 * Honest measurement.
 *
 * We never claim a savings number we did not observe. For every transformed
 * request the host can ask the upstream how many input tokens the ORIGINAL body
 * would have cost via the free `/v1/messages/count_tokens` endpoint, compare it
 * to the transformed body's count, and append the pair to a JSONL log. The
 * reported savings is then a measurement, not an estimate.
 *
 * This module only shapes bodies and appends log rows — the host owns transport.
 */

import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { MessagesBody } from './types.js';

/** Fields `/v1/messages/count_tokens` accepts. Anything else returns 400. */
const COUNT_TOKENS_FIELDS = [
  'model',
  'messages',
  'system',
  'tools',
  'tool_choice',
  'thinking',
  'mcp_servers',
] as const;

/**
 * Reduce a full Messages body to the subset `count_tokens` accepts. Returns a
 * new object; the input is untouched.
 */
export function toCountTokensBody(body: MessagesBody): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of COUNT_TOKENS_FIELDS) {
    if (body[field as keyof MessagesBody] !== undefined) {
      out[field] = body[field as keyof MessagesBody];
    }
  }
  return out;
}

export interface MeasurementRow {
  /** ISO timestamp supplied by the caller (this module never reads the clock). */
  ts: string;
  model?: string;
  /** Input tokens the untouched request would have cost. */
  baselineTokens: number | null;
  /** Input tokens the transformed request costs. */
  transformedTokens: number | null;
  pageCount: number;
  imagedChars: number;
  /** baseline - transformed, when both are known. */
  savedTokens: number | null;
  estimatedUsdSaved: number | null;
  /** True when this row was produced in shadow mode (original body forwarded). */
  shadow?: boolean;
}

/** Append one measurement row as a line of JSON, creating the dir if needed. */
export async function logMeasurement(path: string, row: MeasurementRow): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, `${JSON.stringify(row)}\n`, 'utf8');
  } catch {
    // Logging must never break the proxy path; swallow and move on.
  }
}
