/**
 * Smart Swap screen wiring (source-text checks, the repo's convention for
 * screens): out-of-stock flow, cheaper chip, edit-screen control, Plus gates.
 *
 * Run: npx jest __tests__/smart-swap-screens.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { PLUS_FEATURES, PLUS_PAYWALL_COPY } from '../src/config/entitlements';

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
    expect(handler).toMatch(/\[handleSwipeDelete, navigation, listId, isPlus, openOutOfStock, plannedPrice\]/);
  });

  it('lists suggestions with Keep, or says no backup was set with OK', () => {
    expect(screen).toContain('suggestFallbacks(current)');
    expect(screen).toContain("{ text: 'Keep', style: 'cancel' as const, onPress: wrapTrackedPress('list.swapDismiss'");
    expect(screen).toContain("[{ text: 'OK', style: 'cancel' }]");
    expect(screen).toContain('No backup was set for this item.');
  });

  it('applies a substitute by renaming, recording the original and clearing the backup', () => {
    expect(screen).toMatch(
      /updateItem\(id, \{\s*name: substitute,\s*notes: withSwappedFrom\(setItemBrand\(current\.notes, null\) \|\| undefined, current\.name\),\s*swapBackup: undefined,\s*\}\)/,
    );
  });
});

describe('cheaper chip', () => {
  const row = read('src/components/ItemRow.tsx');
  const screen = read('src/screens/GroceryListScreen.tsx');

  it('ItemRow takes the suggestion and a tap handler', () => {
    expect(row).toContain('cheaperSwap?: CheaperBrand | null;');
    expect(row).toContain('onSwapBrand?: (id: string, brand: string) => void;');
    expect(row).toMatch(/onPress=\{\(\) => onSwapBrand\(item\.id, cheaperSwap\.brand\)\}/);
    expect(row).toMatch(/Swap: \{cheaperSwap\.brand\} · save \{formatCents\(/);
  });

  it('the list computes suggestions only for Plus users', () => {
    expect(screen).toMatch(/const cheaperSwaps = useMemo\(/);
    expect(screen).toMatch(/if \(!isPlus\) \{\s*cheaperSwapCache\.current = out;\s*return out;/);
    expect(screen).toContain('findCheaperBrand(item, {');
  });

  it('compares only at the planned store and offer, and shows no chip without a plan line', () => {
    expect(screen).toContain('const line = getItemLine(item.id);');
    expect(screen).toMatch(/if \(!line\) continue;/);
    expect(screen).toContain('storeId: line.storeId,');
    expect(screen).toContain('plannedOffer: line.offer,');
  });

  it('chip has a larger touch target and a hint', () => {
    expect(row).toContain('hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}');
    expect(row).toContain("accessibilityHint=\"Sets this item's brand for the whole family\"");
  });

  it('a tap writes the brand line through the normal item update', () => {
    expect(screen).toMatch(/notes: setItemBrand\(current\.notes, brand\) \|\| undefined/);
    expect(screen).toContain('cheaperSwap={cheaperSwaps[item.id]}');
    expect(screen).toContain('onSwapBrand={handleSwapBrand}');
  });
});

describe('ItemEditScreen Smart Swap section', () => {
  const screen = read('src/screens/ItemEditScreen.tsx');

  it('offers Off / Cheaper / Fallback / Both', () => {
    for (const label of ["label: 'Off'", "label: 'Cheaper'", "label: 'Backup'", "label: 'Both'"]) {
      expect(screen).toContain(label);
    }
  });

  it('opens the paywall instead of changing the mode without Plus', () => {
    expect(screen).toMatch(/if \(!isPlus\) \{\s*setShowPaywall\(true\);\s*return;\s*\}/);
    expect(screen).toContain('<PlusPaywall visible={showPaywall} onClose={() => setShowPaywall(false)} />');
  });

  it('shows the backup field only for fallback modes, for Plus users', () => {
    expect(screen).toMatch(/isPlus && allowsFallback\(swapMode\) \?/);
    expect(screen).toContain('accessibilityLabel="Backup if out of stock"');
  });

  it('saves the swap fields with the rest of the item', () => {
    expect(screen).toContain("swapMode, swapBackup: swapBackup.trim() || undefined");
    expect(screen).toContain("canHydrateField('swapMode', dirty)");
    expect(screen).toContain("canHydrateField('swapBackup', dirty)");
  });
});

describe('paywall lists Smart Swap', () => {
  it('is a Plus feature', () => {
    expect(PLUS_FEATURES.some((f) => f.startsWith('Smart Swap'))).toBe(true);
    expect(PLUS_PAYWALL_COPY).toContain('Smart Swap');
  });
});
