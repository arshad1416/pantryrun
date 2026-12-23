import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { findCatalogItem, GROCERY_CATALOG } from '../src/data/groceryCatalog';
import { initialDraft, sizeOptions } from '../src/utils/addItemDetail';
import { usualAmount, unitChoices } from '../src/utils/freshWeight';
import { catalogLine, parseQuickAdd } from '../src/utils/quickAdd';

const mockSettings: { weightUnit?: 'lb' | 'kg' } = {};
jest.mock('../src/config/settings', () => ({ getSettings: () => mockSettings }));

const item = (name: string) => findCatalogItem(name)!;

beforeEach(() => {
  delete mockSettings.weightUnit;
});

describe('fresh food by weight', () => {
  it('uses pounds for produce and meat until kilograms are chosen', () => {
    expect(catalogLine(item('Bananas'))).toMatchObject({ quantity: 2, unit: 'lb' });
    expect(catalogLine(item('Chicken Breast'))).toMatchObject({ quantity: 2, unit: 'lb' });
    mockSettings.weightUnit = 'kg';
    expect(catalogLine(item('Bananas'))).toMatchObject({ quantity: 1, unit: 'kg' });
    expect(parseQuickAdd('ground beef')[0]).toMatchObject({ quantity: 0.5, unit: 'kg' });
    expect(initialDraft('potatoes')).toMatchObject({ size: 2, unit: 'kg' });
  });

  it('leaves packaged food and typed amounts alone', () => {
    mockSettings.weightUnit = 'lb';
    expect(catalogLine(item('Rice'))).toMatchObject({ quantity: 2, unit: 'kg' });
    expect(catalogLine(item('Bacon'))).toMatchObject({ quantity: 375, unit: 'g' });
    expect(parseQuickAdd('2 kg chicken breast')[0]).toMatchObject({ quantity: 2, unit: 'kg' });
  });

  it('offers sizes in the unit the item already has', () => {
    expect(sizeOptions({ name: 'Bananas', size: 1, unit: 'kg' })).toEqual([0.5, 1, 2]);
    expect(sizeOptions({ name: 'Bananas', size: 2, unit: 'lb' })).toEqual([1, 2, 4]);
  });

  it('has a sensible amount in both units for every weighed item', () => {
    const weighed = GROCERY_CATALOG.filter((i) => i.byWeight);
    expect(weighed.length).toBeGreaterThan(20);
    for (const i of weighed) {
      const kgInLb = usualAmount(i, 'kg').quantity * 2.2046;
      const ratio = kgInLb / usualAmount(i, 'lb').quantity;
      expect({ name: i.name, close: ratio > 0.7 && ratio < 1.15 }).toEqual({ name: i.name, close: true });
    }
    // Nothing fresh is left with a loose unit of its own.
    const loose = GROCERY_CATALOG.filter((i) => i.unit === 'lb' && !i.byWeight);
    expect(loose).toEqual([]);
  });

  it("lists the person's own weight unit first and keeps an unusual one", () => {
    expect(unitChoices('pcs', 'kg').slice(0, 2)).toEqual(['pcs', 'kg']);
    expect(unitChoices('pcs', 'lb').slice(0, 2)).toEqual(['pcs', 'lb']);
    expect(unitChoices('carton', 'lb')[0]).toBe('carton');
  });
});
