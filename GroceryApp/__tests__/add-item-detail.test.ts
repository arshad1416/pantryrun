/**
 * The Add item detail step (mockup s3): size chips, qty, brand, aisle and
 * the "Usually $X – $Y near you" hint.
 *
 * Run: npx jest __tests__/add-item-detail.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import {
  draftToItem,
  formatPriceHint,
  initialDraft,
  priceHint,
  sizeOptions,
  stepCount,
} from '../src/utils/addItemDetail';
import { getItemBrand } from '../src/pricing/item-brand';
import type { ShelfPriceRow } from '../src/pricing/live-prices';

function shelf(name: string, price: number, extra: Partial<ShelfPriceRow> = {}): ShelfPriceRow {
  return {
    store_id: 'nofrills',
    store_name: 'No Frills',
    name,
    price: `$${price}`,
    price_real: price,
    scraped_at: '2026-12-06T10:00:00Z',
    ...extra,
  };
}

describe('initialDraft', () => {
  it('starts Milk at the catalog size with one carton', () => {
    const d = initialDraft('Milk');
    expect(d).toMatchObject({ name: 'Milk', category: 'dairy', size: 2, unit: 'L', count: 1, brand: null });
  });

  it('keeps a typed amount as the size for measured items', () => {
    expect(initialDraft('Milk', { quantity: 4, unit: 'L' })).toMatchObject({ size: 4, count: 1 });
  });

  it('uses the amount as the count for counted items, with no size', () => {
    expect(initialDraft('Avocados', { quantity: 3, unit: 'pcs' })).toMatchObject({ size: null, unit: 'pcs', count: 3 });
  });

  it('takes the aisle from the item, not a default', () => {
    expect(initialDraft('Toilet Paper').category).toBe('other');
    expect(initialDraft('Bananas').category).toBe('produce');
  });
});

describe('sizeOptions', () => {
  it('offers half, the usual size and double: 1 L, 2 L, 4 L for milk', () => {
    expect(sizeOptions(initialDraft('Milk'))).toEqual([1, 2, 4]);
  });

  it('includes a typed size that is not on the ladder', () => {
    expect(sizeOptions(initialDraft('Milk', { quantity: 3, unit: 'L' }))).toEqual([1, 2, 3, 4]);
  });

  it('has no size chips for counted or packed items', () => {
    expect(sizeOptions(initialDraft('Avocados'))).toEqual([]);
    expect(sizeOptions(initialDraft('Strawberries'))).toEqual([]);
  });
});

describe('stepCount', () => {
  it('never goes below one', () => {
    expect(stepCount(1, -1)).toBe(1);
    expect(stepCount(2, -1)).toBe(1);
    expect(stepCount(1, 1)).toBe(2);
  });
});

describe('draftToItem', () => {
  it('saves two 4 L cartons as 8 L', () => {
    const d = { ...initialDraft('Milk'), size: 4, count: 2 };
    expect(draftToItem(d)).toMatchObject({ quantity: 8, unit: 'L', notes: undefined });
  });

  it('saves the brand as a Brand line in the notes', () => {
    const d = { ...initialDraft('Milk'), brand: 'Natrel' };
    const line = draftToItem(d);
    expect(getItemBrand(line.notes)).toBe('Natrel');
  });

  it('keeps a changed aisle', () => {
    const d = { ...initialDraft('Milk'), category: 'beverages' };
    expect(draftToItem(d).category).toBe('beverages');
  });

  it('saves counted items as the count', () => {
    const d = { ...initialDraft('Avocados'), count: 5 };
    expect(draftToItem(d)).toMatchObject({ quantity: 5, unit: 'pcs' });
  });
});

describe('priceHint', () => {
  const rows = [
    shelf('Natrel 2% Milk 4 L', 7.29, { brand: 'Natrel' }),
    shelf('Neilson 2% Milk 4 L', 6.49, { brand: 'Neilson', store_id: 'zehrs', store_name: 'Zehrs' }),
    shelf('Neilson 2% Milk 2 L', 4.99, { brand: 'Neilson' }),
    shelf('Chocolate Milk 4 L', 3.0),
  ];

  it('is hidden when no prices are on the phone', () => {
    expect(priceHint(initialDraft('Milk'), null)).toBeNull();
    expect(priceHint(initialDraft('Milk'), [])).toBeNull();
  });

  it('gives the range for the chosen size only', () => {
    const hint = priceHint({ ...initialDraft('Milk'), size: 4 }, rows);
    expect(hint).toEqual({ low: 6.49, high: 7.29 });
    expect(formatPriceHint(hint!)).toBe('Usually $6.49 – $7.29 near you');
  });

  it('is hidden for a size no store lists, rather than showing another size', () => {
    expect(priceHint({ ...initialDraft('Milk'), size: 1 }, rows)).toBeNull();
  });

  it('narrows to the picked brand when that brand is stocked', () => {
    expect(priceHint({ ...initialDraft('Milk'), size: 4, brand: 'Natrel' }, rows)).toEqual({ low: 7.29, high: 7.29 });
  });

  it('says one price when low and high match', () => {
    expect(formatPriceHint({ low: 7.29, high: 7.29 })).toBe('Usually $7.29 near you');
  });
});
