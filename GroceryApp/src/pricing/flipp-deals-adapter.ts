/**
 * FlippDealsAdapter — this week's flyer deals for the user's region.
 *
 * Source: the operator's flyer scraper (flippscrape.py → Turso flipp_deals),
 * served by the relay at GET /api/prices/deals?fsa= (see live-prices.ts).
 * The app never reads Turso itself.
 *
 * The region's deals are downloaded once per refresh interval and matched
 * to list items on the device. Merchant names ("No Frills") become store
 * IDs ("no-frills"). Every result is a sale with the flyer's own window.
 * President's Choice flyer deals are offered at every Loblaw-owned store
 * in the region, not as a store of their own, and only as a fallback when
 * that store's own flyer has nothing for the item.
 */

import type { PriceAdapter } from './adapter';
import type { PriceResult } from './types';
import { getSettings } from '../config/settings';
import {
  findCandidateRows,
  flyerDealToPriceResult,
  flyerOfferEnded,
  isLoblawBanner,
  isPresidentsChoiceFlyer,
  loadFlyerDeals,
  normalizeFsa,
  storeIdFromName,
  type FlyerDealRow,
  type Snapshot,
} from './live-prices';

function userFsa(): string | null {
  return normalizeFsa(getSettings().flippFsa);
}

function priceOf(row: FlyerDealRow): number | null {
  return row.price_real ?? (parseFloat(row.price) || null);
}

/** Newer flyers first when the same product is listed twice. */
function timeOf(row: FlyerDealRow): number {
  return Date.parse(row.valid_from ?? '') || Date.parse(row.valid_to) || 0;
}

export class FlippDealsAdapter implements PriceAdapter {
  id = 'flipp-deals';
  name = 'Flyer Deals';
  tier = 'flyer' as const;

  /** Needs a relay; the relay answers 503 until its operator configures prices. */
  isAvailable(): boolean {
    return !!getSettings().relayUrl;
  }

  private async dealsFor(storeId: string): Promise<{
    rows: FlyerDealRow[];
    snap: Snapshot<FlyerDealRow>;
    storeName: string | null;
    loblaw: boolean;
  } | null> {
    const snap = await loadFlyerDeals(userFsa());
    if (!snap) return null;
    const now = Date.now();
    const loblaw = isLoblawBanner(storeId);
    const own = snap.rows.filter((r) => storeIdFromName(r.merchant) === storeId);
    const rows = snap.rows.filter((r) => !flyerOfferEnded(r, now)
      && (storeIdFromName(r.merchant) === storeId || (loblaw && isPresidentsChoiceFlyer(r.merchant))));
    return { rows, snap, storeName: own[0]?.merchant ?? null, loblaw };
  }

  async getPrice(itemName: string, storeId: string): Promise<PriceResult | null> {
    return (await this.getCandidates([itemName], storeId)).get(itemName)?.[0] ?? null;
  }

  async getPrices(items: string[], storeId: string): Promise<Map<string, PriceResult>> {
    const results = new Map<string, PriceResult>();
    for (const [item, list] of await this.getCandidates(items, storeId)) results.set(item, list[0]);
    return results;
  }

  /** Ranked deals per item (see findCandidateRows); the basket picks among them. */
  async getCandidates(items: string[], storeId: string): Promise<Map<string, PriceResult[]>> {
    const results = new Map<string, PriceResult[]>();
    const deals = await this.dealsFor(storeId);
    if (!deals) return results;
    for (const itemName of items) {
      // The store's own flyer comes first; the President's Choice flyer is
      // only a fallback for items the store's flyer doesn't have.
      const own = deals.rows.filter((r) => !isPresidentsChoiceFlyer(r.merchant));
      let rows = findCandidateRows(itemName, own, (r) => r.name, priceOf, timeOf);
      let pc = false;
      if (rows.length === 0 && deals.loblaw) {
        rows = findCandidateRows(itemName, deals.rows.filter((r) => isPresidentsChoiceFlyer(r.merchant)), (r) => r.name, priceOf, timeOf);
        pc = true;
      }
      const list = rows
        .map((row) => flyerDealToPriceResult(row, deals.snap, pc ? { storeId, storeName: deals.storeName ?? storeId } : undefined))
        .filter((pr): pr is PriceResult => pr !== null);
      if (list.length > 0) results.set(itemName, list);
    }
    return results;
  }

  /** Merchants with deals in the user's region this week. */
  async getAvailableStores(): Promise<{ storeId: string; storeName: string }[]> {
    const snap = await loadFlyerDeals(userFsa());
    const stores = new Map<string, string>();
    for (const row of snap?.rows ?? []) {
      if (isPresidentsChoiceFlyer(row.merchant)) continue; // a brand flyer, not a store
      stores.set(storeIdFromName(row.merchant), row.merchant);
    }
    return Array.from(stores, ([storeId, storeName]) => ({ storeId, storeName })).sort((a, b) =>
      a.storeName.localeCompare(b.storeName),
    );
  }

  /** Reload on next use (e.g. after the FSA changes). */
  async refresh(): Promise<void> {
    await loadFlyerDeals(userFsa(), true);
  }
}

export const flippDealsAdapter = new FlippDealsAdapter();
