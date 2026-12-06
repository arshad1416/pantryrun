/**
 * Redesign step 1 — Lists / Shop / Family tabs and the Add bar.
 *
 * Static source checks (same approach as turso-gated-off.test.ts) plus the
 * pure helper that picks which list the Shop tab opens.
 *
 * Run: npx jest __tests__/redesign-tabs.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { pickShopList } from '../src/navigation/pickShopList';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

describe('BottomTabBar', () => {
  const src = read('src/components/BottomTabBar.tsx');

  it('defines Lists, Shop and Family tabs', () => {
    expect(src).toMatch(/label: 'Lists'/);
    expect(src).toMatch(/label: 'Shop'/);
    expect(src).toMatch(/label: 'Family'/);
  });

  it('no longer has Account, Scan or Home tabs', () => {
    expect(src).not.toMatch(/label: 'Account'/);
    expect(src).not.toMatch(/label: 'Scan'/);
    expect(src).not.toMatch(/label: 'Home'/);
  });

  it('keeps the Deals tab gated off', () => {
    expect(src).toContain('DEALS_TAB_ENABLED = false');
  });
});

describe('GroceryListScreen', () => {
  const src = read('src/screens/GroceryListScreen.tsx');

  it('replaced the floating + button with the AddBar', () => {
    expect(src).not.toContain('styles.fab');
    expect(src).toContain('<AddBar');
  });

  it('renders the StopOptimizer from a single place', () => {
    expect(src.match(/<StopOptimizer/g)?.length).toBe(1);
  });
});

describe('HomeScreen', () => {
  const src = read('src/screens/HomeScreen.tsx');

  it('keeps the barcode scanner reachable from the header', () => {
    expect(src).toContain('BarcodeScannerScreen');
    expect(src).toContain('Scan a barcode');
  });
});

describe('pickShopList', () => {
  const mk = (id: string, updatedAt: number, isDeleted = false) => ({ id, updatedAt, isDeleted });

  it('returns the most recently updated non-deleted list', () => {
    const lists = { a: mk('a', 10), b: mk('b', 30), c: mk('c', 20) };
    expect(pickShopList(lists)?.id).toBe('b');
  });

  it('skips deleted lists', () => {
    expect(pickShopList([mk('a', 10), mk('b', 99, true)])?.id).toBe('a');
  });

  it('returns undefined when there are no usable lists', () => {
    expect(pickShopList({})).toBeUndefined();
    expect(pickShopList([mk('a', 1, true)])).toBeUndefined();
  });
});
