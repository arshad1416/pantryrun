/**
 * Voice / Smart-Home Quick-Add Handler.
 *
 * Handles items sent from:
 *   - Google Assistant Android App Actions (`actions.intent.CREATE_ITEM` -> `pantryrun://add?item=...`)
 *   - Voice-assistant Routine / Shortcuts deep links (`pantryrun://add?item=milk+and+eggs&list=Weekly`)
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

export const MAX_ITEMS_PER_REQUEST = 20;
export const MAX_ITEM_NAME_LEN = 120;
export const MAX_LIST_NAME_LEN = 80;
export const MAX_VOICE_ITEM_QUANTITY = 9999;
const MAX_DEEP_LINK_LEN = 4096;
const DEEP_LINK_DEDUPE_WINDOW_MS = 3000;

const ALLOWED_HTTPS_HOSTS = new Set(['pantryrun.app', 'www.pantryrun.app']);
const ALLOWED_CUSTOM_SCHEMES = new Set(['pantryrun:', 'groceryapp:']);

const COMPOUND_AND_PLACEHOLDER = '\uE000';
const COMPOUND_AND_PATTERNS: RegExp[] = [
  /\b(mac(?:aroni)?)\s+and\s+(cheese)\b/gi,
  /\b(half)\s+and\s+(half)\b/gi,
  /\b(salt)\s+and\s+(pepper)\b/gi,
  /\b(peanut\s+butter)\s+and\s+(jelly|jam)\b/gi,
  /\b(chips)\s+and\s+(salsa|dip)\b/gi,
  /\b(bread)\s+and\s+(butter)\b/gi,
  /\b(arm)\s+and\s+(hammer)\b/gi,
  /\b(franks|pork)\s+and\s+(beans)\b/gi,
  /\b(surf)\s+and\s+(turf)\b/gi,
  /\b(sweet)\s+and\s+(sour)\b/gi,
  /\b(oil)\s+and\s+(vinegar)\b/gi,
  /\b(cookies|peaches|strawberries)\s+and\s+(cream)\b/gi,
  /\b(ham)\s+and\s+(cheese)\b/gi,
  /\b(fish)\s+and\s+(chips)\b/gi,
  /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+and\s+(a\s+half|one\s+half)\b/gi,
];

function stripControlChars(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function clampVoiceQuantity(q: number): number {
  if (!Number.isFinite(q) || q <= 0) return 1;
  return Math.min(MAX_VOICE_ITEM_QUANTITY, +q.toFixed(3));
}

/**
 * Split a multi-item spoken phrase into individual item phrases while
 * preserving common compound grocery names ("mac and cheese", "half and half",
 * "one and a half litres of milk").
 * Examples:
 *   "milk and 2 cartons of organic eggs" -> ["milk", "2 cartons of organic eggs"]
 *   "bread, butter, and bananas"         -> ["bread", "butter", "bananas"]
 */
export function splitSpokenItems(rawText: string): string[] {
  if (typeof rawText !== 'string') return [];
  let cleaned = stripControlChars(rawText)
    .slice(0, MAX_DEEP_LINK_LEN)
    .replace(/^(?:add|put|buy|get)\s+/i, '')
    .replace(/\s+(?:to|on|onto|in)\s+(?:my\s+|the\s+|our\s+)?(?:grocery|shopping)?\s*list$/i, '')
    .trim();
  if (!cleaned) return [];

  // Temporarily protect "and" inside known compound grocery items & quantities.
  for (const pattern of COMPOUND_AND_PATTERNS) {
    cleaned = cleaned.replace(pattern, `$1 ${COMPOUND_AND_PLACEHOLDER} $2`);
  }

  return cleaned
    .split(/\s*(?:,|;|\band\b)\s*/i)
    .map((part) => part.replace(new RegExp(COMPOUND_AND_PLACEHOLDER, 'g'), 'and').trim())
    .filter((part) => part.length > 0)
    .slice(0, MAX_ITEMS_PER_REQUEST);
}

/**
 * Parse a quick-add deep link URL (`pantryrun://add?item=...&list=...`).
 * Restricts parsing to PantryRun custom schemes (`pantryrun://`, `groceryapp://`)
 * and verified `https://pantryrun.app/add` universal links.
 * Returns null if the URL is not a valid quick-add link or contains no item text.
 */
export function parseAddDeepLink(url: string): QuickAddRequest | null {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_DEEP_LINK_LEN) {
    return null;
  }
  try {
    const parsed = new URL(url);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();

    let isAllowed = false;
    if (ALLOWED_CUSTOM_SCHEMES.has(protocol)) {
      isAllowed =
        host === 'add' ||
        parsed.pathname === '/add' ||
        parsed.pathname.startsWith('/add/');
    } else if (protocol === 'https:') {
      isAllowed =
        ALLOWED_HTTPS_HOSTS.has(host) &&
        (parsed.pathname === '/add' || parsed.pathname.startsWith('/add/'));
    }
    if (!isAllowed) return null;

    const rawItem =
      parsed.searchParams.get('item') ??
      parsed.searchParams.get('name') ??
      parsed.searchParams.get('q') ??
      '';
    const parts = splitSpokenItems(rawItem);
    if (parts.length === 0) return null;

    const items: ParsedItem[] = [];
    for (const part of parts) {
      const parsedItem = parseVoiceText(part);
      const cleanName = stripControlChars(parsedItem.name).slice(0, MAX_ITEM_NAME_LEN);
      if (!cleanName) continue;
      items.push({
        ...parsedItem,
        name: cleanName,
        quantity: clampVoiceQuantity(parsedItem.quantity),
      });
    }
    if (items.length === 0) return null;

    const rawListName = parsed.searchParams.get('list');
    const cleanedListName = rawListName
      ? stripControlChars(rawListName).slice(0, MAX_LIST_NAME_LEN)
      : '';
    return { items, listName: cleanedListName || undefined };
  } catch {
    return null;
  }
}

