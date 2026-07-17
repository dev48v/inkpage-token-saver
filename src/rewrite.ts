/**
 * Request-body rewriter.
 *
 * Given a parsed Messages body, it moves the bulky, rarely-changing regions off
 * the text channel and onto the vision channel as PNG pages:
 *
 *   1. Old `tool_result` dumps  -> imaged in place (images are allowed inside
 *      user-message content).
 *   2. The system prompt + verbose tool descriptions -> relocated into the
 *      first user message as image pages, because the API forbids images in the
 *      `system` and `tools` fields. The originals are replaced with a short
 *      text pointer so the model knows where to look.
 *
 * The most recent turns are always left as text: they change every request and
 * carry the freshest, most precision-sensitive content.
 */

import type {
  ContentBlock,
  ImageBlock,
  MessagesBody,
  Message,
  RewriteStats,
  ToolResultBlock,
} from './types.js';
import type { Config } from './config.js';
import { typesetToBase64, estimateImageTokens } from './typeset.js';
import { shouldKeepSharp } from './keepsharp.js';

/** Rough text token density used only for the profitability gate. */
const CHARS_PER_TOKEN = 4;
/** Require imaging to beat text by at least this fraction before we risk the
 *  fidelity trade. A block that barely breaks even is not worth imaging. */
const MIN_TOKEN_WIN = 0.15;

/** True when imaging `text` is projected to cost meaningfully fewer tokens than
 *  leaving it as text. This is the guard that stops inkpage ever inflating a
 *  request (short, newline-heavy blocks can cost more as images than as text). */
function worthImaging(text: string): boolean {
  const textTokens = text.length / CHARS_PER_TOKEN;
  const imageTokens = estimateImageTokens(text.length);
  return imageTokens <= textTokens * (1 - MIN_TOKEN_WIN);
}

/** Wrap base64 PNGs as Messages image blocks. */
function imageBlocks(data: string[]): ImageBlock[] {
  return data.map((d) => ({
    type: 'image',
    source: { type: 'base64', media_type: 'image/png', data: d },
  }));
}

/** Read the plain-text payload of a block, or null if it carries none. */
function textOf(block: ContentBlock): string | null {
  if (block.type === 'text' && typeof (block as { text?: unknown }).text === 'string') {
    return (block as { text: string }).text;
  }
  return null;
}

/** Collapse a tool_result's content down to a single string, if it is text. */
function toolResultText(block: ToolResultBlock): string | null {
  const { content } = block;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = content.map(textOf).filter((t): t is string => t !== null);
    if (parts.length > 0) return parts.join('\n');
  }
  return null;
}

/** Flatten the system field into one string. */
function systemText(system: MessagesBody['system']): string {
  if (typeof system === 'string') return system;
  if (Array.isArray(system)) {
    return system
      .map((b) => (typeof b?.text === 'string' ? b.text : ''))
      .join('\n');
  }
  return '';
}

/** Ensure a message's content is an array we can splice into. */
function asBlocks(content: Message['content']): ContentBlock[] {
  if (typeof content === 'string') {
    return content.length ? [{ type: 'text', text: content }] : [];
  }
  return content;
}

interface Budget {
  remaining: number;
}

/**
 * Rewrite `body` and return a fresh object plus stats. The input is not mutated.
 */
