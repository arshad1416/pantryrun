/**
 * Quick add: turns what someone typed or dictated into list lines, and
 * suggests catalog items while they type.
 */

import { findCatalogItem, GROCERY_CATALOG, type CatalogItem } from '../data/groceryCatalog';
import { parseVoiceText } from '../voice/nlp';
import { inferCategory } from './inferCategory';

export interface QuickLine {
  name: string;
  quantity: number;
  unit: string;
  category: string;
  notes?: string;
}

/** A catalog item as a list line, in the amount stores sell it in. */
export function catalogLine(item: CatalogItem): QuickLine {
  return { name: item.name, quantity: item.quantity, unit: item.unit, category: item.category };
}

/** One phrase ("2 dozen eggs", "milk") as a list line, or null when nothing is named. */
function phraseToLine(phrase: string): QuickLine | null {
  const parsed = parseVoiceText(phrase);
  const name = parsed.name.trim();
  if (!/[\p{L}\p{N}]/u.test(name)) return null;
  const catalog = findCatalogItem(name);
  // No amount given: use how the item is usually sold, so it can be priced.
  const usual = catalog && parsed.unit === '' && parsed.quantity === 1;
  return {
    name,
    quantity: usual ? catalog.quantity : parsed.quantity,
    unit: usual ? catalog.unit : parsed.unit,
    category: catalog?.category ?? inferCategory(name),
    ...(parsed.notes ? { notes: parsed.notes } : {}),
  };
}

/** Flavours and products whose own name has an "and" the catalog doesn't know about. */
const ONE_THING =
  /\b(salt (and|&) vinegar|sour cream (and|&) onion|cookies (and|&) cream|pork (and|&) beans|oil (and|&) vinegar|arm (and|&) hammer|head (and|&) shoulders)\b/i;

/**
 * "milk, eggs and bread" → three phrases. Commas and new lines always
 * separate. "and" separates only when both sides are groceries we know and
 * the whole is not one item ("mac and cheese", "salt and vinegar chips").
 */
function splitPhrases(text: string): string[] {
  return text
    .split(/[,;\n]+/)
    .flatMap((part) => {
      if (ONE_THING.test(part)) return [part.trim()];
      const pieces = part.trim().split(/\s+and\s+/i).map((p) => p.trim()).filter(Boolean);
      if (pieces.length < 2) return [part.trim()];
      const items = pieces.map((p) => findCatalogItem(p));
      const whole = findCatalogItem(part);
      const oneItem = !!whole && !items.includes(whole);
      return !oneItem && items.every(Boolean) && new Set(items).size === items.length ? pieces : [part.trim()];
    })
    // "milk, and bread"
    .map((p) => p.replace(/^and\s+/i, ''))
    .filter(Boolean);
}

export function parseQuickAdd(text: string): QuickLine[] {
  return splitPhrases(text).map(phraseToLine).filter((l): l is QuickLine => l !== null);
}

/**
 * Catalog items for the text typed so far: the item itself, names that start with it, then
 * names or other names with a word that starts with it.
 */
export function suggestItems(text: string, limit = 6): CatalogItem[] {
  // Suggest for the item being typed, not the ones before the last comma.
  const last = text.split(/[,;\n]/).pop() ?? '';
  const query = last.toLowerCase().replace(/^[\d./\s]+/, '').trim();
  if (!query) return [];
  const rank = (item: CatalogItem): number => {
    const name = item.name.toLowerCase();
    if (name === query || item.aliases.includes(query)) return 0; // "egg": Eggs before Eggplant
    if (name.startsWith(query)) return 1;
    if (name.includes(` ${query}`)) return 2;
    if (item.aliases.some((a) => a.startsWith(query) || a.includes(` ${query}`))) return 3;
    return -1;
  };
  return GROCERY_CATALOG.map((item) => ({ item, r: rank(item) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r)
    .slice(0, limit)
    .map(({ item }) => item);
}

/** What most people buy first; offered on an empty list. */
export const STARTER_ITEMS: CatalogItem[] = ['Milk', 'Eggs', 'Bread', 'Bananas', 'Chicken Breast', 'Coffee']
  .map(findCatalogItem)
  .filter((i): i is CatalogItem => i !== null);
