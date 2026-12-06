/**
 * Item brand — the brand a person chose for one list item.
 *
 * Stored as a `Brand: <name>` line in the item's notes, so it is encrypted
 * and family-synced like the rest of the note with no schema change. The
 * intent parser (intent.ts) reads the same line and only accepts offers
 * whose product name carries the brand, unless the note also says
 * "any brand" / "subs ok".
 */

import { findCatalogItem } from '../data/groceryCatalog';
import { getPreferredBrands, type BrandPreferenceMap } from './brand-preferences';
import { BRAND_LINE_RE } from './intent';

export { BRAND_LINE_RE };

/** The chosen brand, or null when none is set. */
export function getItemBrand(notes: string | null | undefined): string | null {
  const m = (notes ?? '').match(BRAND_LINE_RE);
  const brand = m?.[1]?.trim();
  return brand ? brand : null;
}

/**
 * Notes with the brand line added, replaced, or (brand null/blank) removed.
 * Every other line of the note is kept as written.
 */
export function setItemBrand(notes: string | null | undefined, brand: string | null | undefined): string {
  const rest = (notes ?? '').split('\n').filter((l) => !/^[ \t]*brand[ \t]*:/i.test(l));
  const lines = rest.length === 1 && rest[0] === '' ? [] : rest;
  const clean = (brand ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (clean) lines.unshift(`Brand: ${clean}`);
  return lines.join('\n');
}

/**
 * Brands to offer for an item: the household's learned brands first, then
 * the catalog's common Canadian brands. De-duplicated, case-insensitive.
 */
export function brandSuggestions(itemName: string, learned?: BrandPreferenceMap): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (b: string) => {
    const key = b.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(b.trim());
  };
  for (const a of getPreferredBrands(learned, itemName)) add(a.brand);
  for (const b of findCatalogItem(itemName)?.brands ?? []) add(b);
  return out;
}
