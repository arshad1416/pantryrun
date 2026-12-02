/**
 * Fix-and-fuzz suite for Smart Brand Preference Learning, transitive basket
 * preference ordering, non-finite solver boundaries, and auto-sort routing.
 */

import { describe, it, expect } from '@jest/globals';
import {
  normalizeBrandName,
  extractItemHeadNoun,
  decayedScore,
  recordBrandAffinity,
  mergeBrandPreferences,
  getPreferredBrands,
  matchPreferredBrand,
  summarizeLearnedBrands,
  sanitizeBrandPreferenceMap,
  PREFERRED_BRAND_PRICE_TOLERANCE,
  type BrandPreferenceMap,
} from '../src/pricing/brand-preferences';
import { analyzeBasket, solvePlan } from '../src/pricing/basket';
import { selectBestAutoRoute } from '../src/pricing/trip-plan';
import type { PriceResult } from '../src/pricing/types';

function makeOffer(overrides: Partial<PriceResult>): PriceResult {
  return {
    price: 5.0,
    unitPrice: 1.25,
    unit: 'L',
    packageSize: 4,
    pricingBasis: 'package',
    saleInfo: null,
    source: {
      adapterId: 'flipp-deals',
      tier: 'flyer',
      storeId: 'fresh-market',
      storeName: 'Fresh Market',
    },
    timestamp: 1_700_000_000_000,
    confidence: 'recent',
    offerType: 'sale',
    ...overrides,
  };
}

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const p of permutations(rest)) out.push([arr[i], ...p]);
  }
  return out;
}

describe('brand-preferences prototype & hostile payload fuzz', () => {
  const protoKeys = ['__proto__', 'prototype', ...Object.getOwnPropertyNames(Object.prototype)];
  const now = 1_700_000_000_000;

  it.each(protoKeys)('rejects Object.prototype key %s as brand or item key', (key) => {
    expect(normalizeBrandName(key)).toBeNull();
    expect(extractItemHeadNoun(key)).toBeNull();

    const afterBrand = recordBrandAffinity({}, '2% Milk', key, 3, now);
    expect(Object.keys(afterBrand)).toEqual([]);

    const afterItem = recordBrandAffinity({}, key, 'Lactantia', 3, now);
    expect(Object.keys(afterItem)).toEqual([]);

    expect(getPreferredBrands({}, key, now)).toEqual([]);
    expect(getPreferredBrands(afterBrand, 'milk', now)).toEqual([]);
  });

  it('allows real brands composed of STOP_WORDS (e.g. "Best Value", "All")', () => {
    const p1 = recordBrandAffinity({}, '2% Milk', 'Best Value', 3, now);
    expect(getPreferredBrands(p1, 'milk', now)[0]?.brand).toBe('Best Value');

    const p2 = recordBrandAffinity({}, 'Laundry Detergent', 'All', 3, now);
    expect(getPreferredBrands(p2, 'detergent', now)[0]?.brand).toBe('All');
  });

  it('keeps decayedScore finite and non-negative across extreme exponents and invalid inputs', () => {
    const badValues = [NaN, Infinity, -Infinity, -1, 0, Number.MIN_VALUE, Number.MAX_VALUE];
    for (const score of badValues) {
      for (const ts of badValues) {
        const val = decayedScore({ score, lastSeenAt: ts }, now);
        expect(Number.isFinite(val)).toBe(true);
        expect(val).toBeGreaterThanOrEqual(0);
      }
    }

    for (let exp = -1074; exp <= 1024; exp += 16) {
      const val = decayedScore({ score: 2 ** exp, lastSeenAt: now - 10_000 }, now);
      expect(Number.isFinite(val)).toBe(true);
      expect(val).toBeGreaterThanOrEqual(0);
    }
  });

  it('sanitizes malformed/hostile remote Yjs maps and enforces item/brand caps', () => {
    const hostile: unknown[] = [
      null,
      undefined,
      'string',
      42,
      [],
      [{ brand: 'Lactantia', score: 5 }],
      {
        constructor: { toString: { brand: 'Evil', score: 99, count: 1, lastSeenAt: now } },
        milk: null,
        eggs: 'corrupted',
        bread: {
          valid: { brand: 'Dempsters', score: 4, count: 2, lastSeenAt: now },
          badScore: { brand: 'Bad', score: NaN, count: 1, lastSeenAt: now },
          infScore: { brand: 'InfBrand', score: Infinity, count: 1, lastSeenAt: now },
          nullEntry: null,
          constructor: { brand: 'Nope', score: 10, count: 1, lastSeenAt: now },
        },
      },
    ];

    for (const payload of hostile) {
      const clean = sanitizeBrandPreferenceMap(payload, now);
      expect(typeof clean).toBe('object');
      expect(Array.isArray(clean)).toBe(false);
      expect(() => mergeBrandPreferences({}, payload as BrandPreferenceMap, now)).not.toThrow();
      expect(() => summarizeLearnedBrands(payload as BrandPreferenceMap, 10, now)).not.toThrow();
      expect(() => getPreferredBrands(payload as BrandPreferenceMap, 'bread', now)).not.toThrow();
    }

    // Flood 350 items × 10 brands: sanitize + merge must cap to 200 items & 6 brands each
    const flood: BrandPreferenceMap = {};
    for (let i = 0; i < 350; i++) {
      const brands: Record<string, { brand: string; score: number; count: number; lastSeenAt: number }> = {};
      for (let b = 0; b < 10; b++) {
        brands[`brand${b}`] = {
          brand: `Brand${b}`,
          score: b + 1,
          count: 1,
          lastSeenAt: now + i,
        };
      }
      flood[`item${i}`] = brands;
    }
    const merged = mergeBrandPreferences({}, flood, now + 400);
    expect(Object.keys(merged).length).toBeLessThanOrEqual(200);
    for (const bMap of Object.values(merged)) {
      expect(Object.keys(bMap).length).toBeLessThanOrEqual(6);
    }

    // summarizeLearnedBrands rejects negative, zero, and NaN limits safely
    expect(summarizeLearnedBrands(merged, -5, now)).toEqual([]);
    expect(summarizeLearnedBrands(merged, 0, now)).toEqual([]);
    expect(summarizeLearnedBrands(merged, NaN, now)).toEqual([]);
  });

  it('handles non-string inputs in matchPreferredBrand without throwing', () => {
    const prefs = recordBrandAffinity({}, 'Milk', 'Lactantia', 3, now);
    expect(matchPreferredBrand(prefs, null as unknown as string, { brand: 'Lactantia' }, now)).toBeNull();
    expect(matchPreferredBrand(prefs, 'Milk', null as unknown as { brand?: string }, now)).toBeNull();
    expect(
      matchPreferredBrand(prefs, 'Milk', { brand: 123 as unknown as string, matchedName: null }, now),
    ).toBeNull();
  });
});

