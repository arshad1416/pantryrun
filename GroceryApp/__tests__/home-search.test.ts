/**
 * Home search finds lists by name and by the groceries inside them.
 */

import { formatItemMatches, searchLists } from '../src/utils/searchLists';
import type { GroceryItem, GroceryList } from '../src/types';

const list = (id: string, name: string) => ({ id, name, isDeleted: false } as GroceryList);
const item = (listId: string, name: string, extra: Partial<GroceryItem> = {}) =>
  ({ id: `${listId}-${name}`, listId, name, isDeleted: false, sortOrder: 0, ...extra } as GroceryItem);

const lists = [list('a', 'Weekly Shop'), list('b', 'Party'), list('c', 'Costco run')];
const items: Record<string, GroceryItem[]> = {
  a: [item('a', 'Milk', { sortOrder: 2 }), item('a', 'Oat milk', { sortOrder: 1 }), item('a', 'Bread')],
  b: [item('b', 'Chips'), item('b', 'Milk', { isDeleted: true })],
  c: [item('c', 'Toilet Paper')],
};
const itemsFor = (id: string) => items[id] ?? [];

describe('searchLists', () => {
  it('returns every list for an empty query', () => {
    expect(searchLists(lists, '  ', itemsFor).map((r) => r.list.id)).toEqual(['a', 'b', 'c']);
  });

  it('matches items inside lists, case-insensitively, ignoring deleted items', () => {
    const results = searchLists(lists, 'MILK', itemsFor);
    expect(results.map((r) => r.list.id)).toEqual(['a']);
    expect(results[0].itemMatches).toEqual(['Oat milk', 'Milk']);
  });

  it('still matches list names', () => {
    const results = searchLists(lists, 'party', itemsFor);
    expect(results.map((r) => r.list.id)).toEqual(['b']);
    expect(results[0].itemMatches).toEqual([]);
  });

  it('formats long match lists', () => {
    expect(formatItemMatches(['A', 'B'])).toBe('A, B');
    expect(formatItemMatches(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C +2 more');
  });
});
