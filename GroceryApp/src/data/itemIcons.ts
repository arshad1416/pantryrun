/**
 * Item icons — which bundled picture (3D render) stands for a grocery item.
 *
 * To add a picture: drop the PNG in assets/item-icons/ and add ONE line to
 * ITEM_ICONS below, naming the catalog items (src/data/groceryCatalog.ts)
 * it stands for. Matching goes through the catalog, so aliases and
 * whole-word rules apply: "2% milk" is Milk, "coconut milk" is not.
 *
 * Pure apart from the require()d assets, so it is unit-testable.
 */

import type { ImageSourcePropType } from 'react-native';
import { findCatalogItem } from './groceryCatalog';

export interface ItemIconEntry {
  source: ImageSourcePropType;
  /** Catalog item names (lowercase) this picture stands for. */
  catalogNames: string[];
}

export const ITEM_ICONS = {
  apple: { source: require('../../assets/item-icons/apple.png'), catalogNames: ['apples'] },
  bread: { source: require('../../assets/item-icons/bread.png'), catalogNames: ['bread'] },
  eggs: { source: require('../../assets/item-icons/eggs.png'), catalogNames: ['eggs'] },
  milk: { source: require('../../assets/item-icons/milk.png'), catalogNames: ['milk'] },
  onion: { source: require('../../assets/item-icons/onion.png'), catalogNames: ['onions'] },
  'toilet-paper': {
    source: require('../../assets/item-icons/toilet-paper.png'),
    catalogNames: ['toilet paper'],
  },
} satisfies Record<string, ItemIconEntry>;

export type ItemIconKey = keyof typeof ITEM_ICONS;

const KEY_BY_CATALOG_NAME = new Map<string, ItemIconKey>(
  (Object.entries(ITEM_ICONS) as [ItemIconKey, ItemIconEntry][]).flatMap(([key, entry]) =>
    entry.catalogNames.map((n) => [n, key] as [string, ItemIconKey]),
  ),
);

/** The icon key for an item name, or null when no picture exists for it. */
export function iconKeyForItem(name: string): ItemIconKey | null {
  const catalogName = findCatalogItem(name)?.name.toLowerCase();
  return (catalogName && KEY_BY_CATALOG_NAME.get(catalogName)) || null;
}

/** The picture for an item name, or null (caller falls back to the emoji). */
export function iconSourceForItem(name: string): ImageSourcePropType | null {
  const key = iconKeyForItem(name);
  return key ? ITEM_ICONS[key].source : null;
}
