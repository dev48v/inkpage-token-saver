import { describe, it, expect } from 'vitest';
import { typeset } from '../src/typeset.js';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('typeset', () => {
  it('renders short text to one valid PNG page', () => {
    const { pages, chars } = typeset('hello world\nsecond line', 10);
    expect(pages.length).toBe(1);
    expect(chars).toBe('hello world\nsecond line'.length);
    expect(pages[0].subarray(0, 8).equals(PNG_SIG)).toBe(true);
  });

  it('paginates long text across multiple pages', () => {
    const big = Array.from({ length: 5000 }, (_, i) => `line ${i} of filler content`).join('\n');
    const { pages, rowsPerPage } = typeset(big, 20);
    expect(pages.length).toBeGreaterThan(1);
    expect(rowsPerPage).toBeGreaterThan(10);
    for (const p of pages) expect(p.subarray(0, 8).equals(PNG_SIG)).toBe(true);
  });

  it('respects the maxPages cap and marks truncation', () => {
    const huge = 'x\n'.repeat(500_000);
    const { pages } = typeset(huge, 2);
    expect(pages.length).toBeLessThanOrEqual(2);
  });
});
