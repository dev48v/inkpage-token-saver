import { describe, it, expect } from 'vitest';
import { shouldKeepSharp } from '../src/keepsharp.js';

describe('shouldKeepSharp', () => {
  it('keeps blocks dense with hashes/uuids as text', () => {
    const text = [
      'commit a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      'id 550e8400-e29b-41d4-a716-446655440000',
      'token ZmFrZS1iYXNlNjQtc3RyaW5nLXRoYXQtaXMtcXVpdGVsb25n',
    ].join('\n');
    expect(shouldKeepSharp(text).keep).toBe(true);
  });

  it('lets ordinary prose be imaged', () => {
    const text =
      'The quick brown fox jumps over the lazy dog. This is a normal paragraph ' +
      'of documentation describing how a function behaves under load.';
    expect(shouldKeepSharp(text).keep).toBe(false);
  });

  it('treats empty text as safe to image', () => {
    expect(shouldKeepSharp('').keep).toBe(false);
  });
});
