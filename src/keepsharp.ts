/**
 * Auto "keep sharp" heuristic.
 *
 * Imaged text is read by a language-vision prior, not an OCR engine. Prose
 * survives that round-trip because the prior repairs it; high-entropy tokens
 * (hashes, UUIDs, base64, long hex, absolute paths) do NOT — a single wrong
 * character is silent and unrecoverable. So before imaging a block we estimate
 * how much of it is precision-critical, and if that share is high we leave the
 * block as text. This is done automatically; the host does not have to tag
 * blocks by hand.
 */

const RE_UUID = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;
const RE_LONG_HEX = /\b[0-9a-fA-F]{16,}\b/g;
const RE_BASE64ISH = /\b[A-Za-z0-9+/]{24,}={0,2}\b/g;
const RE_ABS_PATH = /(?:[A-Za-z]:\\|\/)[\w.\-\\/]{12,}/g;

/** Sum the character length matched by a pattern across the string. */
function matchedChars(text: string, re: RegExp): number {
  let total = 0;
  for (const m of text.matchAll(re)) total += m[0].length;
  return total;
}

export interface SharpVerdict {
  keep: boolean;
  /** Fraction of the block occupied by precision-critical tokens (0..1). */
  ratio: number;
}

/**
 * @param threshold fraction of precision-critical characters above which the
 *   block is kept as text. Default 0.10 — even a modest share of hashes is
 *   enough reason not to gamble the whole block on the vision channel.
 */
export function shouldKeepSharp(text: string, threshold = 0.1): SharpVerdict {
  if (text.length === 0) return { keep: false, ratio: 0 };

  const critical =
    matchedChars(text, RE_UUID) +
    matchedChars(text, RE_LONG_HEX) +
    matchedChars(text, RE_BASE64ISH) +
    matchedChars(text, RE_ABS_PATH);

  const ratio = critical / text.length;
  return { keep: ratio >= threshold, ratio };
}