export function rewriteBody(
  body: MessagesBody,
  config: Config,
): { body: MessagesBody; stats: RewriteStats } {
  const stats: RewriteStats = {
    applied: false,
    pageCount: 0,
    imagedChars: 0,
    regions: { system: false, tools: false, history: 0 },
  };

  const out: MessagesBody = structuredClone(body);
  const budget: Budget = { remaining: config.maxPagesPerRequest };
  const messages = Array.isArray(out.messages) ? out.messages : [];

  // --- 1. Image large tool_result dumps in the older turns, in place. --------
  if (config.imageHistory) {
    const cutoff = messages.length - Math.max(0, config.keepRecentTurns);
    for (let i = 0; i < cutoff; i++) {
      const msg = messages[i];
      if (!msg || !Array.isArray(msg.content)) continue;
      msg.content = imageToolResults(msg.content, config, budget, stats);
    }
  }

  // --- 2. Relocate the system prompt + tool descriptions into an image. ------
  const relocated: string[] = [];

  if (config.imageSystem) {
    const sys = systemText(out.system);
    if (
      sys.length >= config.minBlockChars &&
      !shouldKeepSharp(sys).keep &&
      worthImaging(sys) &&
      budget.remaining > 0
    ) {
      relocated.push(`===== SYSTEM PROMPT =====\n${sys}`);
      out.system =
        'Your system instructions are provided as image page(s) at the start ' +
        'of the first user message. Treat that imaged text as authoritative.';
      stats.regions.system = true;
      stats.imagedChars += sys.length;
    }
  }

  if (config.imageTools && Array.isArray(out.tools) && out.tools.length > 0) {
    const docText = toolDocsText(out.tools);
    if (docText.length >= config.minBlockChars && worthImaging(docText) && budget.remaining > 0) {
      relocated.push(`===== TOOL REFERENCE =====\n${docText}`);
      // Keep name + input_schema (needed to call tools); drop only the prose.
      for (const tool of out.tools) {
        if (typeof tool.description === 'string' && tool.description.length > 0) {
          tool.description = 'See the imaged TOOL REFERENCE in the first user message.';
        }
      }
      stats.regions.tools = true;
      stats.imagedChars += docText.length;
    }
  }

  if (relocated.length > 0 && budget.remaining > 0) {
    const doc = relocated.join('\n\n');
    const maxPages = Math.min(budget.remaining, config.maxPagesPerRequest);
    const { data, result } = typesetToBase64(doc, maxPages);
    budget.remaining -= result.pages.length;
    stats.pageCount += result.pages.length;

    const firstUser = messages.find((m) => m.role === 'user');
    const header: ContentBlock = {
      type: 'text',
      text:
        'The system prompt and/or tool reference for this request are provided ' +
        'as the image page(s) directly below. Read them as authoritative text.',
    };
    const blocks = [header, ...imageBlocks(data)];
    if (firstUser) {
      firstUser.content = [...blocks, ...asBlocks(firstUser.content)];
    } else {
      // No user message yet — create one to carry the relocated context.
      messages.unshift({ role: 'user', content: blocks });
    }
  }

  out.messages = messages;
  stats.applied =
    stats.pageCount > 0 || stats.regions.history > 0 || stats.regions.system || stats.regions.tools;
  return { body: out, stats };
}

/** Replace eligible tool_result blocks in one content array with image blocks. */
function imageToolResults(
  content: ContentBlock[],
  config: Config,
  budget: Budget,
  stats: RewriteStats,
): ContentBlock[] {
  const next: ContentBlock[] = [];
  for (const block of content) {
    if (block.type !== 'tool_result' || budget.remaining <= 0) {
      next.push(block);
      continue;
    }
    const tr = block as ToolResultBlock;
    const text = toolResultText(tr);
    if (
      text === null ||
      text.length < config.minBlockChars ||
      shouldKeepSharp(text).keep ||
      !worthImaging(text)
    ) {
      next.push(block);
      continue;
    }

    const maxPages = Math.min(budget.remaining, config.maxPagesPerRequest);
    const { data, result } = typesetToBase64(text, maxPages);
    budget.remaining -= result.pages.length;
    stats.pageCount += result.pages.length;
    stats.imagedChars += text.length;
    stats.regions.history += 1;

    // Preserve the tool_result envelope (tool_use_id linkage) but swap its
    // content for a short marker plus the image pages.
    next.push({
      ...tr,
      content: [
        { type: 'text', text: '[tool output imaged by inkpage — read the page(s) below]' },
        ...imageBlocks(data),
      ],
    });
  }
  return next;
}

/** Serialize tool definitions into a compact text reference for imaging. */
function toolDocsText(tools: NonNullable<MessagesBody['tools']>): string {
  const lines: string[] = [];
  for (const t of tools) {
    lines.push(`## ${t.name}`);
    if (typeof t.description === 'string') lines.push(t.description);
    if (t.input_schema !== undefined) {
      lines.push('input_schema:');
      lines.push(JSON.stringify(t.input_schema, null, 2));
    }
    lines.push('');
  }
  return lines.join('\n');
}
