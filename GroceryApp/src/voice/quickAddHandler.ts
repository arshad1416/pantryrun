/**
 * Voice / Smart-Home Quick-Add Handler.
 *
 * Handles items sent from:
 *   - Google Assistant Android App Actions (`actions.intent.CREATE_ITEM` -> `pantryrun://add?item=...`)
 *   - Google Home Routine / Shortcuts deep links (`pantryrun://add?item=milk+and+eggs&list=Weekly`)
 *   - Legacy `groceryapp://add?item=...` and `https://pantryrun.app/add?item=...`
 *
 * Every added item flows through `useGroceryStore.addItem()` -> encrypted
 * WatermelonDB + Yjs CRDT + WebSocket relay, so it automatically syncs to
 * every connected family device.
 */

import { parseVoiceText } from './nlp';
import type { ParsedItem } from './types';
import { inferCategory } from '../utils/inferCategory';

export interface QuickAddRequest {
  items: ParsedItem[];
  listName?: string;
}

export interface QuickAddResult {
  listId: string;
  listName: string;
  addedItems: string[];
  mergedItems: string[];
}

/**
 * Split a multi-item spoken phrase into individual item phrases.
 * Examples:
 *   "milk and 2 cartons of organic eggs" -> ["milk", "2 cartons of organic eggs"]
 *   "bread, butter, and bananas"         -> ["bread", "butter", "bananas"]
 */
export function splitSpokenItems(rawText: string): string[] {
  const cleaned = rawText
    .replace(/^(?:add|put|buy|get)\s+/i, '')
    .replace(/\s+(?:to|on)\s+(?:my\s+|the\s+)?(?:grocery|shopping)?\s*list$/i, '')
    .trim();
  if (!cleaned) return [];

  return cleaned
    .split(/\s*(?:,|;|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Parse a quick-add deep link URL (`pantryrun://add?item=...&list=...`).
 * Returns null if the URL is not a quick-add link or contains no item text.
 */
export function parseAddDeepLink(url: string): QuickAddRequest | null {
  try {
    const parsed = new URL(url);
    const isAddPath =
      parsed.host === 'add' ||
      parsed.pathname === '/add' ||
      parsed.pathname.startsWith('/add/');
    if (!isAddPath) return null;

    const rawItem =
      parsed.searchParams.get('item') ??
      parsed.searchParams.get('name') ??
      parsed.searchParams.get('q') ??
      '';
    const parts = splitSpokenItems(rawItem);
    if (parts.length === 0) return null;

    const items = parts
      .map((p) => parseVoiceText(p))
      .filter((p) => p.name.trim().length > 0);
    if (items.length === 0) return null;

    const listName = parsed.searchParams.get('list')?.trim() || undefined;
    return { items, listName };
  } catch {
    return null;
  }
}

/**
 * Execute a quick-add request against the family's active grocery list.
 * Merges quantity if an unchecked item with the same name already exists,
 * otherwise inserts a new item — both immediately sync over E2EE Yjs.
 */
export async function executeVoiceQuickAdd(
  request: QuickAddRequest,
): Promise<QuickAddResult | null> {
  if (request.items.length === 0) return null;

  const { useListStore } = await import('../state/useListStore');
  const { useGroceryStore } = await import('../state/useGroceryStore');
  const { useFamilyStore } = await import('../state/useFamilyStore');

  let listStore = useListStore.getState();
  let activeLists = Object.values(listStore.lists).filter((l) => !l.isDeleted);
  if (activeLists.length === 0) {
    await listStore.loadLists();
    listStore = useListStore.getState();
    activeLists = Object.values(listStore.lists).filter((l) => !l.isDeleted);
  }

  let target = request.listName
    ? activeLists.find((l) => l.name.toLowerCase() === request.listName!.toLowerCase())
    : undefined;

  if (!target) {
    activeLists.sort((a, b) => b.updatedAt - a.updatedAt);
    target = activeLists[0];
  }

  if (!target) {
    let familyId = '';
    try {
      const { getFamilyId } = await import('../identity/family');
      familyId = (await getFamilyId()) ?? '';
    } catch {
      // solo device
    }
    target = await useListStore.getState().createList(request.listName || 'Weekly Groceries', familyId);
  }

  await useGroceryStore.getState().loadItems(target.id);
  const allListItems = Object.values(useGroceryStore.getState().items).filter(
    (i) => i.listId === target!.id && !i.isDeleted,
  );
  const existingItems = allListItems.filter((i) => !i.isChecked);
  let nextSort =
    allListItems.length > 0 ? Math.max(...allListItems.map((i) => i.sortOrder)) + 1 : 1;
  const memberId = useFamilyStore.getState().activeMemberId ?? 'voice-assistant';

  const addedItems: string[] = [];
  const mergedItems: string[] = [];

  for (const parsed of request.items) {
    const cleanName = parsed.name.trim();
    if (!cleanName) continue;
    const qty = Number.isFinite(parsed.quantity) && parsed.quantity > 0 ? parsed.quantity : 1;
    const unit = parsed.unit || 'pcs';

    const match = existingItems.find(
      (i) => i.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );
    if (match) {
      await useGroceryStore.getState().updateItem(match.id, {
        quantity: (match.quantity || 1) + qty,
      });
      mergedItems.push(cleanName);
    } else {
      await useGroceryStore.getState().addItem({
        listId: target.id,
        familyId: target.familyId,
        name: cleanName,
        quantity: qty,
        unit,
        category: inferCategory(cleanName),
        isChecked: false,
        addedBy: memberId,
        sortOrder: nextSort++,
      });
      addedItems.push(cleanName);
    }
  }

  return {
    listId: target.id,
    listName: target.name,
    addedItems,
    mergedItems,
  };
}
