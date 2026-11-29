/**
 * Smart Brand Preference Learning — unit & basket integration tests.
 */

import { describe, it, expect } from '@jest/globals';
import {
  normalizeBrandName,
  extractItemHeadNoun,
  recordBrandAffinity,
  mergeBrandPreferences,
  getPreferredBrands,
  matchPreferredBrand,
  summarizeLearnedBrands,
  BRAND_HALF_LIFE_MS,
  type BrandPreferenceMap,
} from '../src/pricing/brand-preferences';
import { analyzeBasket } from '../src/pricing/basket';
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

describe('brand-preferences pure helpers', () => {
  it('normalizes brands and rejects generic or blank names', () => {
    expect(normalizeBrandName('  Lactantia, Parmalat  ')).toEqual({
      key: 'lactantia',
      display: 'Lactantia',
    });
    expect(normalizeBrandName('generic')).toBeNull();
    expect(normalizeBrandName('organic')).toBeNull();
    expect(normalizeBrandName('')).toBeNull();
    expect(normalizeBrandName('12345')).toBeNull();
  });

  it('extracts canonical head nouns from item names', () => {
    expect(extractItemHeadNoun('2% Lactose-Free Milk')).toBe('milk');
    expect(extractItemHeadNoun('Organic Brown Eggs')).toBe('egg');
    expect(extractItemHeadNoun('Sourdough Bread')).toBe('bread');
  });

  it('records signals, decays over time, and ranks strongest brand first', () => {
    const t0 = 1_700_000_000_000;
    let prefs: BrandPreferenceMap = {};
    prefs = recordBrandAffinity(prefs, '2% Milk', 'Neilson', 2, t0);
    prefs = recordBrandAffinity(prefs, 'Milk', 'Lactantia', 3, t0 + 1000);
    prefs = recordBrandAffinity(prefs, 'Whole Milk', 'Lactantia', 2, t0 + 2000);

    const ranked = getPreferredBrands(prefs, 'milk', t0 + 3000);
    expect(ranked.map((r) => r.brand)).toEqual(['Lactantia', 'Neilson']);
    expect(ranked[0].count).toBe(2);

    // After 1 half-life (90 days), score halves
    const afterHalfLife = getPreferredBrands(prefs, 'milk', t0 + 2000 + BRAND_HALF_LIFE_MS);
    expect(afterHalfLife[0].score).toBeCloseTo(2.5, 1);
  });

  it('does not learn the item name itself as a brand', () => {
    const prefs = recordBrandAffinity({}, 'Milk', 'Milk', 3, 1_700_000_000_000);
    expect(Object.keys(prefs)).toEqual([]);
  });

  it('merges local and remote family brand preferences idempotently', () => {
    const now = 1_700_000_000_000;
    const local = recordBrandAffinity({}, 'Milk', 'Lactantia', 3, now);
    const remote = recordBrandAffinity({}, 'Eggs', 'Burnbrae', 2, now);
    const merged = mergeBrandPreferences(local, remote, now);

    expect(getPreferredBrands(merged, 'milk', now)[0]?.brand).toBe('Lactantia');
    expect(getPreferredBrands(merged, 'eggs', now)[0]?.brand).toBe('Burnbrae');
    expect(summarizeLearnedBrands(merged, 10, now).length).toBe(2);
  });

  it('matches preferred brand from either offer.brand or matchedName', () => {
    const now = 1_700_000_000_000;
    const prefs = recordBrandAffinity({}, 'Milk', 'Lactantia', 3, now);

    expect(
      matchPreferredBrand(prefs, '2% Milk', { brand: 'Lactantia', matchedName: '2% Milk 4 L' }, now)?.brand,
    ).toBe('Lactantia');
    expect(
      matchPreferredBrand(prefs, '2% Milk', { matchedName: 'Lactantia 2% Milk 4 L' }, now)?.brand,
    ).toBe('Lactantia');
    expect(
      matchPreferredBrand(prefs, '2% Milk', { brand: 'Neilson', matchedName: 'Neilson 2% Milk 4 L' }, now),
    ).toBeNull();
  });
});

describe('basket integration with Smart Brand Preference Learning', () => {
  const now = 1_700_000_000_000;
  const prefs = recordBrandAffinity({}, 'Milk', 'Lactantia', 3, now);

  it('picks a learned preferred brand when price is equal or within 5% tolerance', () => {
    const analysis = analyzeBasket(
      [{ id: 'i1', name: '2% Milk', quantity: 4, unit: 'L' }],
      {
        'fresh-market': {
          i1: [
            makeOffer({ price: 5.0, brand: 'Neilson', matchedName: 'Neilson 2% Milk 4 L' }),
            makeOffer({ price: 5.2, brand: 'Lactantia', matchedName: 'Lactantia 2% Milk 4 L' }),
          ],
        },
      },
      { now, brandPreferences: prefs },
    );

    const chosen = analysis.items[0].options[0];
    expect(chosen.offer.brand).toBe('Lactantia');
    expect(chosen.preferredBrand).toBe('Lactantia');
  });

  it('still picks the cheaper non-preferred brand when savings exceed the 5% tolerance', () => {
    const analysis = analyzeBasket(
      [{ id: 'i1', name: '2% Milk', quantity: 4, unit: 'L' }],
      {
        'fresh-market': {
          i1: [
            makeOffer({ price: 4.0, brand: 'Neilson', matchedName: 'Neilson 2% Milk 4 L' }),
            makeOffer({ price: 5.5, brand: 'Lactantia', matchedName: 'Lactantia 2% Milk 4 L' }),
          ],
        },
      },
      { now, brandPreferences: prefs },
    );

    const chosen = analysis.items[0].options[0];
    expect(chosen.offer.brand).toBe('Neilson');
  });

  it('ignores learned brand preferences when item note says "any brand"', () => {
    const analysis = analyzeBasket(
      [{ id: 'i1', name: '2% Milk', quantity: 4, unit: 'L', notes: 'any brand' }],
      {
        'fresh-market': {
          i1: [
            makeOffer({ price: 5.0, brand: 'Neilson', matchedName: 'Neilson 2% Milk 4 L' }),
            makeOffer({ price: 5.15, brand: 'Lactantia', matchedName: 'Lactantia 2% Milk 4 L' }),
          ],
        },
      },
      { now, brandPreferences: prefs },
    );

    const chosen = analysis.items[0].options[0];
    expect(chosen.offer.brand).toBe('Neilson');
    expect(chosen.preferredBrand).toBeUndefined();
  });
});
