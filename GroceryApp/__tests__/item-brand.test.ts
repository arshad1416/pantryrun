/**
 * Item brand choice: stored as a "Brand: X" note line, enforced on matching.
 */

import { brandSuggestions, getItemBrand, setItemBrand } from '../src/pricing/item-brand';
import { checkVariant, parseItemIntent } from '../src/pricing/intent';

describe('item brand', () => {
  it('round-trips the brand line and keeps other notes', () => {
    const withBrand = setItemBrand('lactose free\nget 2', 'Neilson');
    expect(getItemBrand(withBrand)).toBe('Neilson');
    expect(withBrand).toContain('lactose free');
    expect(withBrand).toContain('get 2');

    const replaced = setItemBrand(withBrand, 'Natrel');
    expect(getItemBrand(replaced)).toBe('Natrel');
    expect(replaced.match(/brand:/gi)).toHaveLength(1);

    const removed = setItemBrand(replaced, null);
    expect(getItemBrand(removed)).toBeNull();
    expect(removed).toBe('lactose free\nget 2');
    expect(setItemBrand('', 'Neilson')).toBe('Brand: Neilson');
    expect(setItemBrand('Brand: Neilson', '')).toBe('');
  });

  it('requires the chosen brand in the matched product', () => {
    const intent = parseItemIntent({ name: 'Milk', notes: 'Brand: Neilson' });
    expect(intent.requiredTokens).toContain('neilson');
    expect(checkVariant(intent, 'Neilson 2% Milk 4 L')).toBe('match');
    expect(checkVariant(intent, 'Natrel Milk 4 L')).toBe('mismatch');
  });

  it('drops the brand requirement when any brand is fine', () => {
    const intent = parseItemIntent({ name: 'Milk', notes: 'Brand: Neilson\nany brand' });
    expect(intent.requiredTokens).not.toContain('neilson');
  });

  it('suggests common Canadian brands and learned ones first', () => {
    expect(brandSuggestions('Milk')).toContain('Neilson');
    const learned = { milk: { lactantia: { brand: 'Lactantia', score: 5, count: 3, lastSeenAt: Date.now() } } };
    const list = brandSuggestions('Milk', learned);
    expect(list[0]).toBe('Lactantia');
    expect(list.filter((b) => b.toLowerCase() === 'lactantia')).toHaveLength(1);
    expect(brandSuggestions('Bananas')).toEqual([]);
  });
});
