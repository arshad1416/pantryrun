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
import { canonicalize, extractKeywords, HARD_ATTRIBUTES } from './intent';
import { getItemBrand, setItemBrand } from './item-brand';
import { getPreferredBrands, normalizeBrandName, type BrandPreferenceMap } from './brand-preferences';
import { findCatalogItem, GROCERY_CATALOG, type CatalogItem } from '../data/groceryCatalog';
import { allowsCheaper, allowsFallback } from './swap-mode';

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
  /** Compare only at this store (the store the trip plan buys the item at). */
  storeId?: string;
  /**
   * The offer the trip plan buys. When the current brand is only learned (no
   * Brand line), a swap is suggested only if this offer carries that brand.
   */
  plannedOffer?: PriceResult;
}

function asList(o: Offers | undefined): PriceResult[] {
  if (!o) return [];
  return Array.isArray(o) ? o : [o];
}

/** Brand keys (from normalizeBrandName) that name the same brand. Local to Smart Swap. */
const BRAND_ALIASES: Record<string, string> = {
  pc: "president's choice",
};

function canonicalKey(key: string): string {
  return BRAND_ALIASES[key] ?? key;
}

/** Same brand family: equal after aliasing, or one is the other plus a sub-line ("lactantia purfiltre"). */
function sameBrandFamily(a: string, b: string): boolean {
  const x = canonicalKey(a);
  const y = canonicalKey(b);
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
}

/** Same rule as matchPreferredBrand: explicit brand, or the brand phrase in the title (aliases included). */
function offerCarriesBrand(pr: PriceResult, brandKey: string): boolean {
  const canon = canonicalKey(brandKey);
  const keys = [brandKey, ...Object.keys(BRAND_ALIASES).filter((k) => BRAND_ALIASES[k] === canon), canon];
  const explicit = normalizeBrandName(pr.brand)?.key;
  if (explicit && keys.includes(explicit)) return true;
  const title = ` ${(pr.matchedName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  return keys.some((k) => {
    const phrase = k.replace(/[^a-z0-9]+/g, ' ').trim();
    return phrase.length >= 2 && title.includes(` ${phrase} `);
  });
}

function hardAttributes(pr: PriceResult): string {
  return [...new Set(extractKeywords(pr.matchedName ?? '').filter((t) => HARD_ATTRIBUTES.has(t)))]
    .sort()
    .join(',');
}

/** Brands the item is commonly sold under: catalog brands plus learned ones. */
function knownBrands(item: SwapItem, prefs: BrandPreferenceMap | undefined, now?: number): string[] {
  return [
    ...(findCatalogItem(item.name)?.brands ?? []),
    ...getPreferredBrands(prefs, item.name, now).map((a) => a.brand),
  ];
}

/** The offer's brand: its brand field, else a known brand named in its title. */
function brandOf(pr: PriceResult, known: string[]): { key: string; display: string } | null {
  const explicit = normalizeBrandName(pr.brand);
  if (explicit) return explicit;
  for (const raw of known) {
    const b = normalizeBrandName(raw);
    if (b && offerCarriesBrand(pr, b.key)) return b;
  }
  return null;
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
 * or null. Compares within a store (ctx.storeId, else every store); returns the largest saving.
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
  // A learned brand the plan is not actually buying is not the current brand.
  if (!getItemBrand(item.notes) && ctx.plannedOffer && !offerCarriesBrand(ctx.plannedOffer, currentKey)) return null;
  const known = knownBrands(item, ctx.brandPreferences, plan.now);

  const asWritten = { name: item.name, notes: item.notes };
  // Without the Brand line, so other brands are not rejected for lacking it.
  const unbranded = { name: item.name, notes: setItemBrand(item.notes, null) || undefined };

  let best: CheaperBrand | null = null;
  let bestCents = 0;

  for (const [storeId, byItem] of Object.entries(ctx.perStorePrices)) {
    if (ctx.storeId !== undefined && storeId !== ctx.storeId) continue;
    const offers = asList(byItem[item.id]).filter((pr) => !pr.isDemo);

    const currentBest = cheapest(
      offers.filter((pr) => pr.packageSize != null && offerCarriesBrand(pr, currentKey) && assessOffer(pr, asWritten, plan).eligible),
      item,
    );
    if (!currentBest || currentBest.offer.packageSize == null) continue;
    const attrs = hardAttributes(currentBest.offer);

    const candidate = cheapest(
      offers.filter((pr) => {
        const key = brandOf(pr, known)?.key;
        return key !== undefined
          && !sameBrandFamily(key, currentKey)
          && !offerCarriesBrand(pr, currentKey)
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
      brand: brandOf(candidate.offer, known)!.display,
      storeId,
      storeName: candidate.offer.source.storeName || storeId,
      offer: candidate.offer,
      cost: candidate.cents / 100,
      saving: savingCents / 100,
    };
  }
  return best;
}

// ─── Out-of-stock substitutes ───────────────────────────────────────────────

/** Most catalog suggestions offered when the family named no backup. */
export const MAX_APP_FALLBACKS = 3;

export interface FallbackSuggestion {
  name: string;
  /** 'family' = the backup someone typed; 'app' = picked from the catalog. */
  source: 'family' | 'app';
}

/**
 * Extra tokens a fallback must keep when the item has them, beyond
 * HARD_ATTRIBUTES (which also drives price matching, so it is left alone).
 * "organic" is an intent.ts stop word, so extractKeywords drops it; these are
 * read from the name with the same canonicalisation and stemming instead.
 */
const FALLBACK_REQUIRED_TOKENS: ReadonlySet<string> = new Set(['organic']);

/** Name tokens including stop words, canonicalised and stemmed like extractKeywords. */
function requiredTokensIn(name: string): string[] {
  return canonicalize(name)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => FALLBACK_REQUIRED_TOKENS.has(t));
}

/**
 * Substitutes for an out-of-stock item set to `fallback` / `both`: the
 * family's backup if there is one, else up to MAX_APP_FALLBACKS catalog
 * items in the same category with the same head noun that keep the item's
 * hard attributes and "organic" ("Organic bananas" never falls back to plain
 * "Bananas"; plain "Bananas" may still be offered "Organic Bananas"). Never
 * guesses across aisles.
 */
export function suggestFallbacks(
  item: Pick<GroceryItem, 'name' | 'category' | 'swapMode' | 'swapBackup'>,
  catalog: readonly CatalogItem[] = GROCERY_CATALOG,
): FallbackSuggestion[] {
  if (!allowsFallback(item.swapMode)) return [];

  const backup = item.swapBackup?.trim();
  if (backup) return [{ name: backup, source: 'family' }];

  const itemWords = extractKeywords(item.name);
  if (itemWords.length === 0) return [];
  const head = itemWords[itemWords.length - 1];
  const hard = itemWords.filter((w) => HARD_ATTRIBUTES.has(w));
  const required = requiredTokensIn(item.name);
  const own = item.name.trim().toLowerCase();

  return catalog
    .filter((c) => {
      if (c.category !== item.category || c.name.trim().toLowerCase() === own) return false;
      const words = extractKeywords(c.name);
      if (words[words.length - 1] !== head || !hard.every((h) => words.includes(h))) return false;
      // Same kind of product (head noun) that keeps every hard attribute and "organic".
      const candidateTokens = requiredTokensIn(c.name);
      return required.every((t) => candidateTokens.includes(t));
    })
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
