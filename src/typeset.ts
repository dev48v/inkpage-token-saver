/**
 * Text -> PNG page renderer.
 *
 * The whole savings mechanism rests on one fact about vision-language models:
 * an image's token cost is set by its pixel dimensions, not by how many
 * characters are drawn inside it. So we pack text as tightly as it stays
 * legible, on a page sized to sit just under the Messages API's resample
 * threshold (long edge <= 1540 px), and let the model read it back.
 *
 * Unlike a prebuilt bitmap atlas, we typeset at runtime with a real monospace
 * font via @napi-rs/canvas and derive every layout constant from measured font
 * metrics — so changing the font size is a one-line change, not a regenerated
 * lookup table.
 */

import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/** Long-edge pixel bound. Above ~1568 px the API resamples and blurs glyphs. */
const MAX_EDGE_PX = 1540;
/** Inner margin around the text block. */
const PAD = 8;
/** Glyph size. Small enough to be dense, large enough for a strong reader. */
const FONT_PX = 12;
/** Line advance as a multiple of font size. */
const LINE_FACTOR = 1.2;

/**
 * Visible stand-in for a real newline when reflowing. Reflow flattens the text
 * into one stream and re-wraps it to fill every row edge to edge — otherwise a
 * block of short lines wastes most of each row and the page count (and token
 * cost) balloons. The model is told, in the banner, that `¶` marks an original
 * line break. `¶` is Latin-1, so it renders in essentially every monospace
 * font (no tofu) and is vanishingly rare in real code or logs.
 */
export const NL_SENTINEL = '¶';

/** One short banner drawn at the top of every page so the model knows the
 *  pixels are context it should read, not a UI screenshot, and what `↵` means. */
const BANNER = 'inkpage: imaged context — read as text; ¶ = original newline';

let fontFamily = 'monospace';
let fontReady = false;

/** Register the bundled monospace font once, if present; otherwise fall back
 *  to whatever monospace the host provides. Idempotent. */
function ensureFont(): void {
  if (fontReady) return;
  fontReady = true;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    // dist/typeset.js -> ../assets/mono.ttf ; src/typeset.ts -> ../assets/mono.ttf
    const candidates = [
      resolve(here, '../assets/mono.ttf'),
      resolve(here, '../../assets/mono.ttf'),
    ];
    for (const path of candidates) {
      if (existsSync(path) && GlobalFonts.registerFromPath(path, 'InkpageMono')) {
        fontFamily = 'InkpageMono, monospace';
        return;
      }
    }
  } catch {
    /* fall through to system monospace */
  }
  fontFamily = 'monospace';
}

export interface TypesetOptions {
  /** Override the glyph size in px. */
  fontPx?: number;
  /** Draw the instruction banner. Default true. */
  banner?: boolean;
  /**
   * Pack rows edge-to-edge by flattening newlines into `↵` sentinels. Default
   * true — this is what makes imaging pay off on real (short-line) content.
   * Turn off only when exact visual line layout matters more than density.
   */
  reflow?: boolean;
}

export interface TypesetResult {
  /** PNG bytes, one Buffer per page. */
  pages: Buffer[];
  /** Characters actually drawn (excludes wrap bookkeeping). */
  chars: number;
  /** Rows of text that fit on a full page — useful for capacity math. */
  rowsPerPage: number;
  /** Columns of text that fit on a full page. */
  cols: number;
}

interface Metrics {
  charW: number;
  lineH: number;
  cols: number;
  rowsPerPage: number;
  bannerRows: number;
  fontPx: number;
}

/** Derive layout from measured metrics for the chosen font size. */
function computeMetrics(fontPx: number, banner: boolean): Metrics {
  ensureFont();
  const probe = createCanvas(64, 64);
  const ctx = probe.getContext('2d');
  ctx.font = `${fontPx}px ${fontFamily}`;
  // Monospace: every glyph shares this advance. Round up so we never overrun.
  const charW = Math.max(1, Math.ceil(ctx.measureText('M').width));
  const lineH = Math.ceil(fontPx * LINE_FACTOR);

  const usableW = MAX_EDGE_PX - 2 * PAD;
  const usableH = MAX_EDGE_PX - 2 * PAD;
  const cols = Math.max(1, Math.floor(usableW / charW));
  const totalRows = Math.max(1, Math.floor(usableH / lineH));
  const bannerRows = banner ? 2 : 0; // banner line + one blank spacer
  const rowsPerPage = Math.max(1, totalRows - bannerRows);

  return { charW, lineH, cols, rowsPerPage, bannerRows, fontPx };
}

/** Hard-wrap one logical line to `cols`, iterating by code point so wide/astral
 *  characters are not split mid-glyph. Empty input yields a single empty row. */
function wrapLine(line: string, cols: number): string[] {
  const cps = Array.from(line);
  if (cps.length === 0) return [''];
  const rows: string[] = [];
  for (let i = 0; i < cps.length; i += cols) {
    rows.push(cps.slice(i, i + cols).join(''));
  }
  return rows;
}

