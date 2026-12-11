/**
 * Smart Brand Preference Learning is a PantryRun Plus feature, but the item
 * edit screen used to pass the learned preference map to brandSuggestions for
 * everyone — free users saw the household's learned brands. These pin that the
 * screen passes the learned map only when `isPlus`, while the free brand picker
 * and catalog brand suggestions stay available.
 */

import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { brandSuggestions } from '../src/pricing/item-brand';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

describe('ItemEditScreen gates learned brands on Plus', () => {
  const screen = read('src/screens/ItemEditScreen.tsx');

  it('reads isPlus from the entitlement module', () => {
    expect(screen).toContain("from '../config/entitlements'");
    expect(screen).toMatch(/const isPlus = useEntitlementStore\(\(s\) => s\.isPlus\);/);
  });

  it('passes the learned map only when isPlus, otherwise undefined', () => {
    expect(screen).toMatch(
      /brandSuggestions\(name, isPlus \? learnedBrands : undefined\)/,
    );
  });
});

describe('free users keep catalog brands, lose learned brands', () => {
  const learned = {
    milk: {
      acme: { brand: 'Acme', score: 5, count: 3, lastSeenAt: Date.now() },
    },
  };

  it('with no learned map a catalog item still returns catalog brands', () => {
    expect(brandSuggestions('Milk', undefined)).toContain('Neilson');
  });

  it('with no learned map a learned-only brand is absent', () => {
    expect(brandSuggestions('Milk', undefined)).not.toContain('Acme');
  });

  it('with a learned map the learned brand is included', () => {
    expect(brandSuggestions('Milk', learned)).toContain('Acme');
  });
});
