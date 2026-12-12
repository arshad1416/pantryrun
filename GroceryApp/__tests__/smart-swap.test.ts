/**
 * Smart Swap — cheaper-brand matching (findCheaperBrand) and out-of-stock
 * substitutes (suggestFallbacks, withSwappedFrom). Pure functions.
 *
 * Run: npx jest __tests__/smart-swap.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import type { PriceResult } from '../src/pricing/types';
import type { GroceryItem } from '../src/types';
import { findCheaperBrand, suggestFallbacks, withSwappedFrom, MIN_SWAP_SAVING_CENTS } from '../src/pricing/smart-swap';
import { assessOffer } from '../src/pricing/eligibility';
import { parseItemIntent } from '../src/pricing/intent';
import { setItemBrand } from '../src/pricing/item-brand';
import type { CatalogItem } from '../src/data/groceryCatalog';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const PLAN = { now: NOW };

function offer(
  brand: string | undefined,
  matchedName: string,
  value: number,
  overrides: Partial<PriceResult> = {},
  storeId = 's1',
): PriceResult {
  return {
    price: value,
    unitPrice: value,
    unit: 'ea',
    packageSize: 1,
    saleInfo: null,
    source: { adapterId: 'test', tier: 'official', storeId, storeName: `Store ${storeId}` },
    timestamp: NOW,
    confidence: 'real_time',
    matchedName,
    ...(brand ? { brand } : {}),
    ...overrides,
  };
}

type SwapItem = Pick<GroceryItem, 'id' | 'name' | 'quantity' | 'unit' | 'notes' | 'swapMode'>;

function milk(extra: Partial<SwapItem> = {}): SwapItem {
  return { id: 'milk', name: 'Milk', quantity: 1, unit: '', notes: 'Brand: Lactantia', swapMode: 'cheaper', ...extra };
}

const LACTANTIA = offer('Lactantia', 'Lactantia Skim Milk', 6.49);
const NO_NAME = offer('No Name', 'No Name Skim Milk', 4.99);

describe('findCheaperBrand', () => {
  it('suggests a cheaper brand of the same size and attributes', () => {
    const found = findCheaperBrand(milk(), {
      perStorePrices: { s1: { milk: [LACTANTIA, NO_NAME] } },
      plan: PLAN,
    });
    expect(found).not.toBeNull();
    expect(found!.brand).toBe('No Name');
    expect(found!.storeId).toBe('s1');
    expect(found!.storeName).toBe('Store s1');
    expect(found!.saving).toBeCloseTo(1.5, 2);
    expect(found!.cost).toBeCloseTo(4.99, 2);
  });

  it('uses the top learned brand when there is no Brand line', () => {
    const prefs = { milk: { lactantia: { brand: 'Lactantia', score: 5, count: 3, lastSeenAt: NOW } } };
    const found = findCheaperBrand(milk({ notes: undefined }), {
      perStorePrices: { s1: { milk: [LACTANTIA, NO_NAME] } },
      brandPreferences: prefs,
      plan: PLAN,
    });
    expect(found?.brand).toBe('No Name');
  });

  it('returns null when the item has no current brand', () => {
    expect(findCheaperBrand(milk({ notes: undefined }), {
      perStorePrices: { s1: { milk: [LACTANTIA, NO_NAME] } },
      plan: PLAN,
    })).toBeNull();
  });

  it('returns null unless the mode allows cheaper swaps', () => {
    const ctx = { perStorePrices: { s1: { milk: [LACTANTIA, NO_NAME] } }, plan: PLAN };
    expect(findCheaperBrand(milk({ swapMode: 'fallback' }), ctx)).toBeNull();
    expect(findCheaperBrand(milk({ swapMode: undefined }), ctx)).toBeNull();
    expect(findCheaperBrand(milk({ swapMode: 'both' }), ctx)?.brand).toBe('No Name');
  });

  it('reads the candidate brand from the product name when the offer has no brand field', () => {
    const titled = offer(undefined, 'No Name Skim Milk', 4.99);
    expect(findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [LACTANTIA, titled] } }, plan: PLAN })?.brand)
      .toBe('No Name');
  });

  it('ignores a brand-less offer whose name carries no known brand', () => {
    const unknown = offer(undefined, 'Skim Milk', 3.99);
    expect(findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [LACTANTIA, unknown] } }, plan: PLAN })).toBeNull();
  });

  it('rejects a different package size', () => {
    const big = offer('No Name', 'No Name Skim Milk', 4.99, { packageSize: 2 });
    expect(findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [LACTANTIA, big] } }, plan: PLAN })).toBeNull();
  });

  it('rejects a candidate that changes a hard attribute (skim vs whole)', () => {
    const whole = offer('No Name', 'No Name Whole Milk', 4.99);
    expect(findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [LACTANTIA, whole] } }, plan: PLAN })).toBeNull();
  });

  it('rejects expired and demo candidates', () => {
    const expired = offer('No Name', 'No Name Skim Milk', 4.99, { validTo: NOW - DAY });
    const demo = offer('No Name', 'No Name Skim Milk', 4.99, { isDemo: true });
    for (const cand of [expired, demo]) {
      expect(findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [LACTANTIA, cand] } }, plan: PLAN })).toBeNull();
    }
  });

  it('needs a saving of at least 25 cents', () => {
    expect(MIN_SWAP_SAVING_CENTS).toBe(25);
    const tooSmall = offer('No Name', 'No Name Skim Milk', 6.25); // saves 24¢
    const justEnough = offer('No Name', 'No Name Skim Milk', 6.24); // saves 25¢
    expect(findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [LACTANTIA, tooSmall] } }, plan: PLAN })).toBeNull();
    expect(findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [LACTANTIA, justEnough] } }, plan: PLAN })?.saving)
      .toBeCloseTo(0.25, 2);
  });

  it('compares within a store and returns the store with the biggest saving', () => {
    const found = findCheaperBrand(milk(), {
      perStorePrices: {
        s1: { milk: [LACTANTIA, NO_NAME] },
        s2: {
          milk: [
            offer('Lactantia', 'Lactantia Skim Milk', 6.99, {}, 's2'),
            offer('Great Value', 'Great Value Skim Milk', 4.49, {}, 's2'),
          ],
        },
        // A store with only the cheap brand has no current offer to compare against.
        s3: { milk: [offer('Selection', 'Selection Skim Milk', 2.0, {}, 's3')] },
      },
      plan: PLAN,
    });
    expect(found?.storeId).toBe('s2');
    expect(found?.brand).toBe('Great Value');
    expect(found?.saving).toBeCloseTo(2.5, 2);
  });

  it('treats a brand alias (PC / President\'s Choice) as the same brand', () => {
    const pc = offer('PC', 'PC Skim Milk', 6.49);
    const full = offer("President's Choice", "President's Choice Skim Milk", 4.99);
    expect(findCheaperBrand(milk({ notes: 'Brand: PC' }), { perStorePrices: { s1: { milk: [pc, full] } }, plan: PLAN })).toBeNull();
  });

  it('treats a sub-line of the current brand as the same brand', () => {
    const sub = offer('Lactantia PurFiltre', 'PurFiltre Skim Milk', 4.99);
    expect(findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [LACTANTIA, sub] } }, plan: PLAN })).toBeNull();
  });

  it('compares against the cheapest sized current offer when another current offer has no size', () => {
    const unsized = offer('Lactantia', 'Lactantia Skim Milk', 5.49, { packageSize: undefined });
    const found = findCheaperBrand(milk(), { perStorePrices: { s1: { milk: [unsized, LACTANTIA, NO_NAME] } }, plan: PLAN });
    expect(found?.brand).toBe('No Name');
    expect(found?.saving).toBeCloseTo(1.5, 2);
  });
});

describe('findCheaperBrand at the planned store', () => {
  const A_LACT = offer('Lactantia', 'Lactantia Skim Milk', 5, {}, 'A');
  const A_NAT = offer('Natrel', 'Natrel Skim Milk', 4, {}, 'A');
  const B_LACT = offer('Lactantia', 'Lactantia Skim Milk', 3, {}, 'B');
  const B_NAT = offer('Natrel', 'Natrel Skim Milk', 4.5, {}, 'B');
  const perStorePrices = { A: { milk: [A_LACT, A_NAT] }, B: { milk: [B_LACT, B_NAT] } };

  it('suggests Natrel at the planned store A', () => {
    const found = findCheaperBrand(milk(), { perStorePrices, plan: PLAN, storeId: 'A' });
    expect(found?.brand).toBe('Natrel');
    expect(found?.storeId).toBe('A');
  });

  it('does not flip back after the swap (no oscillation)', () => {
    const found = findCheaperBrand(milk({ notes: 'Brand: Natrel' }), { perStorePrices, plan: PLAN, storeId: 'A' });
    expect(found).toBeNull();
  });

  it('ignores a cheaper brand at a store the family is not using', () => {
    expect(findCheaperBrand(milk(), { perStorePrices, plan: PLAN, storeId: 'B' })).toBeNull();
  });

  describe('current brand only learned', () => {
    const prefs = { milk: { lactantia: { brand: 'Lactantia', score: 5, count: 3, lastSeenAt: NOW } } };
    const base = { perStorePrices: { s1: { milk: [LACTANTIA, NO_NAME] } }, brandPreferences: prefs, plan: PLAN };

    it('is null when the planned offer is not the learned brand', () => {
      expect(findCheaperBrand(milk({ notes: undefined }), { ...base, plannedOffer: NO_NAME })).toBeNull();
    });

    it('suggests when the planned offer carries the learned brand', () => {
      const found = findCheaperBrand(milk({ notes: undefined }), { ...base, plannedOffer: LACTANTIA });
      expect(found?.brand).toBe('No Name');
    });

    it('a Brand line does not need plannedOffer to carry it', () => {
      const found = findCheaperBrand(milk(), { ...base, plannedOffer: NO_NAME });
      expect(found?.brand).toBe('No Name');
    });
  });
});

describe('suggestFallbacks', () => {
  const yogurt = { name: 'Greek yogurt', category: 'dairy', swapMode: 'fallback' as const, swapBackup: undefined };

  it('offers the family backup first and only', () => {
    expect(suggestFallbacks({ ...yogurt, swapBackup: '  Plain yogurt ' }))
      .toEqual([{ name: 'Plain yogurt', source: 'family' }]);
  });

  it('without a backup, suggests catalog items from the same aisle sharing a word', () => {
    expect(suggestFallbacks(yogurt)).toContainEqual({ name: 'Yogurt', source: 'app' });

    const cheese = suggestFallbacks({ name: 'Mozzarella cheese', category: 'dairy', swapMode: 'both' });
    const names = cheese.map((s) => s.name);
    expect(names).toContain('Cheese');
    expect(names).toContain('Cream Cheese');
    expect(cheese.every((s) => s.source === 'app')).toBe(true);
  });

  it('stays in the item’s category and skips the item itself', () => {
    const catalog: CatalogItem[] = [
      { name: 'Yogurt', aliases: [], category: 'produce', unit: 'g', quantity: 1, emoji: '', brands: [] },
      { name: 'Greek yogurt', aliases: [], category: 'dairy', unit: 'g', quantity: 1, emoji: '', brands: [] },
    ];
    expect(suggestFallbacks(yogurt, catalog)).toEqual([]);
  });

  it('returns at most 3', () => {
    const catalog: CatalogItem[] = ['A bread', 'B bread', 'C bread', 'D bread', 'E bread'].map((name) => ({
      name, aliases: [], category: 'bakery' as const, unit: 'loaf', quantity: 1, emoji: '', brands: [],
    }));
    expect(suggestFallbacks({ name: 'Rye bread', category: 'bakery', swapMode: 'fallback' }, catalog)).toHaveLength(3);
  });

  it('keeps organic: "Organic bananas" is never offered plain "Bananas"', () => {
    // The item itself is always skipped, so the catalog holds a different organic banana.
    const catalog: CatalogItem[] = ['Bananas', 'Organic Bananas', 'Organic Cavendish Bananas'].map((name) => ({
      name, aliases: [], category: 'produce' as const, unit: 'kg', quantity: 1, emoji: '', brands: [],
    }));
    expect(suggestFallbacks({ name: 'Organic bananas', category: 'produce', swapMode: 'fallback' }, catalog))
      .toEqual([{ name: 'Organic Cavendish Bananas', source: 'app' }]);
  });

  it('a non-organic item may still be offered the organic version', () => {
    const catalog: CatalogItem[] = ['Bananas', 'Organic Bananas'].map((name) => ({
      name, aliases: [], category: 'produce' as const, unit: 'kg', quantity: 1, emoji: '', brands: [],
    }));
    expect(suggestFallbacks({ name: 'Plantain bananas', category: 'produce', swapMode: 'fallback' }, catalog)
      .map((s) => s.name)).toEqual(['Bananas', 'Organic Bananas']);
    expect(suggestFallbacks({ name: 'Bananas', category: 'produce', swapMode: 'fallback' }, catalog)
      .map((s) => s.name)).toEqual(['Organic Bananas']);
  });

  it('returns nothing when nothing matches or the mode is not a fallback mode', () => {
    expect(suggestFallbacks({ name: 'Dragonfruit', category: 'produce', swapMode: 'fallback' }, [])).toEqual([]);
    expect(suggestFallbacks({ ...yogurt, swapMode: 'cheaper', swapBackup: 'Plain yogurt' })).toEqual([]);
    expect(suggestFallbacks({ ...yogurt, swapMode: undefined })).toEqual([]);
  });
});

describe('withSwappedFrom', () => {
  it('adds the original name as a note line', () => {
    expect(withSwappedFrom(undefined, 'Greek yogurt')).toBe('Swapped from: Greek yogurt');
    expect(withSwappedFrom('', 'Greek yogurt')).toBe('Swapped from: Greek yogurt');
    expect(withSwappedFrom('Brand: Oikos\nfor smoothies', 'Greek yogurt'))
      .toBe('Brand: Oikos\nfor smoothies\nSwapped from: Greek yogurt');
  });

  it('keeps the first original when swapped again', () => {
    const once = withSwappedFrom(undefined, 'Greek yogurt');
    expect(withSwappedFrom(once, 'Yogurt')).toBe('Swapped from: Greek yogurt');
  });
});

describe('suggestFallbacks with the real catalog', () => {
  const names = (item: { name: string; category: string }) =>
    suggestFallbacks({ ...item, swapMode: 'fallback' } as never).map((s) => s.name);

  it('requires the same head noun', () => {
    const tomatoes = names({ name: 'Canned Tomatoes', category: 'pantry' });
    expect(tomatoes).not.toContain('Canned Beans');
    expect(tomatoes).not.toContain('Canned Tuna');
    expect(names({ name: 'Pasta', category: 'pantry' })).not.toContain('Pasta Sauce');
    expect(names({ name: 'Cream', category: 'dairy' })).not.toContain('Cream Cheese');
    expect(names({ name: 'Toilet Paper', category: 'household' })).not.toContain('Paper Towels');
  });

  it('never drops a hard dietary attribute', () => {
    expect(names({ name: 'Lactose free milk', category: 'dairy' })).not.toContain('Milk');
  });
});

describe('priced substitutes', () => {
  const plan = { now: NOW };
  const oatly = offer('Oatly', 'Oatly Oat Milk', 4.99);

  it('an oat milk offer is eligible after swapping from branded lactose free milk', () => {
    const notes = withSwappedFrom(setItemBrand('Brand: Lactantia', null) || undefined, 'Lactose free milk');
    expect(assessOffer(oatly, { name: 'Oat milk', notes }, plan).eligible).toBe(true);
  });

  it('ignores a Swapped from line when reading requirements', () => {
    const notes = 'Swapped from: 2% Milk';
    const intent = parseItemIntent({ name: 'Oat milk', notes });
    expect(intent.hardAttributes).toEqual([]);
    expect(assessOffer(oatly, { name: 'Oat milk', notes }, plan).eligible).toBe(true);
  });
});
