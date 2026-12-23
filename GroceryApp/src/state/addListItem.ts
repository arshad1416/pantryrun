/**
 * Adds one line to the end of a list on behalf of the active family member.
 * Shared by every place that adds an item, so they all agree on the family,
 * the order and who added it.
 */

import type { GroceryItem } from '../types';
import { useFamilyStore } from './useFamilyStore';
import { useGroceryStore } from './useGroceryStore';

type NewLine = Pick<GroceryItem, 'name' | 'quantity' | 'unit' | 'category'> &
  Partial<Pick<GroceryItem, 'notes' | 'imageUrl' | 'swapMode' | 'swapBackup'>>;

export function addListItem(listId: string, line: NewLine): Promise<GroceryItem> {
  const { items, addItem } = useGroceryStore.getState();
  const { activeMemberId, members } = useFamilyStore.getState();
  const onList = Object.values(items).filter((i) => i.listId === listId);
  return addItem({
    ...line,
    listId,
    familyId: onList[0]?.familyId ?? Object.values(members)[0]?.familyId ?? '',
    isChecked: false,
    addedBy: activeMemberId ?? 'unknown',
    sortOrder: onList.reduce((max, i) => Math.max(max, i.sortOrder), 0) + 1,
  });
}
