/**
 * Swap settings are edited like the other item fields: only dirty fields
 * are written back, so a family member's newer change is not overwritten.
 *
 * Run: npx jest __tests__/item-edit-swap-draft.test.ts
 */
import { describe, it, expect } from '@jest/globals';
import { dirtyItemChanges, canHydrateField, type EditableItemField } from '../src/utils/itemEditDraft';

const draft = {
  name: 'Greek yogurt', quantity: 1, unit: 'g', category: 'dairy', notes: undefined,
  swapMode: 'fallback' as const, swapBackup: 'Plain yogurt',
};

describe('swap fields in the edit draft', () => {
  it('writes swapMode and swapBackup only when dirty', () => {
    expect(dirtyItemChanges(draft, new Set<EditableItemField>(['name']))).toEqual({ name: 'Greek yogurt' });
    expect(dirtyItemChanges(draft, new Set<EditableItemField>(['swapMode', 'swapBackup'])))
      .toEqual({ swapMode: 'fallback', swapBackup: 'Plain yogurt' });
  });

  it('writes a cleared mode as undefined', () => {
    expect(dirtyItemChanges({ ...draft, swapMode: undefined }, new Set<EditableItemField>(['swapMode'])))
      .toEqual({ swapMode: undefined });
  });

  it('does not rehydrate a field the user is editing', () => {
    expect(canHydrateField('swapBackup', new Set<EditableItemField>(['swapBackup']))).toBe(false);
    expect(canHydrateField('swapMode', new Set<EditableItemField>())).toBe(true);
  });
});
