/**
 * Minimal shapes for the slice of the Anthropic Messages API that inkpage
 * touches. We deliberately keep these loose (index signatures, optional fields)
 * because the proxy must round-trip fields it does not understand untouched.
 */

/** A base64 image block as the Messages API expects it. */
export interface ImageBlock {
  type: 'image';
  source: {
    type: 'base64';
    media_type: 'image/png';
    data: string;
  };
  [k: string]: unknown;
}

/** A plain text content block. */
export interface TextBlock {
  type: 'text';
  text: string;
  cache_control?: unknown;
  [k: string]: unknown;
}

/** A tool_result block; its `content` may be a string or an array of blocks. */
export interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id?: string;
  content?: string | ContentBlock[];
  [k: string]: unknown;
}

export type ContentBlock =
  | TextBlock
  | ImageBlock
  | ToolResultBlock
  | { type: string; [k: string]: unknown };

export interface Message {
  role: 'user' | 'assistant' | string;
  content: string | ContentBlock[];
  [k: string]: unknown;
}

/** A single tool definition (name + JSON schema). */
export interface ToolDef {
  name: string;
  description?: string;
  input_schema?: unknown;
  [k: string]: unknown;
}

/** The `system` field is either one string or an array of text blocks. */
export type SystemField = string | TextBlock[];

export interface MessagesBody {
  model?: string;
  system?: SystemField;
  tools?: ToolDef[];
  messages: Message[];
  [k: string]: unknown;
}

/** What the rewriter reports back about a single request. */
export interface RewriteStats {
  /** Did we change anything at all? */
  applied: boolean;
  /** How many PNG pages we produced across the whole request. */
  pageCount: number;
  /** Characters of text we moved off the text channel and into images. */
  imagedChars: number;
  /** Per-region breakdown for the dashboard. */
  regions: {
    system: boolean;
    tools: boolean;
    history: number; // count of tool_result blocks imaged
  };
}