describe('basket transitivity, permutation invariance & auto-sort route fuzz', () => {
  const now = 1_700_000_000_000;

  it('is strictly permutation-invariant and never lets preference chains exceed 5% tolerance', () => {
    let prefs: BrandPreferenceMap = {};
    prefs = recordBrandAffinity(prefs, '2% Milk', 'BrandB', 5, now);
    prefs = recordBrandAffinity(prefs, '2% Milk', 'BrandA', 10, now);

    const offers = [
      makeOffer({ price: 4.0, brand: 'BrandC', matchedName: 'BrandC 2% Milk 4 L' }), // cheapest
      makeOffer({ price: 4.2, brand: 'BrandB', matchedName: 'BrandB 2% Milk 4 L' }), // +5% (within tolerance)
      makeOffer({ price: 4.4, brand: 'BrandA', matchedName: 'BrandA 2% Milk 4 L' }), // +10% (MUST NOT win via chain!)
    ];

    for (const perm of permutations(offers)) {
      const analysis = analyzeBasket(
        [{ id: 'i1', name: '2% Milk', quantity: 4, unit: 'L' }],
        { 'fresh-market': { i1: perm } },
        { now, brandPreferences: prefs },
      );
      const chosen = analysis.items[0].options[0];
      expect(chosen.offer.brand).toBe('BrandB');
      expect(chosen.purchase.costCents).toBe(420);
    }
  });

  it('maintains order independence and 5% ceiling across 200 deterministic fuzz trials', () => {
    let seed = 0x51f15e;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    let prefs: BrandPreferenceMap = {};
    prefs = recordBrandAffinity(prefs, '2% Milk', 'Alpha', 8, now);
    prefs = recordBrandAffinity(prefs, '2% Milk', 'Beta', 3, now);

    for (let t = 0; t < 200; t++) {
      const p1 = +(2 + rand() * 8).toFixed(2);
      const p2 = +(2 + rand() * 8).toFixed(2);
      const p3 = +(2 + rand() * 8).toFixed(2);
      const base = [
        makeOffer({ price: p1, brand: 'Alpha', matchedName: 'Alpha 2% Milk 4 L' }),
        makeOffer({ price: p2, brand: 'Beta', matchedName: 'Beta 2% Milk 4 L' }),
        makeOffer({ price: p3, brand: 'Gamma', matchedName: 'Gamma 2% Milk 4 L' }),
      ];
      const minCents = Math.min(Math.round(p1 * 100), Math.round(p2 * 100), Math.round(p3 * 100));

      let firstWinnerKey: string | null = null;
      for (const perm of permutations(base)) {
        const analysis = analyzeBasket(
          [{ id: 'i1', name: '2% Milk', quantity: 4, unit: 'L' }],
          { 'fresh-market': { i1: perm } },
          { now, brandPreferences: prefs },
        );
        const chosen = analysis.items[0].options[0];
        const key = `${chosen.offer.brand}:${chosen.purchase.costCents}`;
        if (firstWinnerKey === null) {
          firstWinnerKey = key;
        } else {
          expect(key).toBe(firstWinnerKey);
        }
        // Winning option must never exceed cheapest by more than 5% (plus 1-cent rounding)
        expect(chosen.purchase.costCents).toBeLessThanOrEqual(
          Math.floor(minCents * (1 + PREFERRED_BRAND_PRICE_TOLERANCE) + 1e-6),
        );
      }
    }
  });

  it('guards solvePlan against NaN, negative, zero, and Infinity maxStops', () => {
    const analysis = analyzeBasket(
      [{ id: 'i1', name: '2% Milk', quantity: 4, unit: 'L' }],
      {
        s1: { i1: makeOffer({ price: 4.5, source: { adapterId: 'a', tier: 'flyer', storeId: 's1', storeName: 'S1' } }) },
        s2: { i1: makeOffer({ price: 4.0, source: { adapterId: 'a', tier: 'flyer', storeId: 's2', storeName: 'S2' } }) },
      },
      { now },
    );

    expect(solvePlan(analysis, NaN).storeIds).toEqual([]);
    expect(solvePlan(analysis, -3).storeIds).toEqual([]);
    expect(solvePlan(analysis, 0).storeIds).toEqual([]);
    expect(solvePlan(analysis, -Infinity).storeIds).toEqual([]);
    expect(solvePlan(analysis, Infinity).storeIds).toEqual(['s2']);
    expect(solvePlan(analysis, 1.9).storeIds).toEqual(['s2']);
  });

  it('selectBestAutoRoute prefers higher item coverage over lower partial-basket cost', () => {
    const items = [
      { id: 'i1', name: 'Milk', quantity: 4, unit: 'L' },
      { id: 'i2', name: 'Eggs', quantity: 12, unit: 'each' },
      { id: 'i3', name: 'Bread', quantity: 1, unit: '' },
    ];
    const analysis = analyzeBasket(
      items,
      {
        s1: {
          i1: makeOffer({ price: 4.0, source: { adapterId: 'a', tier: 'flyer', storeId: 's1', storeName: 'S1' } }),
        },
        s2: {
          i2: makeOffer({ price: 5.0, unit: 'each', packageSize: 12, source: { adapterId: 'a', tier: 'flyer', storeId: 's2', storeName: 'S2' } }),
        },
      },
      { now },
    );

    const p1 = solvePlan(analysis, 1); // incomplete: 1/3 items, $4.00
    const p2 = solvePlan(analysis, 2); // incomplete: 2/3 items, $9.00
    expect(p1.fulfillment).toBe('incomplete');
    expect(p2.fulfillment).toBe('incomplete');

    const chosenStops = selectBestAutoRoute([
      { numStops: 1, plan: p1 },
      { numStops: 2, plan: p2 },
    ]);
    // Must choose 2 stops (covers 2 items) rather than 1 stop (covers only 1 item for less)
    expect(chosenStops).toBe(2);
    expect(selectBestAutoRoute([])).toBeNull();
  });
});
