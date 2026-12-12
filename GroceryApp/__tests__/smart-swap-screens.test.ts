/**
 * Smart Swap screen wiring (source-text checks, the repo's convention for
 * screens): out-of-stock flow, cheaper chip, edit-screen control, Plus gates.
 *
 * Run: npx jest __tests__/smart-swap-screens.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

describe('out of stock (GroceryListScreen)', () => {
  const screen = read('src/screens/GroceryListScreen.tsx');
  const handler = screen.slice(
    screen.indexOf('const handleItemLongPress = useCallback('),
    screen.indexOf('const handleClaim = useCallback('),
  );

  it('uses the in-app dialog, which shows every button on Android', () => {
    expect(screen).toContain("import { Alert } from '../components/dialog/dialogStore';");
  });

  it('offers "Out of stock" only to Plus users on fallback items', () => {
    expect(handler).toMatch(/const outOfStock = isPlus && current && allowsFallback\(current\.swapMode\)/);
    expect(handler).toContain("text: 'Out of stock'");
    expect(handler).toContain('...outOfStock,');
    expect(handler).toMatch(/\[deleteItem, navigation, listId, isPlus, openOutOfStock\]/);
  });

  it('lists suggestions with Keep, or says no backup was set with OK', () => {
    expect(screen).toContain('suggestFallbacks(current)');
    expect(screen).toContain("{ text: 'Keep', style: 'cancel' as const }");
    expect(screen).toContain("[{ text: 'OK', style: 'cancel' }]");
    expect(screen).toContain('No backup was set for this item.');
  });

  it('applies a substitute by renaming, recording the original and clearing the backup', () => {
    expect(screen).toMatch(
      /updateItem\(id, \{\s*name: substitute,\s*notes: withSwappedFrom\(current\.notes, current\.name\),\s*swapBackup: undefined,\s*\}\)/,
    );
  });
});