// Cold-start + event-listener dedupe: Android frequently delivers the same
// initial deep-link URL to both `Linking.getInitialURL()` and the `url` listener.
let lastHandledUrl = '';
let lastHandledAt = 0;

export function shouldProcessAddDeepLink(url: string, now: number = Date.now()): boolean {
  if (typeof url !== 'string' || !url) return false;
  const safeNow = Number.isFinite(now) ? now : Date.now();
  if (url === lastHandledUrl && safeNow - lastHandledAt >= 0 && safeNow - lastHandledAt < DEEP_LINK_DEDUPE_WINDOW_MS) {
    return false;
  }
  lastHandledUrl = url;
  lastHandledAt = safeNow;
  return true;
}

export function resetAddDeepLinkDedupeForTests(): void {
  lastHandledUrl = '';
  lastHandledAt = 0;
}

// Serialize concurrent quick-add executions so back-to-back voice links never
// race on `loadItems`, `sortOrder`, or duplicate merges.
let executionTail: Promise<unknown> = Promise.resolve();

/**
 * Execute a quick-add request against the family's active grocery list.
 * Aggregates duplicate items within the same spoken request and merges quantity
 * if an unchecked item with the same name already exists — both immediately sync
 * over E2EE Yjs.
 */
export function executeVoiceQuickAdd(
  request: QuickAddRequest,
): Promise<QuickAddResult | null> {
  const run = executionTail.then(
    () => executeVoiceQuickAddSerialized(request),
    () => executeVoiceQuickAddSerialized(request),
  );
  executionTail = run.catch(() => undefined);
  return run;
}

async function executeVoiceQuickAddSerialized(
  request: QuickAddRequest,
): Promise<QuickAddResult | null> {
  if (!request || !Array.isArray(request.items) || request.items.length === 0) return null;

  // Aggregate intra-batch duplicates (e.g. "milk and 2 milk" -> single qty 3)
  // before touching stores so no duplicate rows or lost updates can happen.
  const aggregated = new Map<string, { name: string; quantity: number; unit: string }>();
  for (const parsed of request.items.slice(0, MAX_ITEMS_PER_REQUEST)) {
    const cleanName = stripControlChars(String(parsed?.name ?? '')).slice(0, MAX_ITEM_NAME_LEN);
    if (!cleanName) continue;
    const qty = clampVoiceQuantity(parsed.quantity);
    const unit = stripControlChars(String(parsed.unit ?? '')).slice(0, 24) || 'pcs';
    const key = cleanName.toLowerCase();
    const prev = aggregated.get(key);
    if (prev) {
      prev.quantity = clampVoiceQuantity(prev.quantity + qty);
    } else {
      aggregated.set(key, { name: cleanName, quantity: qty, unit });
    }
  }
  if (aggregated.size === 0) return null;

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

  const cleanedListName = request.listName
    ? stripControlChars(request.listName).slice(0, MAX_LIST_NAME_LEN)
    : undefined;

  let target = cleanedListName
    ? activeLists.find((l) => l.name.toLowerCase() === cleanedListName.toLowerCase())
    : undefined;

  if (!target) {
    activeLists.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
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
    target = await useListStore.getState().createList(cleanedListName || 'Weekly Groceries', familyId);
  }

  await useGroceryStore.getState().loadItems(target.id);
  const allListItems = Object.values(useGroceryStore.getState().items).filter(
    (i) => i.listId === target!.id && !i.isDeleted,
  );
  const existingByName = new Map<string, { id: string; quantity: number }>();
  for (const i of allListItems) {
    if (i.isChecked) continue;
    const key = (typeof i.name === 'string' ? i.name : '').trim().toLowerCase();
    if (key && !existingByName.has(key)) {
      const baseQty = Number.isFinite(i.quantity) && i.quantity > 0 ? i.quantity : 1;
      existingByName.set(key, { id: i.id, quantity: baseQty });
    }
  }

  const finiteOrders = allListItems
    .map((i) => i.sortOrder)
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  let nextSort = finiteOrders.length > 0 ? Math.max(...finiteOrders) + 1 : 1;
  const memberId = useFamilyStore.getState().activeMemberId ?? 'voice-assistant';

  const addedItems: string[] = [];
  const mergedItems: string[] = [];

  for (const [key, item] of aggregated.entries()) {
    const match = existingByName.get(key);
    if (match) {
      const mergedQty = clampVoiceQuantity(match.quantity + item.quantity);
      match.quantity = mergedQty;
      await useGroceryStore.getState().updateItem(match.id, {
        quantity: mergedQty,
      });
      mergedItems.push(item.name);
    } else {
      await useGroceryStore.getState().addItem({
        listId: target.id,
        familyId: target.familyId,
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        category: inferCategory(item.name),
        isChecked: false,
        addedBy: memberId,
        sortOrder: nextSort++,
      });
      addedItems.push(item.name);
    }
  }

  return {
    listId: target.id,
    listName: target.name,
    addedItems,
    mergedItems,
  };
}