/** Flatten text into wrapped display rows.
 *  reflow=true : join lines with `↵` and fill every row edge to edge (dense).
 *  reflow=false: preserve each logical line as its own row (faithful layout). */
function toRows(text: string, cols: number, reflow: boolean): string[] {
  if (reflow) {
    const stream = text.split('\n').join(NL_SENTINEL);
    return wrapLine(stream, cols);
  }
  const rows: string[] = [];
  for (const logical of text.split('\n')) {
    for (const row of wrapLine(logical, cols)) rows.push(row);
  }
  return rows;
}

/** Render one page of already-wrapped rows to PNG bytes. */
function renderPage(rows: string[], m: Metrics, banner: boolean): Buffer {
  const contentRows = rows.length + m.bannerRows;
  const width = 2 * PAD + m.cols * m.charW;
  const height = 2 * PAD + contentRows * m.lineH;

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  // White page, black ink — the highest-contrast, most reliably read pairing.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#000000';
  ctx.font = `${m.fontPx}px ${fontFamily}`;
  ctx.textBaseline = 'top';

  let y = PAD;
  if (banner) {
    ctx.fillStyle = '#555555';
    ctx.fillText(BANNER, PAD, y);
    ctx.fillStyle = '#000000';
    y += m.lineH * 2;
  }
  for (const row of rows) {
    ctx.fillText(row, PAD, y);
    y += m.lineH;
  }

  return canvas.toBuffer('image/png');
}

/**
 * Typeset `text` into one or more PNG pages.
 *
 * @param maxPages hard cap on pages; overflow rows are dropped with a trailing
 *   "[+N more rows truncated]" marker so the omission is visible to the model
 *   rather than silent.
 */
export function typeset(
  text: string,
  maxPages: number,
  opts: TypesetOptions = {},
): TypesetResult {
  const banner = opts.banner !== false;
  const reflow = opts.reflow !== false;
  const m = computeMetrics(opts.fontPx ?? FONT_PX, banner);

  let rows = toRows(text, m.cols, reflow);
  const capacity = maxPages * m.rowsPerPage;
  if (rows.length > capacity) {
    const dropped = rows.length - (capacity - 1);
    rows = rows.slice(0, capacity - 1);
    rows.push(`[+${dropped} more rows truncated by inkpage]`);
  }

  const pages: Buffer[] = [];
  for (let i = 0; i < rows.length; i += m.rowsPerPage) {
    const slice = rows.slice(i, i + m.rowsPerPage);
    pages.push(renderPage(slice, m, banner));
  }
  if (pages.length === 0) pages.push(renderPage([''], m, banner));

  return {
    pages,
    chars: text.length,
    rowsPerPage: m.rowsPerPage,
    cols: m.cols,
  };
}

/** Convenience: typeset and return base64 PNG strings ready for image blocks. */
export function typesetToBase64(
  text: string,
  maxPages: number,
  opts: TypesetOptions = {},
): { data: string[]; result: TypesetResult } {
  const result = typeset(text, maxPages, opts);
  return { data: result.pages.map((p) => p.toString('base64')), result };
}

export interface PageBudget {
  cols: number;
  rowsPerPage: number;
  /** Characters a single full page holds when reflowed edge-to-edge. */
  capacityChars: number;
  /** Vision-token cost of one full page at this layout. */
  fullPageTokens: number;
  charW: number;
  lineH: number;
  bannerRows: number;
}

/** Layout capacity + per-page token cost for the current font. Cached per size. */
const budgetCache = new Map<number, PageBudget>();
export function pageBudget(fontPx: number = FONT_PX): PageBudget {
  const cached = budgetCache.get(fontPx);
  if (cached) return cached;
  const m = computeMetrics(fontPx, true);
  const width = 2 * PAD + m.cols * m.charW;
  const fullHeight = 2 * PAD + (m.rowsPerPage + m.bannerRows) * m.lineH;
  const budget: PageBudget = {
    cols: m.cols,
    rowsPerPage: m.rowsPerPage,
    capacityChars: m.cols * m.rowsPerPage,
    fullPageTokens: Math.ceil((width * fullHeight) / 750),
    charW: m.charW,
    lineH: m.lineH,
    bannerRows: m.bannerRows,
  };
  budgetCache.set(fontPx, budget);
  return budget;
}

/**
 * Estimate the vision-token cost of imaging `chars` of reflowed text, summing
 * full pages plus a short final page. Conservative (assumes worst-case fill),
 * so the profitability gate never over-promises.
 */
export function estimateImageTokens(chars: number, fontPx: number = FONT_PX): number {
  const b = pageBudget(fontPx);
  if (chars <= 0) return 0;
  const totalRows = Math.ceil(chars / b.cols);
  const fullPages = Math.floor(totalRows / b.rowsPerPage);
  const remRows = totalRows % b.rowsPerPage;
  const width = 2 * PAD + b.cols * b.charW;
  let tokens = fullPages * b.fullPageTokens;
  if (remRows > 0) {
    const h = 2 * PAD + (remRows + b.bannerRows) * b.lineH;
    tokens += Math.ceil((width * h) / 750);
  }
  return tokens;
}
