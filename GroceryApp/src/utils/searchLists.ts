/**
 * Search across lists: a list matches when its name or any of its items
 * matches the query. Pure, so Home's search can be tested without a store.
 */

import type { GroceryItem, GroceryList } from '../types';

export interface ListSearchResult {
  list: GroceryList;
  /** Names of matching (non-deleted) items in this list, in list order. */
  itemMatches: string[];
}

export function searchLists(
  lists: GroceryList[],
  query: string,
  itemsFor: (listId: string) => GroceryItem[],
): ListSearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return lists.map((list) => ({ list, itemMatches: [] }));
  const results: ListSearchResult[] = [];
  for (const list of lists) {
    const itemMatches = itemsFor(list.id)
      .filter((i) => i && !i.isDeleted && typeof i.name === 'string' && i.name.toLowerCase().includes(q))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((i) => i.name);
    if (list.name.toLowerCase().includes(q) || itemMatches.length > 0) results.push({ list, itemMatches });
  }
  return results;
}

/** "Milk, 2% Milk, Oat Milk +2 more" */
export function formatItemMatches(names: string[], max = 3): string {
  const shown = names.slice(0, max).join(', ');
  return names.length > max ? `${shown} +${names.length - max} more` : shown;
}
