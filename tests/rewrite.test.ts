import { describe, it, expect } from 'vitest';
import { rewriteBody } from '../src/rewrite.js';
import { resolveConfig } from '../src/config.js';
import type { ContentBlock, MessagesBody } from '../src/types.js';

const config = resolveConfig({
  models: ['claude-fable-5'],
  minBlockChars: 50,
  minTotalChars: 0,
  keepRecentTurns: 0,
});

function hasImage(content: string | ContentBlock[]): boolean {
  return Array.isArray(content) && content.some((b) => b.type === 'image');
}

describe('rewriteBody', () => {
  it('images a large tool_result and relocates the system prompt', () => {
    const body: MessagesBody = {
      model: 'claude-fable-5',
      system: 'You are a helpful assistant. '.repeat(120),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 't1', content: 'file line\n'.repeat(400) },
          ],
        },
        { role: 'assistant', content: 'ok' },
        { role: 'user', content: 'continue' },
      ],
    };

    const { body: out, stats } = rewriteBody(body, config);

    expect(stats.applied).toBe(true);
    expect(stats.regions.system).toBe(true);
    expect(stats.regions.history).toBeGreaterThanOrEqual(1);
    expect(stats.pageCount).toBeGreaterThanOrEqual(1);

    // System field is now a short pointer, not the full prompt.
    expect(typeof out.system).toBe('string');
    expect((out.system as string).length).toBeLessThan(200);

    // First user message carries relocated system image + the imaged tool_result.
    const firstUser = out.messages.find((m) => m.role === 'user')!;
    expect(hasImage(firstUser.content)).toBe(true);
  });

  it('does not mutate the input body', () => {
    const body: MessagesBody = {
      model: 'claude-fable-5',
      system: 'S'.repeat(2000),
      messages: [{ role: 'user', content: 'hi' }],
    };
    const before = JSON.stringify(body);
    rewriteBody(body, config);
    expect(JSON.stringify(body)).toBe(before);
  });

  it('leaves small requests untouched', () => {
    const body: MessagesBody = {
      model: 'claude-fable-5',
      system: 'short',
      messages: [{ role: 'user', content: 'hello' }],
    };
    const { stats } = rewriteBody(body, config);
    expect(stats.applied).toBe(false);
  });

  it('keeps recent turns as text', () => {
    const cfg = resolveConfig({ models: ['claude-fable-5'], minBlockChars: 50, keepRecentTurns: 1 });
    const body: MessagesBody = {
      model: 'claude-fable-5',
      messages: [
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'z\n'.repeat(400) }] },
      ],
    };
    // Only message is the most recent turn -> protected from imaging.
    const { stats } = rewriteBody(body, cfg);
    expect(stats.regions.history).toBe(0);
  });
});
