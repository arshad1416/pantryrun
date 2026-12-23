/**
 * A second stop has to be worth the drive: more of the list, or a saving
 * people would notice.
 *
 * Run: npx jest __tests__/worthwhile-stops.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import { worthExtraStops, type BasketPlan } from '../src/pricing/basket';
import { biggerPackNote, usefulBreakdown } from '../src/pricing/quantity';

const plan = (stores: number, totalCents: number, costedCount = 8) =>
  ({ storeIds: Array.from({ length: stores }, (_, i) => `s${i}`), totalCents, costedCount }) as BasketPlan;

describe('worthExtraStops', () => {
  it('skips a second store that saves 44 cents', () => {
    expect(worthExtraStops(plan(2, 8277), plan(1, 8321))).toBe(false);
  });
  it('takes one that saves at least $3 a stop', () => {
    expect(worthExtraStops(plan(2, 8021), plan(1, 8321))).toBe(true);
    expect(worthExtraStops(plan(3, 7921), plan(1, 8321))).toBe(false);
  });
  it('takes one that has prices for more of the list, whatever it costs', () => {
    expect(worthExtraStops(plan(2, 9000, 9), plan(1, 8321, 8))).toBe(true);
    expect(worthExtraStops(plan(2, 100, 7), plan(1, 8321, 8))).toBe(false);
  });
});

describe('what a price covers', () => {
  const bought = (purchasedLabel: string, packages: number | null = 1) => ({
    costCents: 632, packages, purchasedLabel, breakdown: '1 × $6.32',
  });
  it('says so when the pack is bigger than the amount asked for', () => {
    expect(biggerPackNote(2, 'L', bought('4 L'))).toBe('for 4 L');
    expect(biggerPackNote(1, 'dozen', bought('30'))).toBe('for 30');
  });
  it('says nothing when it matches, is weighed, or has no size', () => {
    expect(biggerPackNote(4, 'L', bought('4 L'))).toBeNull();
    expect(biggerPackNote(450, 'g', bought('454 g'))).toBeNull();
    expect(biggerPackNote(2, 'lb', bought('4 lb', null))).toBeNull();
    expect(biggerPackNote(1, 'bag', bought('1 pkg'))).toBeNull();
  });
  it('shows the arithmetic only when it adds something', () => {
    expect(usefulBreakdown('1 × $4.67')).toBeNull();
    expect(usefulBreakdown('2 × $4.67')).toBe('2 × $4.67');
    expect(usefulBreakdown('1 × 3 for $5.00 + 1 × $2.00')).not.toBeNull();
  });
});
