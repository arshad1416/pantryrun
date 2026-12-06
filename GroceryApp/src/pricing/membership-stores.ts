/**
 * Membership stores — warehouse clubs that only sell to members.
 *
 * Their offers count in a plan only when the person has confirmed the
 * membership (Smart Route Optimizer checkboxes). Recognised by store ID or
 * name, since no price source flags membership itself.
 */

export interface MembershipStore {
  id: string;
  name: string;
  matches: RegExp;
}

export const MEMBERSHIP_STORES: MembershipStore[] = [
  { id: 'costco', name: 'Costco', matches: /\bcostco\b/i },
  { id: 'sams-club', name: "Sam's Club", matches: /\bsam[’']?s[\s-]*club\b/i },
  { id: 'bjs', name: "BJ's Wholesale", matches: /\bbj[’']?s\b/i },
];

/** The membership a store requires (e.g. 'costco'), or undefined. */
export function membershipRequiredFor(storeId?: string, storeName?: string): string | undefined {
  const text = `${storeId ?? ''} ${storeName ?? ''}`.replace(/[-_]+/g, ' ');
  return MEMBERSHIP_STORES.find((m) => m.matches.test(text))?.id;
}

/**
 * Membership stores to ask about: always Costco, plus any other membership
 * store among the stores that have prices.
 */
export function membershipStoresFor(stores: { storeId: string; storeName: string }[]): MembershipStore[] {
  const present = new Set(stores.map((s) => membershipRequiredFor(s.storeId, s.storeName)).filter(Boolean));
  return MEMBERSHIP_STORES.filter((m) => m.id === 'costco' || present.has(m.id));
}
