/**
 * Which list the Shop tab opens: the most recently updated list that has not
 * been deleted. Returns undefined when there is no such list.
 */

export interface ShopListCandidate {
  id: string;
  isDeleted: boolean;
  updatedAt: number;
}

export function pickShopList<T extends ShopListCandidate>(
  lists: readonly T[] | Record<string, T>,
): T | undefined {
  const all: readonly T[] = Array.isArray(lists) ? lists : Object.values(lists);
  let best: T | undefined;
  for (const list of all) {
    if (list.isDeleted) continue;
    if (!best || list.updatedAt > best.updatedAt) best = list;
  }
  return best;
}
