/**
 * Structured StopHop scraper columns (Dec 2026 scraper release) and the
 * fallbacks for rows written before it: sold-by-weight goods, package size
 * from the `unit` column, flyer price text, non-grocery flyer merchants and
 * product codes.
 */

import { jest, describe, it, expect } from '@jest/globals';

jest.mock('../src/config/settings', () => ({ getSettings: () => ({}) }));
jest.mock('../src/identity/enroll', () => ({ getRelayToken: async () => 'relay-token-abc' }));

import {
  flyerDealToPriceResult,
  packageFromUnitField,
  shelfPackage,
  shelfPriceToPriceResult,
  type FlyerDealRow,
  type ShelfPriceRow,
  type Snapshot,
} from '../src/pricing/live-prices';
import { analyzeBasket } from '../src/pricing/basket';

const NOW = Date.now();
const sqliteUtc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const snapOf = <T,>(rows: T[]): Snapshot<T> => ({ fsa: 'L0R', rows, fetchedAt: NOW, loadedAt: NOW });

function shelf(over: Partial<ShelfPriceRow>): ShelfPriceRow {
  return {
    store_id: 'nofrills', store_name: 'No Frills', name: 'Item', price: '1.00', price_real: 1,
    unit: 'each', unit_price_real: null, is_on_sale: 0, sale_price: null, was_price: null,
    scraped_at: sqliteUtc(NOW - 6 * 60 * 60 * 1000), ...over,
  };
}
function deal(over: Partial<FlyerDealRow>): FlyerDealRow {
  return { merchant: 'Food Basics', name: 'Item', price: '1.00', price_real: 1, image_url: null, valid_to: '2099-01-01', ...over };
}
const shelfPr = (over: Partial<ShelfPriceRow>) => shelfPriceToPriceResult(shelf(over), snapOf([]), NOW)!;
const flyerPr = (over: Partial<FlyerDealRow>) => flyerDealToPriceResult(deal(over), snapOf([]));

describe('shelf rows sold by weight', () => {
  it('reads "each" with a $/kg unit price as a per-kg rate (rows before the release)', () => {
    const pr = shelfPr({ name: 'Yellow Onions', price: '0.97', price_real: 0.97, unit: 'each', unit_price: '$4.39/kg', unit_price_real: 4.39 });
    expect(pr).toMatchObject({ price: 4.39, unit: 'kg', pricingBasis: 'measure' });
    expect(pr.packageSize).toBeUndefined();
  });

  it('turns a per-100 g rate into per-kg', () => {
    expect(shelfPr({ name: 'Chicken Breast', unit: 'each', unit_price: '$1.32/100g' })).toMatchObject({ price: 13.2, unit: 'kg' });
  });

  it('uses the structured pricing_basis and unit_rate first', () => {
    const pr = shelfPr({ name: 'Gala Apples', unit: 'each', unit_price: '$9.99/kg', pricing_basis: 'weight', unit_rate: 4.39, unit_rate_unit: 'kg' });
    expect(pr).toMatchObject({ price: 4.39, unit: 'kg', pricingBasis: 'measure' });
  });

  it('a single item sold each stays a package', () => {
    const pr = shelfPr({ name: 'English Cucumber', unit: 'each', unit_price: '$1.49/ea' });
    expect(pr).toMatchObject({ pricingBasis: 'package', unit: 'pkg' });
  });

  it('prices "3 lb onions" from the per-kg rate', () => {
    const offer = shelfPr({ name: 'Yellow Onions', price: '0.97', price_real: 0.97, unit: 'each', unit_price: '$4.39/kg' });
    const analysis = analyzeBasket(
      [{ id: 'o', name: 'onions', quantity: 3, unit: 'lb' }],
      { 'no-frills': { o: offer } },
      { now: NOW },
    );
    const line = analysis.items[0].options[0];
    expect(line?.purchase?.costCents).toBeGreaterThan(550);
    expect(line?.purchase?.costCents).toBeLessThan(650);
  });
});

