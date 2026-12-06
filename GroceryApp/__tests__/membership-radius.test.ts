/**
 * Smart Route: membership stores need a confirmed membership, and prices
 * from beyond the driving radius are left out.
 */

import { assessOffer } from '../src/pricing/eligibility';
import { membershipRequiredFor, membershipStoresFor } from '../src/pricing/membership-stores';
import { fsaDistanceKm } from '../src/pricing/driving-radius';
import { snapshotDistanceKm } from '../src/pricing/live-prices';
import type { PriceResult } from '../src/pricing/types';

const NOW = Date.UTC(2026, 11, 6, 15);

function offer(storeId: string, storeName: string): PriceResult {
  return {
    itemName: 'Milk',
    price: 6.29,
    currency: 'CAD',
    unit: 'L',
    packageSize: 4,
    confidence: 'high',
    timestamp: NOW - 60_000,
    source: { adapterId: 'test', tier: 'official', storeId, storeName },
  } as unknown as PriceResult;
}

describe('membership stores', () => {
  it('recognises warehouse clubs by id or name', () => {
    expect(membershipRequiredFor('costco')).toBe('costco');
    expect(membershipRequiredFor('costco-wholesale', 'Costco Wholesale')).toBe('costco');
    expect(membershipRequiredFor('x', "Sam's Club")).toBe('sams-club');
    expect(membershipRequiredFor('no-frills', 'No Frills')).toBeUndefined();
  });

  it('excludes Costco offers until the membership is confirmed', () => {
    const item = { name: 'Milk' };
    expect(assessOffer(offer('costco', 'Costco'), item, { now: NOW }).reasons).toContain('membership_unconfirmed');
    expect(assessOffer(offer('costco', 'Costco'), item, { now: NOW, memberships: ['costco'] }).reasons).not.toContain('membership_unconfirmed');
    expect(assessOffer(offer('no-frills', 'No Frills'), item, { now: NOW }).reasons).not.toContain('membership_unconfirmed');
  });

  it('always asks about Costco, and about other clubs only when present', () => {
    expect(membershipStoresFor([]).map((m) => m.id)).toEqual(['costco']);
    expect(membershipStoresFor([{ storeId: 'sams-club', storeName: "Sam's Club" }]).map((m) => m.id)).toEqual(['costco', 'sams-club']);
  });
});

describe('driving radius', () => {
  it('measures distance between postal areas', () => {
    expect(fsaDistanceKm('M5V', 'M5V')).toBeCloseTo(0, 5);
    const toHamilton = fsaDistanceKm('M5V', 'L8P')!;
    expect(toHamilton).toBeGreaterThan(50);
    expect(toHamilton).toBeLessThan(70);
    expect(fsaDistanceKm('M5V', 'ZZZ')).toBeNull();
  });

  it('reads the snapshot source area, unknown when the relay did not say', () => {
    expect(snapshotDistanceKm({ fsa: 'M5V', sourceFsa: 'M5V' })).toBeCloseTo(0, 5);
    expect(snapshotDistanceKm({ fsa: 'M5V' })).toBeNull();
  });
});
