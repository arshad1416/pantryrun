/**
 * Grocery catalog: icons, aisles and default units for common items.
 * Regression cover for Larissa's feedback (Toilet Paper shown as olives,
 * Milk in Produce and in "pcs").
 */

import { GROCERY_CATALOG, findCatalogItem } from '../src/data/groceryCatalog';
import { emojiForItem } from '../src/pricing/emoji-map';
import { inferCategory } from '../src/utils/inferCategory';
import { parseRequirement } from '../src/pricing/quantity';
import { BUILT_IN_CATEGORIES } from '../src/types';

describe('grocery catalog', () => {
  it('shows toilet paper as toilet paper, never olives', () => {
    expect(emojiForItem('Toilet Paper')).toBe('🧻');
    expect(emojiForItem('toilet paper 12 rolls')).toBe('🧻');
    expect(inferCategory('Toilet Paper')).toBe('other');
  });

  it('keeps olive oil as olive oil', () => {
    expect(emojiForItem('Olive Oil')).toBe('🫒');
    expect(inferCategory('Olive Oil')).toBe('pantry');
  });

  it('puts milk in dairy, sold in litres', () => {
    expect(inferCategory('Milk')).toBe('dairy');
    expect(inferCategory('2% milk')).toBe('dairy');
    expect(findCatalogItem('Milk')).toMatchObject({ unit: 'L', quantity: 4 });
  });

  it('sells onions by the 3 lb bag', () => {
    expect(findCatalogItem('Onions')).toMatchObject({ category: 'produce', unit: 'lb', quantity: 3 });
    expect(findCatalogItem('onion')?.name).toBe('Onions');
  });

  it('prefers the most specific phrase', () => {
    expect(inferCategory('Coconut Milk')).not.toBe('dairy');
    expect(inferCategory('Almond Milk')).not.toBe('dairy');
    expect(inferCategory('Peanut Butter')).toBe('pantry');
    expect(inferCategory('Ice Cream')).toBe('frozen');
    expect(findCatalogItem('Pineapple')?.name).toBe('Pineapple');
    expect(findCatalogItem('Ground Beef')?.name).toBe('Ground Beef');
  });

  it('matches whole words only', () => {
    expect(findCatalogItem('Toilet')).toBeNull();
    expect(emojiForItem('xyz123')).toBe('');
    expect(findCatalogItem('popcorn')?.name).toBe('Popcorn');
  });

  it('uses units the pricing engine understands and built-in categories', () => {
    for (const item of GROCERY_CATALOG) {
      expect(parseRequirement(item.quantity, item.unit)).toMatchObject({ ok: true });
      expect(BUILT_IN_CATEGORIES).toContain(item.category);
      expect(item.emoji).not.toBe('');
    }
  });
});