describe('shelf package size', () => {
  it('reads the total from the unit column instead of multiplying a pack count', () => {
    expect(shelfPackage(shelf({ name: 'Medium Ground Beef, 2 Pack, 900 g', unit: '900 g' }))).toEqual({ packageSize: 900, unit: 'g' });
    expect(shelfPr({ name: 'Pizza Pops 8ct, 760 g', unit: '760 g' })).toMatchObject({ packageSize: 760, unit: 'g' });
  });

  it('parses the unit column shapes the scraper writes', () => {
    expect(packageFromUnitField('454 g')).toEqual({ packageSize: 454, unit: 'g' });
    expect(packageFromUnitField('2 l')).toEqual({ packageSize: 2, unit: 'L' });
    expect(packageFromUnitField('1.36 kg')).toEqual({ packageSize: 1.36, unit: 'kg' });
    expect(packageFromUnitField('5x48.0 g')).toEqual({ packageSize: 240, unit: 'g' });
    expect(packageFromUnitField('12 ct')).toEqual({ packageSize: 12, unit: 'each' });
    expect(packageFromUnitField('3x98.0 ea')).toEqual({ packageSize: 3, unit: 'each' });
    expect(packageFromUnitField('each')).toBeNull();
    expect(packageFromUnitField('')).toBeNull();
  });

  it('prefers the structured package_size', () => {
    expect(shelfPr({ name: 'Neilson 2% Milk', unit: 'each', package_size: 2000, package_unit: 'ml', pricing_basis: 'package' }))
      .toMatchObject({ packageSize: 2000, unit: 'ml', pricingBasis: 'package' });
  });

  it('matches the rows the scraper writes (Hamilton No Frills, Dec 2026)', () => {
    expect(shelfPr({ name: 'Paper Towels 3=6 Rolls, 3x98.0 ea', price: '8.00', price_real: 8, unit: '3x98.0 ea', pricing_basis: 'each', package_size: 294, package_unit: 'each', pack_count: 3, per_unit_size: 98, unit_rate: 8, unit_rate_unit: 'ea' }))
      .toMatchObject({ packageSize: 3, unit: 'each', pricingBasis: 'package' });
    expect(shelfPr({ name: 'Medium Ground Beef, 2 Pack, 900 g', price: '15.50', price_real: 15.5, unit: '900 g', pricing_basis: 'package', package_size: 900, package_unit: 'g', pack_count: 2, per_unit_size: 450, unit_rate: 1.72, unit_rate_unit: '100g' }))
      .toMatchObject({ price: 15.5, packageSize: 900, unit: 'g', pricingBasis: 'package' });
    expect(shelfPr({ name: 'Yellow Onion', price: '1.23', price_real: 1.23, unit: 'each', pricing_basis: 'weight', unit_rate: 4.39, unit_rate_unit: 'kg', avg_item_weight_g: 280 }))
      .toMatchObject({ price: 4.39, unit: 'kg', pricingBasis: 'measure' });
    expect(flyerPr({ merchant: 'No Frills', name: 'FLAMINGO TURKEYS, 3-9 kg', price: '1.44', price_real: 1.44, pre_price_text: 'only', post_price_text: 'lb', pricing_basis: 'weight' }))
      .toMatchObject({ price: 1.44, unit: 'lb', pricingBasis: 'measure' });
    expect(flyerPr({ merchant: 'Metro', name: 'IRRESISTIBLE HUMMUS AND DIPS', price: '7.0', price_real: 7, pre_price_text: '2 for', pricing_basis: 'multi' })!.multiBuy)
      .toEqual({ groupSize: 2, groupPrice: 7, requiresFullGroup: false });
  });

  it('falls back to the product name', () => {
    expect(shelfPr({ name: 'Lactantia Milk 2 L', unit: 'each' })).toMatchObject({ packageSize: 2, unit: 'L' });
  });
});

describe('flyer price text', () => {
  it('"2/" before the price is a multi-buy', () => {
    const pr = flyerPr({ name: 'Campbell’s Soup 284 mL', price: '5', price_real: 5, pre_price_text: '2/' })!;
    expect(pr.price).toBeCloseTo(2.5);
    expect(pr.multiBuy).toEqual({ groupSize: 2, groupPrice: 5, requiresFullGroup: false });
  });

  it('"/lb" after the price is a per-lb rate', () => {
    expect(flyerPr({ name: 'BANANA', price: '0.79', price_real: 0.79, post_price_text: '/lb' })).toMatchObject({ price: 0.79, unit: 'lb', pricingBasis: 'measure' });
    expect(flyerPr({ name: 'BANANA', price: '0.79', price_real: 0.79, post_price_text: 'lb' })).toMatchObject({ unit: 'lb' });
  });

  it('"/100 g" becomes a per-kg rate', () => {
    expect(flyerPr({ name: 'Icing Sugar', price: '0.72', price_real: 0.72, post_price_text: '/100 g' })).toMatchObject({ price: 7.2, unit: 'kg', pricingBasis: 'measure' });
  });

  it('size comes from the description when the name has none', () => {
    expect(flyerPr({ name: 'Heinz Ketchup', price: '3.99', price_real: 3.99, description: '750 mL, selected varieties' })).toMatchObject({ packageSize: 750, unit: 'ml' });
  });

  it('original_price fills in the regular price', () => {
    expect(flyerPr({ name: 'Cheddar 400 g', price: '4.99', price_real: 4.99, original_price: 7.49 })!.saleInfo)
      .toMatchObject({ salePrice: 4.99, regularPrice: 7.49, savingsPercent: 33 });
  });
});

describe('non-grocery flyer merchants', () => {
  it('drops restaurants', () => {
    expect(flyerPr({ merchant: 'Subway', name: 'Footlong' })).toBeNull();
  });

  it('keeps no-price deal rows ("30% OFF") out of costing', () => {
    expect(flyerPr({ name: 'McCormick Gourmet Spices', price: '', price_real: null, sale_story: '25% off', pricing_basis: 'percent_off' })).toBeNull();
  });

  it('uses the merchant category when the scraper sends one', () => {
    expect(flyerPr({ merchant: 'Some Fashion', merchant_category: 'Apparel', name: 'Sweater' })).toBeNull();
    expect(flyerPr({ merchant: 'FreshCo', merchant_category: 'Groceries', name: 'Milk 2 L' })).not.toBeNull();
    expect(flyerPr({ merchant: 'FreshCo', name: 'Milk 2 L' })).not.toBeNull();
  });
});
