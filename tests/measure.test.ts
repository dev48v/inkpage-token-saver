import { describe, it, expect } from 'vitest';
import { toCountTokensBody } from '../src/measure.js';
import type { MessagesBody } from '../src/types.js';

describe('toCountTokensBody', () => {
  it('keeps only fields the count_tokens endpoint accepts', () => {
    const body = {
      model: 'claude-fable-5',
      system: 'sys',
      tools: [{ name: 't' }],
      messages: [{ role: 'user', content: 'hi' }],
      max_tokens: 1024,
      stream: true,
      metadata: { user_id: 'x' },
    } as unknown as MessagesBody;

    const out = toCountTokensBody(body);
    expect(Object.keys(out).sort()).toEqual(['messages', 'model', 'system', 'tools']);
    expect(out).not.toHaveProperty('max_tokens');
    expect(out).not.toHaveProperty('stream');
  });
});
