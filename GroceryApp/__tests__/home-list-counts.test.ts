/**
 * Home's cards read their counts while drawing, so Home has to draw again when
 * items change. It once said "Nothing on it yet" for a list just filled in.
 *
 * Run: npx jest __tests__/home-list-counts.test.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import { describe, it, expect } from '@jest/globals';

const read = (file: string) => fs.readFileSync(path.join(__dirname, '../src/screens', file), 'utf8');

describe('screens keep up with the data they show', () => {
  it('Home follows item changes while it is on screen', () => {
    const src = read('HomeScreen.tsx');
    expect(src).toContain('const isFocused = useIsFocused();');
    expect(src).toContain('useGroceryStore((s) => (isFocused ? s.items : null));');
  });

  it("the item menu opens the editor with the plan's current price", () => {
    const src = read('GroceryListScreen.tsx');
    const menu = src.slice(src.indexOf('const handleItemLongPress'), src.indexOf('const handleSettings'));
    expect(menu).toMatch(/\[[^\]]*plannedPrice[^\]]*\],\s*\);/);
  });
});
