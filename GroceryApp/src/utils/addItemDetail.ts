/**
 * The Add item detail step (mockup s3): size chips, a quantity, a brand and
 * an aisle for one item before it goes on the list.
 *
 * No new item fields. A list line still has one quantity + unit (what
 * pricing reads as "how much to buy"), so "2 × 4 L" is saved as 8 L, and the
 * brand goes in the notes as a `Brand:` line (item-brand.ts), which the
 * intent parser already honours.
 */

import { findCatalogItem } from '../data/groceryCatalog';
import { setItemBrand } from '../pricing/item-brand';
import { findCandidateRows, parseScrapedAt, shelfPackage, type ShelfPriceRow } from '../pricing/live-prices';
import { usualAmount } from './freshWeight';
import { inferCategory } from './inferCategory';

/** Units a pack size is measured in; only these get size chips. */
const MEASURE_UNITS = new Set(['l', 'ml', 'g', 'kg', 'lb']);

export function isMeasureUnit(unit: string | null | undefined): boolean {
  return MEASURE_UNITS.has((unit ?? '').trim().toLowerCase());
}

/** Units compared without case: catalog "ml"/"L", the shelf feed "ml"/"L". */
function sameUnit(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** 0.5 → "0.5", 2 → "2", 0.333 → "0.33". */
export function formatAmount(n: number): string {
  return String(Math.round(n * 100) / 100);
}

export function sizeLabel(quantity: number, unit: string): string {
  return `${formatAmount(quantity)} ${unit}`;
}

export interface AddItemDraft {
  name: string;
  category: string;
  /** Pack size, when the item is sold by a measure (Milk 2 L). Null for count/pack items. */
  size: number | null;
  /** Size unit when `size` is set, otherwise the counting unit (pcs, pack, can…). */
  unit: string;
  /** Packs when there is a size; otherwise the amount in `unit`. */
  count: number;
  brand: string | null;
}

/**
 * The detail step's starting point for an item, from whatever the person
 * already gave (typed amount, voice, a quick-add chip) or the catalog.
 */
export function initialDraft(
  name: string,
  given?: { quantity?: number; unit?: string; category?: string; brand?: string | null },
): AddItemDraft {
  const trimmed = name.trim();
  const entry = findCatalogItem(trimmed);
  const usual = entry ? usualAmount(entry) : { quantity: 1, unit: 'pcs' };
  const unit = (given?.unit ?? '').trim() || usual.unit;
  const qty = given?.quantity && given.quantity > 0 ? given.quantity : usual.quantity;
  const category = given?.category ?? entry?.category ?? inferCategory(trimmed);
  const brand = given?.brand?.trim() ? given.brand.trim() : null;
  if (isMeasureUnit(unit)) {
    return { name: trimmed, category, size: qty, unit, count: 1, brand };
  }
  return { name: trimmed, category, size: null, unit, count: Math.max(1, qty), brand };
}

/**
 * Size chips: half, the usual size and double (Milk 2 L → 1 L, 2 L, 4 L),
 * plus the chosen size if it is none of those. Empty for count/pack items.
 */
export function sizeOptions(draft: Pick<AddItemDraft, 'name' | 'size' | 'unit'>): number[] {
  if (draft.size === null || !isMeasureUnit(draft.unit)) return [];
  const entry = findCatalogItem(draft.name);
  const unit = draft.unit.trim().toLowerCase();
  const weighed = unit === 'lb' || unit === 'kg' ? entry?.byWeight?.[unit] : undefined;
  const base = weighed ?? (entry && sameUnit(entry.unit, draft.unit) ? entry.quantity : draft.size);
  const round = (n: number) => Math.round(n * 100) / 100;
  const out = [round(base / 2), round(base), round(base * 2)];
  if (!out.some((s) => s === round(draft.size!))) out.push(round(draft.size));
  return [...new Set(out)].filter((s) => s > 0).sort((a, b) => a - b);
}

/** Packs or amount, stepped by one and never below one. */
export function stepCount(count: number, delta: 1 | -1): number {
  const next = Math.round((count + delta) * 100) / 100;
  return next < 1 ? 1 : next;
}

/** The list line the draft becomes. */
export function draftToItem(draft: AddItemDraft, notes?: string | null): {
  name: string;
  category: string;
  quantity: number;
  unit: string;
  notes: string | undefined;
} {
  const quantity = draft.size !== null
    ? Math.round(draft.size * draft.count * 1000) / 1000
    : draft.count;
  const withBrand = setItemBrand(notes ?? '', draft.brand);
  return {
    name: draft.name,
    category: draft.category,
    quantity,
    unit: draft.unit,
    notes: withBrand.trim() ? withBrand : undefined,
  };
}

// ─── Price hint ─────────────────────────────────────────────────────────────

function rowPrice(row: ShelfPriceRow): number | null {
  const sale = row.is_on_sale && row.sale_price && row.sale_price > 0 ? row.sale_price : null;
  const p = sale ?? row.price_real;
  return typeof p === 'number' && Number.isFinite(p) && p > 0 ? p : null;
}

/**
 * "Usually $6.49 – $7.29 near you": the lowest and highest shelf price for
 * this item among rows already on the phone, for the chosen size (and brand,
 * when one is picked and stocked). Null when nothing matches; a size that
 * no store lists gets no hint rather than another size's price.
 */
export function priceHint(
  draft: Pick<AddItemDraft, 'name' | 'size' | 'unit' | 'brand'>,
  rows: ShelfPriceRow[] | null | undefined,
): { low: number; high: number } | null {
  if (!rows || rows.length === 0 || !draft.name.trim()) return null;
  let matches = findCandidateRows(
    draft.name,
    rows,
    (r) => r.name_clean || r.name,
    rowPrice,
    (r) => parseScrapedAt(r.scraped_at),
  );
  if (draft.size !== null) {
    matches = matches.filter((r) => {
      const pack = shelfPackage(r);
      return !!pack && sameUnit(pack.unit, draft.unit) && Math.abs(pack.packageSize - draft.size!) < 1e-6;
    });
  }
  if (draft.brand) {
    const b = draft.brand.toLowerCase();
    const branded = matches.filter((r) => (r.brand ?? '').toLowerCase() === b || (r.name ?? '').toLowerCase().includes(b));
    if (branded.length > 0) matches = branded;
  }
  const prices = matches.map(rowPrice).filter((p): p is number => p !== null);
  if (prices.length === 0) return null;
  return { low: Math.min(...prices), high: Math.max(...prices) };
}

export function formatPriceHint(hint: { low: number; high: number }): string {
  const f = (n: number) => `$${n.toFixed(2)}`;
  return hint.low === hint.high ? `Usually ${f(hint.low)} near you` : `Usually ${f(hint.low)} – ${f(hint.high)} near you`;
}

/** "dairy" → "Dairy". */
export function aisleLabel(category: string): string {
  return category ? category.charAt(0).toUpperCase() + category.slice(1) : 'Other';
}
