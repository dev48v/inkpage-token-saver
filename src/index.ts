/**
 * Public library surface. Import these to embed inkpage's rendering and body
 * transform in your own tooling, without running the proxy.
 *
 *   import { rewriteBody, typeset, resolveConfig } from 'inkpage-token-saver';
 */

export { resolveConfig, defaultConfig, type Config } from './config.js';
export { typeset, typesetToBase64, type TypesetResult, type TypesetOptions } from './typeset.js';
export { rewriteBody } from './rewrite.js';
export { checkEligibility, modelAllowed, isMessagesPath, type SkipReason } from './eligibility.js';
export { shouldKeepSharp, type SharpVerdict } from './keepsharp.js';
export { toCountTokensBody, logMeasurement, type MeasurementRow } from './measure.js';
export { imageTokens, tokensToUsd, inputPricePerMTok } from './pricing.js';
export { createProxy, type ProxyInput, type ProxyEvent, type HandledResponse } from './proxy.js';
export type {
  MessagesBody,
  Message,
  ContentBlock,
  TextBlock,
  ImageBlock,
  ToolResultBlock,
  ToolDef,
  RewriteStats,
} from './types.js';
