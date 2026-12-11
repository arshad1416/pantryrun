/**
 * Smart Swap per-item mode: parsing untrusted values (synced from other
 * devices or read from disk) and what each mode allows.
 *
 * Run: npx jest __tests__/smart-swap-mode.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import { normalizeSwapMode, allowsCheaper, allowsFallback, SWAP_MODES } from '../src/pricing/swap-mode';

describe('normalizeSwapMode', () => {
  it('accepts the three modes', () => {
    expect(SWAP_MODES).toEqual(['cheaper', 'fallback', 'both']);
    for (const m of SWAP_MODES) expect(normalizeSwapMode(m)).toBe(m);
  });

  it('reads anything else as unset', () => {
    for (const v of ['turbo', '', 'CHEAPER', null, undefined, 3, {}]) {
      expect(normalizeSwapMode(v)).toBeUndefined();
    }
  });
});

describe('what each mode allows', () => {
  it('cheaper and both allow cheaper-brand suggestions', () => {
    expect(allowsCheaper('cheaper')).toBe(true);
    expect(allowsCheaper('both')).toBe(true);
    expect(allowsCheaper('fallback')).toBe(false);
    expect(allowsCheaper(undefined)).toBe(false);
  });

  it('fallback and both allow out-of-stock substitutes', () => {
    expect(allowsFallback('fallback')).toBe(true);
    expect(allowsFallback('both')).toBe(true);
    expect(allowsFallback('cheaper')).toBe(false);
    expect(allowsFallback('junk')).toBe(false);
  });
});
