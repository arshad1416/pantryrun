import { describe, it, expect } from '@jest/globals';
import { iconKeyForItem, iconSourceForItem, ITEM_ICONS } from '../src/data/itemIcons';

describe('iconKeyForItem', () => {
  it.each([
    ['milk', 'milk'],
    ['Milk', 'milk'],
    ['2% milk', 'milk'],
    ['eggs large', 'eggs'],
    ['egg', 'eggs'],
    ['bread', 'bread'],
    ['onions', 'onion'],
    ['apples', 'apple'],
    ['toilet paper 12 rolls', 'toilet-paper'],
  ])('%s -> %s', (name, key) => {
    expect(iconKeyForItem(name)).toBe(key);
  });

  it('does not borrow a picture for look-alike items', () => {
    expect(iconKeyForItem('coconut milk')).toBeNull();
    expect(iconKeyForItem('pineapple')).toBeNull();
    expect(iconKeyForItem('paper towels')).toBeNull();
  });

  it('returns null for unknown or empty names so callers fall back to the emoji', () => {
    expect(iconKeyForItem('dragon fruit surprise')).toBeNull();
    expect(iconKeyForItem('')).toBeNull();
    expect(iconSourceForItem('dragon fruit surprise')).toBeNull();
  });

  it('every table entry resolves to a source', () => {
    for (const key of Object.keys(ITEM_ICONS) as (keyof typeof ITEM_ICONS)[]) {
      expect(ITEM_ICONS[key].source).toBeDefined();
      expect(iconSourceForItem(ITEM_ICONS[key].catalogNames[0])).toBe(ITEM_ICONS[key].source);
    }
  });
});
