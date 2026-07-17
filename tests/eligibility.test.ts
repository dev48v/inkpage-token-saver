import { describe, it, expect } from 'vitest';
import { checkEligibility, modelAllowed } from '../src/eligibility.js';
import { resolveConfig } from '../src/config.js';

const config = resolveConfig({ models: ['claude-fable-5'] });

describe('checkEligibility', () => {
  it('accepts a POST to /v1/messages on an allowed model', () => {
    const r = checkEligibility(
      { method: 'POST', path: '/v1/messages', model: 'claude-fable-5', bodyBytes: 100 },
      config,
    );
    expect(r).toEqual({ ok: true, reason: 'ok' });
  });

  it('rejects non-POST', () => {
    expect(checkEligibility({ method: 'GET', path: '/v1/messages', model: 'claude-fable-5' }, config).reason).toBe('method');
  });

  it('rejects unknown paths', () => {
    expect(checkEligibility({ method: 'POST', path: '/v1/complete', model: 'claude-fable-5' }, config).reason).toBe('path');
  });

  it('rejects models outside the allow-list', () => {
    expect(checkEligibility({ method: 'POST', path: '/v1/messages', model: 'claude-opus-4-8' }, config).reason).toBe('model');
  });

  it('matches variant tags and suffixes', () => {
    expect(modelAllowed('claude-fable-5[1m]', config)).toBe(true);
    expect(modelAllowed('claude-fable-5-20260101', config)).toBe(true);
    expect(modelAllowed('claude-sonnet-5', config)).toBe(false);
  });
});
