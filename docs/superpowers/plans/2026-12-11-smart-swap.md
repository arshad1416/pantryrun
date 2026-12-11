# Smart Swap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task also carries `files:` / `do:` / `done-when:` lines so Cheap Agent `delegate` can run it as a plan step.

**Goal:** Per-item Smart Swap for PantryRun Plus: a one-tap cheaper-brand chip and an out-of-stock substitute flow.

**Architecture:** Two optional typed fields on `GroceryItem` (`swapMode`, `swapBackup`) sync through the existing Yjs item map and persist through a WatermelonDB v7 migration (backup name encrypted). Matching is pure functions in `src/pricing/smart-swap.ts` built on the existing basket/eligibility/brand helpers. The UI adds a chip on `ItemRow`, a Smart Swap section on `ItemEditScreen`, and a new `ItemActionSheet` that replaces the item long-press `Alert` (Android's `Alert` drops all but the last three buttons, which already hides "Edit" there) and hosts the out-of-stock choices.

**Tech Stack:** React Native / Expo 56, TypeScript, Zustand, Yjs, WatermelonDB, Jest 29 + ts-jest (tests live in `GroceryApp/__tests__/*.test.ts` only; screens are checked with source-text assertions, the repo's existing convention).

**Spec:** `docs/superpowers/specs/2026-12-11-smart-swap-design.md`

**Conventions for every task**
- Paths below are relative to the repository root; run commands from `GroceryApp/`.
- Type check: `npx tsc --noEmit -p tsconfig.json`. Baseline has exactly one existing error: `App.tsx(99,37): error TS2307: Cannot find module '@expo-google-fonts/nunito'`. "Type check clean" means no other errors.
- Run only the test files named in the task, never the whole suite.

---

## T1 Swap mode type and helpers

files: GroceryApp/src/types/index.ts, GroceryApp/src/pricing/swap-mode.ts, GroceryApp/__tests__/smart-swap-mode.test.ts
do: Add the SwapMode type and the optional swapMode/swapBackup fields to GroceryItem, and a dependency-free swap-mode.ts with normalizeSwapMode, allowsCheaper and allowsFallback.
done-when: `cd GroceryApp && npx jest __tests__/smart-swap-mode.test.ts`

`swap-mode.ts` has no imports so the storage layer (T4) can use it without pulling in pricing modules.

- [ ] **Step 1: Write the failing test** — create `GroceryApp/__tests__/smart-swap-mode.test.ts`:

```ts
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
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest __tests__/smart-swap-mode.test.ts`
Expected: FAIL, `Cannot find module '../src/pricing/swap-mode'`.

- [ ] **Step 3: Add the type and fields** — in `GroceryApp/src/types/index.ts`, directly above `export interface GroceryItem {` add:

```ts
/** How Smart Swap may swap one list item (PantryRun Plus). */
export type SwapMode = 'cheaper' | 'fallback' | 'both';
```

and inside `GroceryItem`, directly after the `notes?: string;` line, add:

```ts
  /** How Smart Swap may swap this item. Absent = off. */
  swapMode?: SwapMode;
  /** Family-named backup used when the item is out of stock (encrypted at rest). */
  swapBackup?: string;
```

- [ ] **Step 4: Create `GroceryApp/src/pricing/swap-mode.ts`**

```ts
/**
 * Smart Swap modes — parsing and capability checks.
 *
 * No imports on purpose: the storage layer reads swap_mode from disk with
 * normalizeSwapMode, and must not pull in the pricing modules.
 */

import type { SwapMode } from '../types';

export const SWAP_MODES: readonly SwapMode[] = ['cheaper', 'fallback', 'both'];

/** The mode, or undefined for anything that is not exactly a known mode. */
export function normalizeSwapMode(value: unknown): SwapMode | undefined {
  return typeof value === 'string' && (SWAP_MODES as readonly string[]).includes(value)
    ? (value as SwapMode)
    : undefined;
}

/** True when the item may get cheaper-brand suggestions. */
export function allowsCheaper(mode: unknown): boolean {
  const m = normalizeSwapMode(mode);
  return m === 'cheaper' || m === 'both';
}

/** True when the item may get out-of-stock substitutes. */
export function allowsFallback(mode: unknown): boolean {
  const m = normalizeSwapMode(mode);
  return m === 'fallback' || m === 'both';
}
```

`import type` from `../types` is erased at compile time, so the module stays free of runtime imports.

- [ ] **Step 5: Run the test to see it pass**

Run: `npx jest __tests__/smart-swap-mode.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Type check**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: only the baseline `App.tsx` error.

- [ ] **Step 7: Commit**

```bash
git add GroceryApp/src/types/index.ts GroceryApp/src/pricing/swap-mode.ts GroceryApp/__tests__/smart-swap-mode.test.ts
git commit -m "feat(smart-swap): add per-item swap mode type and helpers"
```

---

## T2 Cheaper-brand matching

files: GroceryApp/src/pricing/smart-swap.ts, GroceryApp/__tests__/smart-swap.test.ts
needs: T1
do: Create smart-swap.ts with findCheaperBrand, which finds, store by store, a different brand of the same package size and hard attributes that is eligible and at least $0.25 cheaper than the item's current brand for the item's quantity, and returns the largest saving.
done-when: `cd GroceryApp && npx jest __tests__/smart-swap.test.ts`

How it works (spec §2). The comparison is **within one store**: a cheaper brand at a store the family is not going to is not a swap. Across stores, the largest saving wins.
- **Current brand.** The item's `Brand:` note line, else the top learned brand (`getPreferredBrands`). No brand: `null`.
- **Current offer.** At each store, the cheapest offer that is not demo, carries the current brand (explicit `brand` field or the brand phrase in `matchedName`, the same rule as `matchPreferredBrand`), and passes `assessOffer` against the item as written. It must have a known `packageSize`.
- **Candidate.** A not-demo offer with an explicit `brand` whose normalized key differs from the current one. It must have the same `packageSize` and unit as the current offer, and the same hard attributes in its product name (`HARD_ATTRIBUTES` tokens from `extractKeywords(matchedName)`). It is assessed against the item **with the `Brand:` line removed**, because otherwise the brand constraint would reject every other brand.
- **Cost.** `lineCost` for the item's quantity, compared in whole cents. Minimum saving: 25 cents.

- [ ] **Step 1: Write the failing test** — create `GroceryApp/__tests__/smart-swap.test.ts`:

```ts
/**
 * Smart Swap — cheaper-brand matching (findCheaperBrand) and out-of-stock
 * substitutes (suggestFallbacks, withSwappedFrom). Pure functions.
 *
 * Run: npx jest __tests__/smart-swap.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import type { PriceResult } from '../src/pricing/types';
import type { GroceryItem } from '../src/types';
import { findCheaperBrand, MIN_SWAP_SAVING_CENTS } from '../src/pricing/smart-swap';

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
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest __tests__/smart-swap.test.ts`
Expected: FAIL, `Cannot find module '../src/pricing/smart-swap'`.

- [ ] **Step 3: Create `GroceryApp/src/pricing/smart-swap.ts`**

```ts
/**
 * Smart Swap — per-item swaps (PantryRun Plus). Pure functions only.
 *
 *  - findCheaperBrand: a cheaper brand of the same product, size and hard
 *    attributes at the same store, for items set to `cheaper` / `both`.
 *  - suggestFallbacks: substitutes for an out-of-stock item set to
 *    `fallback` / `both` (added in T3).
 *
 * Spec: docs/superpowers/specs/2026-12-11-smart-swap-design.md
 */

import type { GroceryItem } from '../types';
import type { PriceResult } from './types';
import { lineCost, type Offers, type PlanContext, type StoreOffers } from './basket';
import { assessOffer } from './eligibility';
import { extractKeywords, HARD_ATTRIBUTES } from './intent';
import { getItemBrand, setItemBrand } from './item-brand';
import { getPreferredBrands, normalizeBrandName, type BrandPreferenceMap } from './brand-preferences';
import { allowsCheaper } from './swap-mode';

export { normalizeSwapMode, allowsCheaper, allowsFallback, SWAP_MODES } from './swap-mode';

/** Smallest saving worth a chip, in cents. */
export const MIN_SWAP_SAVING_CENTS = 25;

export type SwapItem = Pick<GroceryItem, 'id' | 'name' | 'quantity' | 'unit' | 'notes' | 'swapMode'>;

export interface CheaperBrand {
  /** Display name of the cheaper brand, e.g. "No Name". */
  brand: string;
  storeId: string;
  storeName: string;
  offer: PriceResult;
  /** Dollars for the item's quantity at the cheaper brand. */
  cost: number;
  /** Dollars saved versus the current brand at the same store. */
  saving: number;
}

export interface CheaperBrandContext {
  /** storeId → itemId → offer(s), as in usePriceStore().perStorePrices. */
  perStorePrices: StoreOffers;
  /** Learned household brands; pass only when Plus brand learning is on. */
  brandPreferences?: BrandPreferenceMap;
  plan?: PlanContext;
}

function asList(o: Offers | undefined): PriceResult[] {
  if (!o) return [];
  return Array.isArray(o) ? o : [o];
}

/** Same rule as matchPreferredBrand: explicit brand, or the brand phrase in the title. */
function offerCarriesBrand(pr: PriceResult, brandKey: string): boolean {
  if (normalizeBrandName(pr.brand)?.key === brandKey) return true;
  const title = ` ${(pr.matchedName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const phrase = brandKey.replace(/[^a-z0-9]+/g, ' ').trim();
  return phrase.length >= 2 && title.includes(` ${phrase} `);
}

function hardAttributes(pr: PriceResult): string {
  return [...new Set(extractKeywords(pr.matchedName ?? '').filter((t) => HARD_ATTRIBUTES.has(t)))]
    .sort()
    .join(',');
}

function sameSize(a: PriceResult, b: PriceResult): boolean {
  return a.packageSize != null
    && a.packageSize === b.packageSize
    && a.unit.toLowerCase() === b.unit.toLowerCase();
}

/** The cheapest costable offer for the item's quantity, in cents. */
function cheapest(
  offers: PriceResult[],
  item: Pick<SwapItem, 'quantity' | 'unit'>,
): { offer: PriceResult; cents: number } | null {
  let best: { offer: PriceResult; cents: number } | null = null;
  for (const pr of offers) {
    const line = lineCost(item, pr);
    if (line.cost === null) continue;
    const cents = Math.round(line.cost * 100);
    if (!best || cents < best.cents) best = { offer: pr, cents };
  }
  return best;
}

/**
 * A cheaper brand of the same product for an item set to `cheaper` / `both`,
 * or null. Compares within each store; returns the largest saving.
 */
export function findCheaperBrand(item: SwapItem, ctx: CheaperBrandContext): CheaperBrand | null {
  if (!allowsCheaper(item.swapMode)) return null;

  const plan = ctx.plan ?? {};
  const current =
    getItemBrand(item.notes)
    ?? getPreferredBrands(ctx.brandPreferences, item.name, plan.now)[0]?.brand
    ?? null;
  const currentKey = normalizeBrandName(current)?.key;
  if (!currentKey) return null;

  const asWritten = { name: item.name, notes: item.notes };
  // Without the Brand line, so other brands are not rejected for lacking it.
  const unbranded = { name: item.name, notes: setItemBrand(item.notes, null) || undefined };

  let best: CheaperBrand | null = null;
  let bestCents = 0;

  for (const [storeId, byItem] of Object.entries(ctx.perStorePrices)) {
    const offers = asList(byItem[item.id]).filter((pr) => !pr.isDemo);

    const currentBest = cheapest(
      offers.filter((pr) => offerCarriesBrand(pr, currentKey) && assessOffer(pr, asWritten, plan).eligible),
      item,
    );
    if (!currentBest || currentBest.offer.packageSize == null) continue;
    const attrs = hardAttributes(currentBest.offer);

    const candidate = cheapest(
      offers.filter((pr) => {
        const key = normalizeBrandName(pr.brand)?.key;
        return key !== undefined
          && key !== currentKey
          && sameSize(pr, currentBest.offer)
          && hardAttributes(pr) === attrs
          && assessOffer(pr, unbranded, plan).eligible;
      }),
      item,
    );
    if (!candidate) continue;

    const savingCents = currentBest.cents - candidate.cents;
    if (savingCents < MIN_SWAP_SAVING_CENTS || savingCents <= bestCents) continue;

    bestCents = savingCents;
    best = {
      brand: normalizeBrandName(candidate.offer.brand)!.display,
      storeId,
      storeName: candidate.offer.source.storeName || storeId,
      offer: candidate.offer,
      cost: candidate.cents / 100,
      saving: savingCents / 100,
    };
  }
  return best;
}
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx jest __tests__/smart-swap.test.ts`
Expected: PASS (9 tests). If a test fails because `assessOffer` rejects the helper offers, print `assessOffer(offer, { name: 'Milk', notes: 'Brand: Lactantia' }, { now: NOW })` in the test. Fix the **test fixture** (for example `matchedName` must contain "milk") to match how `basket-correctness.test.ts` builds eligible offers. Do not loosen the matcher.

- [ ] **Step 5: Type check**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: only the baseline `App.tsx` error.

- [ ] **Step 6: Commit**

```bash
git add GroceryApp/src/pricing/smart-swap.ts GroceryApp/__tests__/smart-swap.test.ts
git commit -m "feat(smart-swap): find a cheaper brand of the same product"
```

---

## T3 Out-of-stock substitutes

files: GroceryApp/src/pricing/smart-swap.ts, GroceryApp/__tests__/smart-swap.test.ts
needs: T2
do: Add suggestFallbacks (the family backup, else up to 3 same-category catalog items sharing a keyword, excluding an exact name match) and withSwappedFrom (adds a "Swapped from:" note line once, keeping the first original) to smart-swap.ts.
done-when: `cd GroceryApp && npx jest __tests__/smart-swap.test.ts`

- [ ] **Step 1: Write the failing tests** — append to `GroceryApp/__tests__/smart-swap.test.ts`. Add `suggestFallbacks, withSwappedFrom` to the existing `../src/pricing/smart-swap` import, and add this import below the others:

```ts
import type { CatalogItem } from '../src/data/groceryCatalog';
```

Then append:

```ts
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
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx jest __tests__/smart-swap.test.ts`
Expected: FAIL, `suggestFallbacks is not a function` (or a TS error that it is not exported).

- [ ] **Step 3: Implement** — in `GroceryApp/src/pricing/smart-swap.ts`, add these imports to the existing import block:

```ts
import { GROCERY_CATALOG, type CatalogItem } from '../data/groceryCatalog';
import { allowsFallback } from './swap-mode';
```

(Merge `allowsFallback` into the existing `import { allowsCheaper } from './swap-mode';` line rather than duplicating it.) Then append at the end of the file:

```ts
// ─── Out-of-stock substitutes ───────────────────────────────────────────────

/** Most catalog suggestions offered when the family named no backup. */
export const MAX_APP_FALLBACKS = 3;

export interface FallbackSuggestion {
  name: string;
  /** 'family' = the backup someone typed; 'app' = picked from the catalog. */
  source: 'family' | 'app';
}

/**
 * Substitutes for an out-of-stock item set to `fallback` / `both`: the
 * family's backup if there is one, else up to MAX_APP_FALLBACKS catalog
 * items in the same category sharing a keyword. Never guesses across aisles.
 */
export function suggestFallbacks(
  item: Pick<GroceryItem, 'name' | 'category' | 'swapMode' | 'swapBackup'>,
  catalog: readonly CatalogItem[] = GROCERY_CATALOG,
): FallbackSuggestion[] {
  if (!allowsFallback(item.swapMode)) return [];

  const backup = item.swapBackup?.trim();
  if (backup) return [{ name: backup, source: 'family' }];

  const words = new Set(extractKeywords(item.name));
  if (words.size === 0) return [];
  const own = item.name.trim().toLowerCase();

  return catalog
    .filter((c) =>
      c.category === item.category
      && c.name.trim().toLowerCase() !== own
      && extractKeywords(c.name).some((w) => words.has(w)))
    .slice(0, MAX_APP_FALLBACKS)
    .map((c) => ({ name: c.name, source: 'app' as const }));
}

const SWAPPED_FROM_RE = /^[ \t]*swapped from[ \t]*:/im;

/**
 * Notes with a "Swapped from: <original>" line appended, so the family sees
 * what was replaced. A note that already records a swap keeps its first
 * original.
 */
export function withSwappedFrom(notes: string | null | undefined, original: string): string {
  const text = notes ?? '';
  if (SWAPPED_FROM_RE.test(text)) return text;
  const lines = text === '' ? [] : text.split('\n');
  lines.push(`Swapped from: ${original.trim()}`);
  return lines.join('\n');
}
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `npx jest __tests__/smart-swap.test.ts`
Expected: PASS (all `findCheaperBrand`, `suggestFallbacks` and `withSwappedFrom` tests).

- [ ] **Step 5: Type check**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: only the baseline `App.tsx` error.

- [ ] **Step 6: Commit**

```bash
git add GroceryApp/src/pricing/smart-swap.ts GroceryApp/__tests__/smart-swap.test.ts
git commit -m "feat(smart-swap): suggest substitutes for out-of-stock items"
```

---

## T4 Storage: schema v7, encrypted backup, sync compare

files: GroceryApp/src/types/index.ts, GroceryApp/src/storage/schema.ts, GroceryApp/src/storage/migrations.ts, GroceryApp/src/storage/models.ts, GroceryApp/src/storage/hydrate.ts, GroceryApp/src/sync/sync-manager.ts, GroceryApp/__tests__/smart-swap-storage.test.ts
needs: T1
do: Persist swapMode (plaintext) and swapBackup (encrypted with a new GROCERY_ITEM_SWAP_BACKUP field context) through a WatermelonDB v6→v7 addColumns migration, read them back with normalizeSwapMode, and treat empty swap fields as absent in the sync-manager list comparison.
done-when: `cd GroceryApp && npx jest __tests__/smart-swap-storage.test.ts __tests__/hydrate-scoping.test.ts __tests__/schema-downgrade.test.ts`

- [ ] **Step 1: Write the failing test** — create `GroceryApp/__tests__/smart-swap-storage.test.ts`:

```ts
/**
 * Smart Swap settings survive a restart: schema v7 columns, the v6 → v7
 * migration, and an encrypted round trip of swapBackup through
 * persistItem / loadItemsFromDB.
 *
 * Run: npx jest __tests__/smart-swap-storage.test.ts
 */
import { describe, it, expect, beforeEach } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import { Q } from '@nozbe/watermelondb';
import * as WatermelonDB from '@nozbe/watermelondb';

import { initCrypto } from '../src/crypto';
import { initDeviceIdentity, getDeviceKeypair } from '../src/identity/device';
import { ensureFamilyMembership, clearFamilyMembership } from '../src/identity/family';
import { persistItem, persistList, loadItemsFromDB } from '../src/storage/hydrate';
import { getDatabase } from '../src/storage/database';
import { schema } from '../src/storage/schema';
import { migrations } from '../src/storage/migrations';
import { FIELD_CONTEXTS, type GroceryItem, type GroceryList } from '../src/types';

const KEY = new Uint8Array(32).fill(4);

const list: GroceryList = {
  id: 'l1', familyId: 'default-family', name: 'list', description: undefined, storePreference: undefined,
  isActive: true, isDeleted: false, deletedAt: null, version: 1, syncStatus: 'synced', createdAt: 1, updatedAt: 1,
};

const makeItem = (id: string, extra: Partial<GroceryItem> = {}): GroceryItem => ({
  id, listId: 'l1', familyId: '', name: `item ${id}`, quantity: 1, unit: 'ea', category: 'dairy',
  isChecked: false, addedBy: 'dev', assignedTo: undefined, notes: undefined, sortOrder: 0,
  isDeleted: false, deletedAt: null, version: 1, syncStatus: 'synced', createdAt: 1, updatedAt: 1,
  ...extra,
});

beforeEach(async () => {
  (SecureStore as any)._clearStore();
  await initCrypto();
  (WatermelonDB as any)._resetDB();
  await clearFamilyMembership();
  await initDeviceIdentity();
  await ensureFamilyMembership(getDeviceKeypair());
  await persistList(list, KEY);
});

describe('schema v7', () => {
  it('adds swap_mode and swap_backup to grocery_items', () => {
    expect(schema.version).toBe(7);
    const items = (schema as any).tables.find((t: any) => t.name === 'grocery_items');
    const names = items.columns.map((c: any) => c.name);
    expect(names).toContain('swap_mode');
    expect(names).toContain('swap_backup');
  });

  it('migrates v6 → v7 with an addColumns step on grocery_items', () => {
    const all = (migrations as any).migrations;
    const last = all[all.length - 1];
    expect(last.toVersion).toBe(7);
    expect(last.steps[0].table).toBe('grocery_items');
    expect(last.steps[0].columns.map((c: any) => c.name)).toEqual(['swap_mode', 'swap_backup']);
    expect(last.steps[0].columns.every((c: any) => c.isOptional === true)).toBe(true);
  });

  it('has a dedicated encryption context for the backup name', () => {
    expect(FIELD_CONTEXTS.GROCERY_ITEM_SWAP_BACKUP).toBe('grocery_item.swap_backup');
  });
});

describe('round trip', () => {
  it('keeps swapMode and swapBackup across a reload', async () => {
    await persistItem(makeItem('a', { swapMode: 'both', swapBackup: 'Plain yogurt' }), KEY);
    const [loaded] = await loadItemsFromDB(KEY);
    expect(loaded.swapMode).toBe('both');
    expect(loaded.swapBackup).toBe('Plain yogurt');
  });

  it('stores the backup name encrypted, never as plaintext', async () => {
    await persistItem(makeItem('a', { swapMode: 'fallback', swapBackup: 'Plain yogurt' }), KEY);
    const [record] = await getDatabase().get('grocery_items').query(Q.where('id', 'a')).fetch();
    expect(JSON.stringify((record as any).swapBackup)).not.toContain('Plain yogurt');
    expect((record as any).swapMode).toBe('fallback');
  });

  it('reads items without swap settings as unset', async () => {
    await persistItem(makeItem('a'), KEY);
    const [loaded] = await loadItemsFromDB(KEY);
    expect(loaded.swapMode).toBeUndefined();
    expect(loaded.swapBackup).toBeUndefined();
  });

  it('clears the settings when an item is saved without them', async () => {
    await persistItem(makeItem('a', { swapMode: 'both', swapBackup: 'Plain yogurt' }), KEY);
    await persistItem(makeItem('a', { version: 2 }), KEY);
    const [loaded] = await loadItemsFromDB(KEY);
    expect(loaded.swapMode).toBeUndefined();
    expect(loaded.swapBackup).toBeUndefined();
  });

  it('reads an unknown stored mode as unset', async () => {
    await persistItem(makeItem('a', { swapMode: 'both' }), KEY);
    const [record] = await getDatabase().get('grocery_items').query(Q.where('id', 'a')).fetch();
    await getDatabase().write(async () => {
      await (record as any).update((r: any) => { r.swapMode = 'turbo'; });
    });
    const [loaded] = await loadItemsFromDB(KEY);
    expect(loaded.swapMode).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest __tests__/smart-swap-storage.test.ts`
Expected: FAIL. `schema.version` is 6, `GROCERY_ITEM_SWAP_BACKUP` is undefined, and the round-trip fields come back undefined.

- [ ] **Step 3: Field context** — in `GroceryApp/src/types/index.ts`, inside `export const FIELD_CONTEXTS = {`, directly after `GROCERY_ITEM_NOTES: 'grocery_item.notes',` add:

```ts
  GROCERY_ITEM_SWAP_BACKUP: 'grocery_item.swap_backup',
```

- [ ] **Step 4: Schema** — in `GroceryApp/src/storage/schema.ts` change `version: 6,` to `version: 7,`. In the `grocery_items` columns, directly after the `notes` column line, add:

```ts
        { name: 'swap_mode', type: 'string', isOptional: true },
        { name: 'swap_backup', type: 'string', isOptional: true }, // encrypted
```

- [ ] **Step 5: Migration** — in `GroceryApp/src/storage/migrations.ts`, append this entry to the `migrations` array, after the `toVersion: 6` entry (inside the closing `],`):

```ts
    // v6 → v7: Smart Swap per-item settings. swap_mode is a plain enum;
    // swap_backup is family-typed text, encrypted like notes.
    {
      toVersion: 7,
      steps: [
        addColumns({
          table: 'grocery_items',
          columns: [
            { name: 'swap_mode', type: 'string', isOptional: true },
            { name: 'swap_backup', type: 'string', isOptional: true },
          ],
        }),
      ],
    },
```

- [ ] **Step 6: Model** — in `GroceryApp/src/storage/models.ts`, in `export interface GroceryItemModel`, directly after `notes: string | null;                      // encrypted` add:

```ts
  swapMode: string | null;
  swapBackup: string | null;                 // encrypted
```

and directly after `fieldProp(GroceryItemModel.prototype, 'notes', 'notes');` add:

```ts
fieldProp(GroceryItemModel.prototype, 'swapMode', 'swap_mode');
fieldProp(GroceryItemModel.prototype, 'swapBackup', 'swap_backup');
```

- [ ] **Step 7: Hydrate** — in `GroceryApp/src/storage/hydrate.ts`:

Add the import near the other imports:

```ts
import { normalizeSwapMode } from '../pricing/swap-mode';
```

In `SENSITIVE_FIELDS.grocery_items`, after `notes: FIELD_CONTEXTS.GROCERY_ITEM_NOTES,` add:

```ts
    swapBackup: FIELD_CONTEXTS.GROCERY_ITEM_SWAP_BACKUP,
```

In `persistItem`, directly after the `const encryptedNotes = ...;` statement add:

```ts
  const encryptedSwapBackup = item.swapBackup !== undefined && item.swapBackup !== null && item.swapBackup !== ''
    ? await encryptField(item.swapBackup, key, FIELD_CONTEXTS.GROCERY_ITEM_SWAP_BACKUP)
    : null;
```

In **both** the `existing[0].update((record: any) => {` block and the `collection.create((record: any) => {` block, directly after `record.notes = encryptedNotes;` add:

```ts
        record.swapMode = item.swapMode ?? null;
        record.swapBackup = encryptedSwapBackup;
```

In `loadItemsFromDB`, directly after the `const notes = await decryptField(...)` statement add:

```ts
    const swapBackup = await decryptField(
      (record as any).swapBackup,
      key,
      FIELD_CONTEXTS.GROCERY_ITEM_SWAP_BACKUP,
    );
```

and in the `items.push({ ... })` object, directly after `notes: notes ?? undefined,` add:

```ts
      swapMode: normalizeSwapMode((record as any).swapMode),
      swapBackup: swapBackup ?? undefined,
```

If `decryptField` throws on a `null`/`undefined` input instead of returning null, check how it handles a missing `notes` (the same call site) and match that; existing rows have no `swap_backup` value.

- [ ] **Step 8: Sync compare** — in `GroceryApp/src/sync/sync-manager.ts`, in the `canonical` helper, change

```ts
          for (const key of ['notes', 'assignedTo']) if (value[key] == null || value[key] === '') delete value[key];
```

to

```ts
          for (const key of ['notes', 'assignedTo', 'swapMode', 'swapBackup']) if (value[key] == null || value[key] === '') delete value[key];
```

Without this, a cleared swap field (`undefined` on one replica, missing on the other) reads as a divergence and blocks automatic recovery adoption.

- [ ] **Step 9: Run the tests**

Run: `npx jest __tests__/smart-swap-storage.test.ts __tests__/hydrate-scoping.test.ts __tests__/schema-downgrade.test.ts`
Expected: PASS for all three files. `schema-downgrade` reads `schema.version` dynamically, so it covers v7 unchanged.

- [ ] **Step 10: Type check**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: only the baseline `App.tsx` error.

- [ ] **Step 11: Commit**

```bash
git add GroceryApp/src/types/index.ts GroceryApp/src/storage GroceryApp/src/sync/sync-manager.ts GroceryApp/__tests__/smart-swap-storage.test.ts
git commit -m "feat(smart-swap): persist swap settings (schema v7, encrypted backup)"
```

---

## T5 Item action sheet replaces the long-press Alert

files: GroceryApp/src/components/ItemActionSheet.tsx, GroceryApp/src/screens/GroceryListScreen.tsx, GroceryApp/__tests__/item-action-sheet.test.ts
do: Add an ItemActionSheet modal component and switch the item long-press menu in GroceryListScreen from Alert.alert to it, keeping the same Edit / View prices / Delete actions and the Delete confirmation.
done-when: `cd GroceryApp && npx jest __tests__/item-action-sheet.test.ts`

Why: on Android, `Alert.alert` keeps only the last three buttons. The current four-button menu (Edit, View prices, Delete, Cancel) silently loses "Edit" there, and T6 adds a fifth action. This task changes no behaviour on iOS.

- [ ] **Step 1: Write the failing test** — create `GroceryApp/__tests__/item-action-sheet.test.ts`:

```ts
/**
 * The item long-press menu is an ItemActionSheet, not Alert.alert: Android's
 * Alert keeps only the last three buttons, which dropped "Edit".
 *
 * Run: npx jest __tests__/item-action-sheet.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

describe('ItemActionSheet component', () => {
  const sheet = read('src/components/ItemActionSheet.tsx');

  it('is a modal with a configurable cancel label', () => {
    expect(sheet).toContain('<Modal');
    expect(sheet).toMatch(/cancelLabel = 'Cancel'/);
    expect(sheet).toContain('export interface SheetAction');
  });

  it('closes before running an action so the action can open a new sheet', () => {
    expect(sheet).toMatch(/onClose\(\);\s*action\.onPress\(\);/);
  });
});

describe('GroceryListScreen long-press menu', () => {
  const screen = read('src/screens/GroceryListScreen.tsx');
  const handler = screen.slice(
    screen.indexOf('const handleItemLongPress = useCallback('),
    screen.indexOf('const handleClaim = useCallback('),
  );

  it('opens the sheet instead of a multi-button Alert', () => {
    expect(handler).toContain('setItemSheet(');
    expect(handler).not.toContain("Alert.alert(name, 'What would you like to do?'");
  });

  it('keeps Edit, View prices and Delete', () => {
    expect(handler).toContain("label: 'Edit'");
    expect(handler).toContain("label: 'View prices'");
    expect(handler).toContain("label: 'Delete'");
    expect(handler).toContain("Alert.alert('Delete Item'");
  });

  it('renders the sheet', () => {
    expect(screen).toContain("import ItemActionSheet, { type SheetAction } from '../components/ItemActionSheet';");
    expect(screen).toMatch(/<ItemActionSheet[\s\S]*visible=\{!!itemSheet\}/);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest __tests__/item-action-sheet.test.ts`
Expected: FAIL, `ENOENT ... ItemActionSheet.tsx`.

- [ ] **Step 3: Create `GroceryApp/src/components/ItemActionSheet.tsx`**

```tsx
/**
 * ItemActionSheet — bottom action sheet for one list item.
 *
 * Used instead of Alert.alert for item menus: on Android, Alert shows at
 * most three buttons and silently drops the rest.
 */

import React from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  StyleSheet,
} from 'react-native';
import { fonts } from './typography';

export interface SheetAction {
  label: string;
  onPress: () => void;
  style?: 'default' | 'destructive';
  accessibilityHint?: string;
}

export interface ItemActionSheetProps {
  visible: boolean;
  title: string;
  message?: string;
  actions: SheetAction[];
  /** Label of the dismiss button, e.g. "Keep" or "OK". */
  cancelLabel?: string;
  onClose: () => void;
  theme: { cardBg: string; text: string; secondaryText: string; border: string };
}

const DESTRUCTIVE = '#C62828';

export default function ItemActionSheet({
  visible,
  title,
  message,
  actions,
  cancelLabel = 'Cancel',
  onClose,
  theme,
}: ItemActionSheetProps) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <TouchableWithoutFeedback onPress={onClose} accessibilityRole="button" accessibilityLabel="Close menu">
        <View style={styles.backdrop} />
      </TouchableWithoutFeedback>
      <View style={[styles.sheet, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]} numberOfLines={2} accessibilityRole="header">
          {title}
        </Text>
        {message ? <Text style={[styles.message, { color: theme.secondaryText }]}>{message}</Text> : null}
        {actions.map((action) => (
          <TouchableOpacity
            key={action.label}
            style={[styles.row, { borderTopColor: theme.border }]}
            onPress={() => {
              onClose();
              action.onPress();
            }}
            accessibilityRole="button"
            accessibilityHint={action.accessibilityHint}
          >
            <Text
              style={[styles.rowText, { color: action.style === 'destructive' ? DESTRUCTIVE : theme.text }]}
            >
              {action.label}
            </Text>
          </TouchableOpacity>
        ))}
        <TouchableOpacity
          style={[styles.row, { borderTopColor: theme.border }]}
          onPress={onClose}
          accessibilityRole="button"
        >
          <Text style={[styles.rowText, styles.cancelText, { color: theme.secondaryText }]}>{cancelLabel}</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: 16,
    paddingBottom: 28,
  },
  title: { fontSize: 17, fontFamily: fonts.bold, paddingHorizontal: 20, marginBottom: 4 },
  message: { fontSize: 14, fontFamily: fonts.regular, paddingHorizontal: 20, marginBottom: 8 },
  row: { paddingVertical: 14, paddingHorizontal: 20, borderTopWidth: StyleSheet.hairlineWidth },
  rowText: { fontSize: 16, fontFamily: fonts.semibold },
  cancelText: { fontFamily: fonts.regular },
});
```

Before saving, open `GroceryApp/src/components/typography.ts` and use the `fonts` keys it actually exports. `fonts.bold` is used by `ItemRow`; replace `regular` / `semibold` with the nearest existing keys if those names differ.

- [ ] **Step 4: Wire it into `GroceryApp/src/screens/GroceryListScreen.tsx`**

Add the import next to the other component imports (e.g. after `import ItemRow from '../components/ItemRow';`):

```ts
import ItemActionSheet, { type SheetAction } from '../components/ItemActionSheet';
```

Add state next to `const [showPlusPaywall, setShowPlusPaywall] = useState(false);`:

```ts
  // Item menus use a sheet, not Alert.alert (Android drops buttons past three).
  const [itemSheet, setItemSheet] = useState<
    { title: string; message?: string; actions: SheetAction[]; cancelLabel?: string } | null
  >(null);
```

Replace the whole `handleItemLongPress` `useCallback` (from `const handleItemLongPress = useCallback(` through its closing `);` before `const handleClaim`) with:

```ts
  const handleItemLongPress = useCallback(
    (id: string, name: string) => {
      const actions: SheetAction[] = [
        {
          label: 'Edit',
          onPress: () => navigation.navigate('ItemEdit', { listId, itemId: id }),
        },
        {
          label: 'View prices',
          onPress: () => {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setPriceSummaryItem({ id, name });
          },
        },
        {
          label: 'Delete',
          style: 'destructive',
          onPress: () => {
            Alert.alert('Delete Item', `Delete "${name}"?`, [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  deleteItem(id).catch((err: Error) => {
                    Alert.alert('Something went wrong', friendlyError(err));
                  });
                },
              },
            ]);
          },
        },
      ];
      setItemSheet({ title: name, actions });
    },
    [deleteItem, navigation, listId],
  );
```

Render the sheet directly above the existing `<PlusPaywall visible={showPlusPaywall} ... />` line:

```tsx
      <ItemActionSheet
        visible={!!itemSheet}
        title={itemSheet?.title ?? ''}
        message={itemSheet?.message}
        actions={itemSheet?.actions ?? []}
        cancelLabel={itemSheet?.cancelLabel}
        onClose={() => setItemSheet(null)}
        theme={theme}
      />
```

`theme` is the screen's existing `themeColors.dark | themeColors.light` value; `HomeScreen` passes the same object to `ContextMenu`, which needs the same four keys.

- [ ] **Step 5: Run the test**

Run: `npx jest __tests__/item-action-sheet.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 6: Type check**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: only the baseline `App.tsx` error.

- [ ] **Step 7: Commit**

```bash
git add GroceryApp/src/components/ItemActionSheet.tsx GroceryApp/src/screens/GroceryListScreen.tsx GroceryApp/__tests__/item-action-sheet.test.ts
git commit -m "fix(list): item long-press menu as a sheet so Android keeps every action"
```

---

## T6 Out-of-stock action and substitute sheet

files: GroceryApp/src/screens/GroceryListScreen.tsx, GroceryApp/__tests__/smart-swap-screens.test.ts
needs: T3, T5
do: For Plus users, add an "Out of stock" action to the item sheet when the item's mode allows fallback; it opens a second sheet listing suggestFallbacks results (family backup labelled), and choosing one renames the item, appends "Swapped from:" via withSwappedFrom and clears swapBackup.
done-when: `cd GroceryApp && npx jest __tests__/smart-swap-screens.test.ts`

- [ ] **Step 1: Write the failing test** — create `GroceryApp/__tests__/smart-swap-screens.test.ts`:

```ts
/**
 * Smart Swap screen wiring (source-text checks, the repo's convention for
 * screens): out-of-stock flow, cheaper chip, edit-screen control, Plus gates.
 *
 * Run: npx jest __tests__/smart-swap-screens.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

describe('out of stock (GroceryListScreen)', () => {
  const screen = read('src/screens/GroceryListScreen.tsx');
  const handler = screen.slice(
    screen.indexOf('const handleItemLongPress = useCallback('),
    screen.indexOf('const handleClaim = useCallback('),
  );

  it('offers "Out of stock" only to Plus users on fallback items', () => {
    expect(handler).toMatch(/if \(isPlus && current && allowsFallback\(current\.swapMode\)\)/);
    expect(handler).toContain("label: 'Out of stock'");
    expect(handler).toMatch(/\[deleteItem, navigation, listId, isPlus, openOutOfStock\]/);
  });

  it('lists suggestions with Keep, or says no backup was set with OK', () => {
    expect(screen).toContain('suggestFallbacks(current)');
    expect(screen).toContain("cancelLabel: 'Keep'");
    expect(screen).toContain("cancelLabel: 'OK'");
    expect(screen).toContain('No backup was set for this item.');
  });

  it('applies a substitute by renaming, recording the original and clearing the backup', () => {
    expect(screen).toMatch(
      /updateItem\(id, \{\s*name: substitute,\s*notes: withSwappedFrom\(current\.notes, current\.name\),\s*swapBackup: undefined,\s*\}\)/,
    );
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest __tests__/smart-swap-screens.test.ts`
Expected: FAIL (`allowsFallback` / `Out of stock` not found).

- [ ] **Step 3: Implement in `GroceryApp/src/screens/GroceryListScreen.tsx`**

Add the import next to the other pricing imports:

```ts
import { allowsFallback, suggestFallbacks, withSwappedFrom } from '../pricing/smart-swap';
```

Directly **above** `const handleItemLongPress = useCallback(` add:

```ts
  // Smart Swap (Plus): replace an out-of-stock item with a chosen substitute.
  const applyFallback = useCallback((id: string, substitute: string) => {
    const store = useGroceryStore.getState();
    const current = store.items[id];
    if (!current || current.isDeleted) return;
    store.updateItem(id, {
      name: substitute,
      notes: withSwappedFrom(current.notes, current.name),
      swapBackup: undefined,
    }).catch((err: Error) => {
      Alert.alert('Something went wrong', friendlyError(err));
    });
  }, []);

  const openOutOfStock = useCallback((id: string) => {
    const current = useGroceryStore.getState().items[id];
    if (!current || current.isDeleted) return;
    const suggestions = suggestFallbacks(current);
    if (suggestions.length === 0) {
      setItemSheet({
        title: `${current.name} is out of stock`,
        message: 'No backup was set for this item.',
        actions: [],
        cancelLabel: 'OK',
      });
      return;
    }
    setItemSheet({
      title: `${current.name} is out of stock`,
      message: 'Get one of these instead?',
      actions: suggestions.map((s) => ({
        label: s.source === 'family' ? `${s.name} (family backup)` : s.name,
        onPress: () => applyFallback(id, s.name),
      })),
      cancelLabel: 'Keep',
    });
  }, [applyFallback]);
```

Note the test expects the literal `updateItem(id, {` text; `store.updateItem(id, {` contains it.

In `handleItemLongPress` (from T5), directly after `const actions: SheetAction[] = [ ... ];` (the array with Edit, View prices, Delete) **and before** `setItemSheet(...)`, insert "Out of stock" ahead of Delete:

```ts
      const current = useGroceryStore.getState().items[id];
      if (isPlus && current && allowsFallback(current.swapMode)) {
        actions.splice(actions.length - 1, 0, {
          label: 'Out of stock',
          onPress: () => openOutOfStock(id),
          accessibilityHint: 'Offers a substitute for this item',
        });
      }
```

and change the hook's dependency array from `[deleteItem, navigation, listId]` to `[deleteItem, navigation, listId, isPlus, openOutOfStock]`.

The sheet closes before an action runs (`onClose(); action.onPress();`), so `openOutOfStock` replacing `itemSheet` leaves the new sheet open.

- [ ] **Step 4: Run the tests**

Run: `npx jest __tests__/smart-swap-screens.test.ts __tests__/item-action-sheet.test.ts`
Expected: PASS.

- [ ] **Step 5: Type check**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: only the baseline `App.tsx` error.

- [ ] **Step 6: Commit**

```bash
git add GroceryApp/src/screens/GroceryListScreen.tsx GroceryApp/__tests__/smart-swap-screens.test.ts
git commit -m "feat(smart-swap): out-of-stock substitutes from the item menu"
```

---

## T7 Cheaper-brand chip on the item row

files: GroceryApp/src/components/ItemRow.tsx, GroceryApp/src/screens/GroceryListScreen.tsx, GroceryApp/__tests__/smart-swap-screens.test.ts
needs: T2, T6
do: Compute findCheaperBrand per unchecked basket item for Plus users in GroceryListScreen and pass it to ItemRow, which shows a "Swap: {brand} · save $x.xx" chip; tapping it writes the brand into the item's Brand note line via setItemBrand.
done-when: `cd GroceryApp && npx jest __tests__/smart-swap-screens.test.ts`

- [ ] **Step 1: Write the failing tests** — append to `GroceryApp/__tests__/smart-swap-screens.test.ts`:

```ts
describe('cheaper chip', () => {
  const row = read('src/components/ItemRow.tsx');
  const screen = read('src/screens/GroceryListScreen.tsx');

  it('ItemRow takes the suggestion and a tap handler', () => {
    expect(row).toContain('cheaperSwap?: CheaperBrand | null;');
    expect(row).toContain('onSwapBrand?: (id: string, brand: string) => void;');
    expect(row).toMatch(/onPress=\{\(\) => onSwapBrand\(item\.id, cheaperSwap\.brand\)\}/);
    expect(row).toMatch(/Swap: \{cheaperSwap\.brand\} · save \{formatCents\(/);
  });

  it('the list computes suggestions only for Plus users', () => {
    expect(screen).toMatch(/const cheaperSwaps = useMemo\(/);
    expect(screen).toMatch(/if \(!isPlus\) return out;/);
    expect(screen).toContain('findCheaperBrand(item, {');
  });

  it('a tap writes the brand line through the normal item update', () => {
    expect(screen).toMatch(/notes: setItemBrand\(current\.notes, brand\) \|\| undefined/);
    expect(screen).toContain('cheaperSwap={cheaperSwaps[item.id]}');
    expect(screen).toContain('onSwapBrand={handleSwapBrand}');
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx jest __tests__/smart-swap-screens.test.ts`
Expected: the three `cheaper chip` tests FAIL.

- [ ] **Step 3: ItemRow** — in `GroceryApp/src/components/ItemRow.tsx`:

Add the import after `import type { LineOption } from '../pricing/basket';`:

```ts
import type { CheaperBrand } from '../pricing/smart-swap';
```

In `export interface ItemRowProps`, after `onQuantityChange?: (id: string, delta: number) => void;` add:

```ts
  /** Smart Swap (Plus): a cheaper brand of the same product, if one is known. */
  cheaperSwap?: CheaperBrand | null;
  /** Apply the cheaper brand to the item. */
  onSwapBrand?: (id: string, brand: string) => void;
```

In the component's destructured props, after `onQuantityChange,` add `cheaperSwap,` and `onSwapBrand,`.

In the JSX, directly after the `{item.notes ? ( ... ) : null}` block (before the `{/* Quantity in real units ... */}` comment) add:

```tsx
              {cheaperSwap && onSwapBrand && !item.isChecked ? (
                <TouchableOpacity
                  style={[styles.swapChip, { borderColor: palette.action }]}
                  onPress={() => onSwapBrand(item.id, cheaperSwap.brand)}
                  accessibilityRole="button"
                  accessibilityLabel={`Swap to ${cheaperSwap.brand} at ${cheaperSwap.storeName}, saves ${formatCents(Math.round(cheaperSwap.saving * 100))}`}
                >
                  <Ionicons name="swap-horizontal" size={12} color={palette.action} />
                  <Text style={[styles.swapChipText, { color: palette.action }]} numberOfLines={1}>
                    Swap: {cheaperSwap.brand} · save {formatCents(Math.round(cheaperSwap.saving * 100))}
                  </Text>
                </TouchableOpacity>
              ) : null}
```

In `StyleSheet.create`, after the `saleChipText` style add:

```ts
  swapChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginTop: 4,
  },
  swapChipText: {
    fontSize: 12,
    fontFamily: fonts.bold,
  },
```

- [ ] **Step 4: GroceryListScreen** — in `GroceryApp/src/screens/GroceryListScreen.tsx`:

Extend the T6 import to `import { allowsFallback, findCheaperBrand, suggestFallbacks, withSwappedFrom, type CheaperBrand } from '../pricing/smart-swap';` and add:

```ts
import { setItemBrand } from '../pricing/item-brand';
```

Directly after the `const analysis = useMemo(...)` block add:

```ts
  // Smart Swap (Plus): a cheaper brand of the same product, per item set to
  // cheaper/both. Same store, same size and attributes; see smart-swap.ts.
  const cheaperSwaps = useMemo(() => {
    const out: Record<string, CheaperBrand> = {};
    if (!isPlus) return out;
    for (const item of basketItems) {
      const found = findCheaperBrand(item, {
        perStorePrices,
        brandPreferences: brandLearningOn ? brandPreferences : undefined,
        plan: planCtx,
      });
      if (found) out[item.id] = found;
    }
    return out;
  }, [isPlus, basketItems, perStorePrices, brandLearningOn, brandPreferences, planCtx]);

  const handleSwapBrand = useCallback((id: string, brand: string) => {
    const store = useGroceryStore.getState();
    const current = store.items[id];
    if (!current || current.isDeleted) return;
    store.updateItem(id, { notes: setItemBrand(current.notes, brand) || undefined }).catch((err: Error) => {
      Alert.alert('Something went wrong', friendlyError(err));
    });
  }, []);
```

`brandLearningOn` and `brandPreferences` are already defined above `planCtx`. If `useCallback` is not yet imported from React in this file, it is (other handlers use it).

On the **second** `<ItemRow` in `renderItem` (the unchecked branch, the one with `onMoveUp={isStorePlan ? undefined : handleMoveUp}`), after `onQuantityChange={handleQuantityChange}` add:

```tsx
                      cheaperSwap={cheaperSwaps[item.id]}
                      onSwapBrand={handleSwapBrand}
```

Leave the `__got_it__` (checked) branch unchanged.

- [ ] **Step 5: Run the tests**

Run: `npx jest __tests__/smart-swap-screens.test.ts`
Expected: PASS.

- [ ] **Step 6: Type check**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: only the baseline `App.tsx` error.

- [ ] **Step 7: Commit**

```bash
git add GroceryApp/src/components/ItemRow.tsx GroceryApp/src/screens/GroceryListScreen.tsx GroceryApp/__tests__/smart-swap-screens.test.ts
git commit -m "feat(smart-swap): one-tap cheaper-brand chip on list items"
```

---

## T8 Smart Swap control on the item edit screen

files: GroceryApp/src/utils/itemEditDraft.ts, GroceryApp/src/screens/ItemEditScreen.tsx, GroceryApp/__tests__/smart-swap-screens.test.ts, GroceryApp/__tests__/item-edit-swap-draft.test.ts
needs: T1
do: Add swapMode and swapBackup as editable dirty-tracked fields and a Smart Swap section (Off/Cheaper/Fallback/Both chips, plus a backup field for fallback modes) to ItemEditScreen, where non-Plus taps open PlusPaywall instead of changing the value.
done-when: `cd GroceryApp && npx jest __tests__/item-edit-swap-draft.test.ts __tests__/smart-swap-screens.test.ts __tests__/item-edit-brand-plus-gate.test.ts`

- [ ] **Step 1: Write the failing tests** — create `GroceryApp/__tests__/item-edit-swap-draft.test.ts`:

```ts
/**
 * Swap settings are edited like the other item fields: only dirty fields
 * are written back, so a family member's newer change is not overwritten.
 *
 * Run: npx jest __tests__/item-edit-swap-draft.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import { dirtyItemChanges, canHydrateField, type EditableItemField } from '../src/utils/itemEditDraft';

const draft = {
  name: 'Greek yogurt', quantity: 1, unit: 'g', category: 'dairy', notes: undefined,
  swapMode: 'fallback' as const, swapBackup: 'Plain yogurt',
};

describe('swap fields in the edit draft', () => {
  it('writes swapMode and swapBackup only when dirty', () => {
    expect(dirtyItemChanges(draft, new Set<EditableItemField>(['name']))).toEqual({ name: 'Greek yogurt' });
    expect(dirtyItemChanges(draft, new Set<EditableItemField>(['swapMode', 'swapBackup'])))
      .toEqual({ swapMode: 'fallback', swapBackup: 'Plain yogurt' });
  });

  it('writes a cleared mode as undefined', () => {
    expect(dirtyItemChanges({ ...draft, swapMode: undefined }, new Set<EditableItemField>(['swapMode'])))
      .toEqual({ swapMode: undefined });
  });

  it('does not rehydrate a field the user is editing', () => {
    expect(canHydrateField('swapBackup', new Set<EditableItemField>(['swapBackup']))).toBe(false);
    expect(canHydrateField('swapMode', new Set<EditableItemField>())).toBe(true);
  });
});
```

and append to `GroceryApp/__tests__/smart-swap-screens.test.ts`:

```ts
describe('ItemEditScreen Smart Swap section', () => {
  const screen = read('src/screens/ItemEditScreen.tsx');

  it('offers Off / Cheaper / Fallback / Both', () => {
    for (const label of ["label: 'Off'", "label: 'Cheaper'", "label: 'Fallback'", "label: 'Both'"]) {
      expect(screen).toContain(label);
    }
  });

  it('opens the paywall instead of changing the mode without Plus', () => {
    expect(screen).toMatch(/if \(!isPlus\) \{\s*setShowPaywall\(true\);\s*return;\s*\}/);
    expect(screen).toContain('<PlusPaywall visible={showPaywall} onClose={() => setShowPaywall(false)} />');
  });

  it('shows the backup field only for fallback modes, for Plus users', () => {
    expect(screen).toMatch(/isPlus && allowsFallback\(swapMode\) \?/);
    expect(screen).toContain('accessibilityLabel="Backup if out of stock"');
  });

  it('saves the swap fields with the rest of the item', () => {
    expect(screen).toContain("swapMode, swapBackup: swapBackup.trim() || undefined");
    expect(screen).toContain("canHydrateField('swapMode', dirty)");
    expect(screen).toContain("canHydrateField('swapBackup', dirty)");
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx jest __tests__/item-edit-swap-draft.test.ts __tests__/smart-swap-screens.test.ts`
Expected: FAIL. ts-jest reports `'swapMode'` is not assignable to `EditableItemField`, and the screen assertions are missing.

- [ ] **Step 3: Draft fields** — in `GroceryApp/src/utils/itemEditDraft.ts` change

```ts
export type EditableItemField = 'name' | 'quantity' | 'unit' | 'category' | 'notes';
```

to

```ts
export type EditableItemField = 'name' | 'quantity' | 'unit' | 'category' | 'notes' | 'swapMode' | 'swapBackup';
```

(`ItemDraft = Pick<GroceryItem, EditableItemField>` picks up the two optional fields automatically.)

- [ ] **Step 4: ItemEditScreen** — in `GroceryApp/src/screens/ItemEditScreen.tsx`:

Imports (next to the existing `item-brand` import):

```ts
import { allowsFallback, normalizeSwapMode } from '../pricing/swap-mode';
import PlusPaywall from '../components/PlusPaywall';
import type { SwapMode } from '../types';
```

(If the file already imports from `'../types'`, add `SwapMode` to that import instead.)

Module-level constants, directly above the component's `export default function` line:

```ts
const SWAP_OPTIONS: { label: string; value: SwapMode | undefined }[] = [
  { label: 'Off', value: undefined },
  { label: 'Cheaper', value: 'cheaper' },
  { label: 'Fallback', value: 'fallback' },
  { label: 'Both', value: 'both' },
];

const SWAP_HINTS: Record<SwapMode | 'off', string> = {
  off: 'No swaps for this item.',
  cheaper: 'Suggests a cheaper brand of the same product and size.',
  fallback: 'If it’s out of stock, offers your backup or a similar item.',
  both: 'Cheaper brand suggestions, plus a backup if it’s out of stock.',
};
```

State, directly after `const isPlus = useEntitlementStore((s) => s.isPlus);`:

```ts
  const [swapMode, setSwapMode] = useState<SwapMode | undefined>(normalizeSwapMode(existingItem?.swapMode));
  const [swapBackup, setSwapBackup] = useState(existingItem?.swapBackup ?? '');
  const [showPaywall, setShowPaywall] = useState(false);
  // Smart Swap is Plus-only: without Plus a tap opens the paywall.
  const chooseSwapMode = (next: SwapMode | undefined) => {
    if (!isPlus) {
      setShowPaywall(true);
      return;
    }
    markDirty('swapMode');
    setSwapMode(next);
  };
```

`markDirty` is declared earlier (line ~70), so it is in scope here.

Rehydration: in the `useEffect` that calls `canHydrateField`, directly after the `if (canHydrateField('notes', dirty)) { ... }` block add:

```ts
      if (canHydrateField('swapMode', dirty)) setSwapMode(normalizeSwapMode(existingItem.swapMode));
      if (canHydrateField('swapBackup', dirty)) setSwapBackup(existingItem.swapBackup ?? '');
```

Save, editing branch — change

```ts
        await updateItem(target.id, dirtyItemChanges({
          name: name.trim(), quantity, unit, category, notes: notes.trim() || undefined,
        }, dirtyFields.current));
```

to

```ts
        await updateItem(target.id, dirtyItemChanges({
          name: name.trim(), quantity, unit, category, notes: notes.trim() || undefined,
          swapMode, swapBackup: swapBackup.trim() || undefined,
        }, dirtyFields.current));
```

Save, new-item branch — in the `addItem({ ... })` object, after `notes: notes.trim() || undefined,` add:

```ts
          swapMode, swapBackup: swapBackup.trim() || undefined,
```

and add `swapMode,` and `swapBackup,` to the `handleSave` `useCallback` dependency array (after `notes,`).

JSX — directly after the Brand section's closing `</View>` (the one after the `brandHint` text) and before `{/* Notes */}`, add:

```tsx
      {/* Smart Swap (Plus) */}
      <View style={styles.section}>
        <Text style={styles.label}>Smart Swap{isPlus ? '' : ' · Plus'}</Text>
        <View style={styles.pickerGrid}>
          {SWAP_OPTIONS.map((opt) => {
            const active = swapMode === opt.value;
            return (
              <TouchableOpacity
                key={opt.label}
                style={[styles.unitChip, active && styles.unitChipActive]}
                onPress={() => chooseSwapMode(opt.value)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityHint={isPlus ? undefined : 'Smart Swap is part of PantryRun Plus'}
              >
                <Text style={[styles.unitChipText, active && styles.unitChipTextActive]}>{opt.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={styles.brandHint}>{SWAP_HINTS[swapMode ?? 'off']}</Text>
        {isPlus && allowsFallback(swapMode) ? (
          <TextInput
            style={styles.nameInput}
            value={swapBackup}
            onChangeText={(v) => { markDirty('swapBackup'); setSwapBackup(v); }}
            placeholder="Backup if out of stock (optional)"
            placeholderTextColor="#bbb"
            autoCapitalize="sentences"
            accessibilityLabel="Backup if out of stock"
          />
        ) : null}
      </View>
```

Paywall — directly before the final `</ScrollView>` of the returned JSX add:

```tsx
      <PlusPaywall visible={showPaywall} onClose={() => setShowPaywall(false)} />
```

- [ ] **Step 5: Run the tests**

Run: `npx jest __tests__/item-edit-swap-draft.test.ts __tests__/smart-swap-screens.test.ts __tests__/item-edit-brand-plus-gate.test.ts`
Expected: PASS for all three files.

- [ ] **Step 6: Type check**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: only the baseline `App.tsx` error. If `addItem`'s parameter type rejects the swap fields, check its declaration in `src/state/useGroceryStore.ts` (`addItem: (`, line ~75). If it is a `Pick` of specific fields, add `'swapMode' | 'swapBackup'` to that `Pick`.

- [ ] **Step 7: Commit**

```bash
git add GroceryApp/src/utils/itemEditDraft.ts GroceryApp/src/screens/ItemEditScreen.tsx GroceryApp/__tests__/item-edit-swap-draft.test.ts GroceryApp/__tests__/smart-swap-screens.test.ts
git commit -m "feat(smart-swap): per-item Smart Swap setting on the edit screen"
```

---

## T9 List Smart Swap among Plus features

files: GroceryApp/src/config/entitlements.ts, GroceryApp/__tests__/smart-swap-screens.test.ts
do: Add a Smart Swap line to PLUS_FEATURES and mention Smart Swap in PLUS_PAYWALL_COPY.
done-when: `cd GroceryApp && npx jest __tests__/smart-swap-screens.test.ts`

- [ ] **Step 1: Write the failing test** — append to `GroceryApp/__tests__/smart-swap-screens.test.ts`, and add `import { PLUS_FEATURES, PLUS_PAYWALL_COPY } from '../src/config/entitlements';` to its imports:

```ts
describe('paywall lists Smart Swap', () => {
  it('is a Plus feature', () => {
    expect(PLUS_FEATURES.some((f) => f.startsWith('Smart Swap'))).toBe(true);
    expect(PLUS_PAYWALL_COPY).toContain('Smart Swap');
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest __tests__/smart-swap-screens.test.ts`
Expected: the `paywall lists Smart Swap` test FAILS. If importing `entitlements` fails under Jest because of native modules, change this test to read `src/config/entitlements.ts` as source text with `read(...)` and assert `toContain("'Smart Swap: cheaper brands and out-of-stock backups for each item'")` and `toContain('Smart Swap')`.

- [ ] **Step 3: Implement** — in `GroceryApp/src/config/entitlements.ts`:

Change `PLUS_PAYWALL_COPY` to:

```ts
export const PLUS_PAYWALL_COPY =
  'Unlock the Multi-Stop Trip Optimizer (auto-sorted by cheapest stores, with ' +
  'savings shown vs. the cheapest single store), Smart Brand Preference ' +
  'Learning, Smart Swap, Live Multi-Store Weekly Flyer Deals, and AI Flyer ' +
  'Scanning. One purchase unlocks your whole family.';
```

and add a line to `PLUS_FEATURES`, after the Smart Brand Preference Learning line:

```ts
  'Smart Swap: cheaper brands and out-of-stock backups for each item',
```

- [ ] **Step 4: Run the test**

Run: `npx jest __tests__/smart-swap-screens.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add GroceryApp/src/config/entitlements.ts GroceryApp/__tests__/smart-swap-screens.test.ts
git commit -m "feat(smart-swap): list Smart Swap on the Plus paywall"
```

---

## T10 Final verification

files: (none changed)
needs: T1, T2, T3, T4, T5, T6, T7, T8, T9
do: Run every Smart Swap test file plus the existing tests that cover the touched modules, and the type check, and report results without changing code.
done-when: `cd GroceryApp && npx jest __tests__/smart-swap-mode.test.ts __tests__/smart-swap.test.ts __tests__/smart-swap-storage.test.ts __tests__/item-action-sheet.test.ts __tests__/smart-swap-screens.test.ts __tests__/item-edit-swap-draft.test.ts __tests__/item-edit-brand-plus-gate.test.ts __tests__/hydrate-scoping.test.ts __tests__/schema-downgrade.test.ts __tests__/basket-correctness.test.ts __tests__/sync-recovery-copy.test.ts`

- [ ] **Step 1: Run the test files above.** Expected: all PASS.
- [ ] **Step 2: Type check.** `npx tsc --noEmit -p tsconfig.json`. Expected: only the baseline `App.tsx` error.
- [ ] **Step 3: Device check (manual, by the owner or with the iOS Simulator).**
  - On a Plus build, set an item to Cheaper with a brand and confirm the chip appears when a cheaper same-size brand is priced.
  - Long-press an item set to Fallback, choose "Out of stock", and pick the backup: the item is renamed and its note shows "Swapped from:".
  - On Android, confirm the long-press sheet shows Edit.
  - Without Plus, tapping a Smart Swap chip on the edit screen opens the paywall.

---

## Spec coverage

| Spec section | Task |
|---|---|
| §1 typed fields, sync note | T1, T4 (sync-manager compare) |
| §1 schema v7, encrypted `swap_backup`, unknown mode unset | T4 |
| §2 `findCheaperBrand` rules and $0.25 threshold | T2 (comparison is per store, see T2 intro) |
| §2 `suggestFallbacks` | T3 |
| §3 edit-screen control and backup field | T8 |
| §3 cheaper chip writes `Brand:` line | T7 |
| §3 out-of-stock sheet: Keep / OK / `Swapped from:` / clears backup | T5, T6 |
| §3 paywall feature line | T9 |
| §4 Plus gating (chip, action, edit control; settings kept on lapse) | T6, T7, T8 |
| §5 privacy (on-device, encrypted) | T4 |
| §6 tests | every task, T10 |
