import type { GroceryItem } from '../types';

export type EditableItemField = 'name' | 'quantity' | 'unit' | 'category' | 'notes' | 'swapMode' | 'swapBackup';
export type ItemDraft = Pick<GroceryItem, EditableItemField>;

export function canHydrateField(field: EditableItemField, dirty: ReadonlySet<EditableItemField>): boolean {
  return !dirty.has(field);
}

/** Do not write untouched fields back over newer family-sync changes. */
export function dirtyItemChanges(draft: ItemDraft, dirty: ReadonlySet<EditableItemField>): Partial<ItemDraft> {
  const changes: Partial<ItemDraft> = {};
  for (const field of dirty) Object.assign(changes, { [field]: draft[field] });
  return changes;
}

/** A vanished/deleted edit target must never become a new-item request. */
export function requireEditTarget(item: GroceryItem | undefined, listId: string): GroceryItem {
  if (!item || item.isDeleted || item.listId !== listId) {
    throw new Error('This item is no longer available. Go back to the list and refresh.');
  }
  return item;
}

/** State renders are asynchronous: synchronously reject duplicate submits. */
export function createSubmitGate() {
  let pending = false;
  return {
    get pending() { return pending; },
    begin() { if (pending) return false; pending = true; return true; },
    end() { pending = false; },
  };
}

export function stepItemQuantity(quantity: number, delta: 1 | -1): number {
  const current = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
  // Weights below one (0.5 kg) stay put on "Less" instead of jumping up to 1.
  const next = Math.max(Math.min(current, 1), current + delta);
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(next * 1000) / 1000);
}

/** A typed amount such as "2", "1.5" or "1,5"; null while it isn't one yet. */
export function parseTypedQuantity(text: string): number | null {
  const typed = text.trim().replace(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(typed)) return null;
  const amount = Math.round(Number(typed) * 1000) / 1000;
  return amount > 0 && amount <= Number.MAX_SAFE_INTEGER ? amount : null;
}
