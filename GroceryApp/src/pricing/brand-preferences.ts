/**
 * Smart Brand Preference Learning — privacy-first, on-device & E2EE family-synced.
 *
 * Learns which brands a household prefers for each grocery item based on
 * shopping habits:
 *   1. Barcode scans (strong signal: user scanned a specific branded package)
 *   2. Checking off items matched to branded flyer / shelf deals
 *   3. Selecting a branded deal in the Deals view or typing a brand
 *
 * Design & privacy:
 *   - Stored locally inside encrypted AppSettings (expo-secure-store) and
 *     synced end-to-end encrypted inside the family Yjs document (`__family__`).
 *   - Never sent to the relay in plaintext or to any third party.
 *   - Respects explicit user rules: items marked "any brand" / "subs ok"
 *     ignore learned brand preferences; an explicit brand typed in the item
 *     name always wins.
 */

import { create } from 'zustand';
import { extractKeywords, HARD_ATTRIBUTES } from './intent';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface BrandAffinity {
  /** Canonical display name, e.g. "Lactantia" */
  brand: string;
  /** Time-decayed affinity score (higher = stronger preference) */
  score: number;
  /** Number of shopping interactions supporting this brand */
  count: number;
  /** Epoch ms of most recent signal */
  lastSeenAt: number;
}

/** item head-noun (e.g. "milk") -> lowercase brand key -> BrandAffinity */
export type BrandPreferenceMap = Record<string, Record<string, BrandAffinity>>;

export interface LearnedBrandSummary {
  itemKey: string;
  brand: string;
  score: number;
  count: number;
  lastSeenAt: number;
}

// ─── Constants ──────────────────────────────────────────────────────────────

/** Signals decay with a 90-day half-life so recent habits lead. */
export const BRAND_HALF_LIFE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_BRANDS_PER_ITEM = 6;
const MAX_TRACKED_ITEMS = 200;
const MAX_AFFINITY_SCORE = 10_000;
/** Minimum decayed score before a brand is considered a meaningful preference. */
export const MIN_PREFERENCE_SCORE = 1.0;

/**
 * Maximum relative cost premium (5%) a learned preferred brand may carry
 * over a cheaper non-preferred alternative when breaking close comparisons.
 * Keeps savings honest while honoring clear household brand preferences.
 */
export const PREFERRED_BRAND_PRICE_TOLERANCE = 0.05;

const FORBIDDEN_KEYS = new Set(
  [
    '__proto__',
    'proto',
    'prototype',
    'constructor',
    ...Object.getOwnPropertyNames(Object.prototype),
  ].flatMap((k) => {
    const lower = k.toLowerCase();
    const stripped = lower.replace(/^_+|_+$/g, '');
    return stripped ? [k, lower, stripped] : [k, lower];
  }),
);

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isSafeKey(key: string): boolean {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    key.length <= 64 &&
    !FORBIDDEN_KEYS.has(key) &&
    !FORBIDDEN_KEYS.has(key.toLowerCase())
  );
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const IGNORED_BRANDS = new Set([
  'generic',
  'unbranded',
  'unknown',
  'none',
  'n/a',
  'na',
  'other',
  'fresh',
  'organic',
  'natural',
  'local',
]);

// ─── Pure helpers ───────────────────────────────────────────────────────────

/** Clean a brand string for storage, or null if blank / generic / unsafe key. */
export function normalizeBrandName(raw: string | null | undefined): { key: string; display: string } | null {
  if (!raw || typeof raw !== 'string') return null;
  // Strip ASCII control chars (including null bytes) and split comma lists
  // ("Lactantia, Parmalat" from Open Food Facts).
  const first = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .split(',')[0]
    .trim()
    .replace(/\s+/g, ' ');
  const cleaned = first.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '').trim();
  if (cleaned.length < 2 || cleaned.length > 48) return null;
  const key = cleaned.toLowerCase();
  if (!isSafeKey(key)) return null;
  if (IGNORED_BRANDS.has(key)) return null;
  if (/^\d+$/.test(key)) return null;
  return { key, display: cleaned };
}

/**
 * Extract the canonical grocery head-noun key from an item name
 * (e.g. "2% Lactose-Free Milk" -> "milk", "Organic Brown Eggs" -> "egg").
 */
export function extractItemHeadNoun(itemName: string): string | null {
  if (typeof itemName !== 'string') return null;
  const tokens = extractKeywords(itemName);
  if (tokens.length === 0) return null;
  const head = [...tokens].reverse().find((t) => !HARD_ATTRIBUTES.has(t) && !/^\d+$/.test(t));
  const candidate = head ?? tokens[tokens.length - 1] ?? null;
  return candidate && isSafeKey(candidate) ? candidate : null;
}

/** Exponential time decay factor for an affinity recorded at `lastSeenAt`. */
export function decayedScore(affinity: Pick<BrandAffinity, 'score' | 'lastSeenAt'>, now: number = Date.now()): number {
  if (!affinity || typeof affinity !== 'object') return 0;
  const { score, lastSeenAt } = affinity;
  if (!Number.isFinite(score) || score <= 0) return 0;
  if (!Number.isFinite(lastSeenAt) || !Number.isFinite(now)) return 0;
  const clampedScore = Math.min(score, MAX_AFFINITY_SCORE);
  const elapsed = Math.max(0, now - lastSeenAt);
  if (elapsed === 0) return clampedScore;
  const decayed = clampedScore * Math.pow(0.5, elapsed / BRAND_HALF_LIFE_MS);
  return Number.isFinite(decayed) && decayed > 0 ? decayed : 0;
}

/** Sanitize a single untrusted BrandAffinity record (e.g., from remote Yjs sync). */
function sanitizeAffinity(raw: unknown): BrandAffinity | null {
  if (!isPlainObject(raw)) return null;
  const norm = normalizeBrandName(raw.brand as string);
  if (!norm) return null;
  const score = typeof raw.score === 'number' && Number.isFinite(raw.score) && raw.score > 0
    ? Math.min(raw.score, MAX_AFFINITY_SCORE)
    : 0;
  const count = typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count >= 1
    ? Math.min(Math.floor(raw.count), Number.MAX_SAFE_INTEGER)
    : 1;
  const lastSeenAt = typeof raw.lastSeenAt === 'number' && Number.isFinite(raw.lastSeenAt) && raw.lastSeenAt >= 0
    ? raw.lastSeenAt
    : 0;
  if (score <= 0) return null;
  return { brand: norm.display, score: +score.toFixed(4), count, lastSeenAt };
}

/** Cap a BrandPreferenceMap to MAX_TRACKED_ITEMS by most recent signal. */
function capTrackedItems(map: BrandPreferenceMap): BrandPreferenceMap {
  const keys = Object.keys(map);
  if (keys.length <= MAX_TRACKED_ITEMS) return map;
  const newestOf = (k: string) =>
    Math.max(0, ...Object.values(map[k]).map((a) => (Number.isFinite(a.lastSeenAt) ? a.lastSeenAt : 0)));
  keys.sort((a, b) => newestOf(b) - newestOf(a));
  const capped: BrandPreferenceMap = {};
  for (const k of keys.slice(0, MAX_TRACKED_ITEMS)) {
    capped[k] = map[k];
  }
  return capped;
}

/** Validate and sanitize an untrusted BrandPreferenceMap from storage or family sync. */
export function sanitizeBrandPreferenceMap(raw: unknown, now: number = Date.now()): BrandPreferenceMap {
  if (!isPlainObject(raw)) return {};
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const out: BrandPreferenceMap = {};
  for (const itemKey of Object.keys(raw)) {
    if (!isSafeKey(itemKey)) continue;
    const rawBrands = raw[itemKey];
    if (!isPlainObject(rawBrands)) continue;
    const validEntries: [string, BrandAffinity][] = [];
    for (const bKey of Object.keys(rawBrands)) {
      if (!isSafeKey(bKey)) continue;
      const clean = sanitizeAffinity(rawBrands[bKey]);
      if (clean) validEntries.push([bKey, clean]);
    }
    if (validEntries.length === 0) continue;
    validEntries.sort((a, b) => decayedScore(b[1], safeNow) - decayedScore(a[1], safeNow));
    out[itemKey] = Object.fromEntries(validEntries.slice(0, MAX_BRANDS_PER_ITEM));
  }
  return capTrackedItems(out);
}

/**
 * Record a brand preference signal (pure, returns a new BrandPreferenceMap).
 *
 * Suggested weights:
 *   - Barcode scan confirmation: 3
 *   - Checking off a matched branded item / tapping a branded deal: 2
 *   - Passive name mention: 1
 */
export function recordBrandAffinity(
  prefs: BrandPreferenceMap,
  itemName: string,
  rawBrand: string | null | undefined,
  weight: number = 2,
  now: number = Date.now(),
): BrandPreferenceMap {
  if (!(weight > 0) || !Number.isFinite(weight)) return prefs;
  const safeNow = Number.isFinite(now) && now >= 0 ? now : Date.now();
  const itemKey = extractItemHeadNoun(itemName);
  const norm = normalizeBrandName(rawBrand);
  if (!itemKey || !norm) return prefs;
  // Don't learn the item name itself as a brand ("milk" -> "Milk"),
  // while still allowing real brands whose words overlap STOP_WORDS (e.g. "Best Value", "All").
  const brandKeywords = extractKeywords(norm.display);
  if (norm.key === itemKey || (brandKeywords.length > 0 && brandKeywords.every((t) => t === itemKey))) {
    return prefs;
  }

  const base = isPlainObject(prefs) ? prefs : {};
  const next: BrandPreferenceMap = { ...base };
  const rawExisting = hasOwn(next, itemKey) && isPlainObject(next[itemKey]) ? next[itemKey] : {};
  const existingItemMap: Record<string, BrandAffinity> = {};
  for (const k of Object.keys(rawExisting)) {
    if (isSafeKey(k)) {
      const clean = sanitizeAffinity(rawExisting[k]);
      if (clean) existingItemMap[k] = clean;
    }
  }
  const prev = hasOwn(existingItemMap, norm.key) ? existingItemMap[norm.key] : undefined;

  const prevDecayed = prev ? decayedScore(prev, safeNow) : 0;
  const nextScore = Math.min(MAX_AFFINITY_SCORE, prevDecayed + weight);
  const nextCount = Math.min(Number.MAX_SAFE_INTEGER, (prev?.count ?? 0) + 1);
  existingItemMap[norm.key] = {
    brand: prev?.brand ?? norm.display,
    score: +nextScore.toFixed(4),
    count: nextCount,
    lastSeenAt: Math.max(prev?.lastSeenAt ?? 0, safeNow),
  };

  // Cap brands per item to the strongest N
  const entries = Object.entries(existingItemMap)
    .sort((a, b) => decayedScore(b[1], safeNow) - decayedScore(a[1], safeNow))
    .slice(0, MAX_BRANDS_PER_ITEM);
  next[itemKey] = Object.fromEntries(entries);

  return capTrackedItems(next);
}

/** Merge two BrandPreferenceMaps (e.g., local + synced family document). */
export function mergeBrandPreferences(
  local: BrandPreferenceMap,
  remote: BrandPreferenceMap,
  now: number = Date.now(),
): BrandPreferenceMap {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const safeLocal = sanitizeBrandPreferenceMap(local, safeNow);
  const safeRemote = sanitizeBrandPreferenceMap(remote, safeNow);
  const merged: BrandPreferenceMap = {};
  const allItemKeys = new Set([...Object.keys(safeLocal), ...Object.keys(safeRemote)]);
  for (const itemKey of allItemKeys) {
    if (!isSafeKey(itemKey)) continue;
    const lMap = hasOwn(safeLocal, itemKey) ? safeLocal[itemKey] : {};
    const rMap = hasOwn(safeRemote, itemKey) ? safeRemote[itemKey] : {};
    const combined: Record<string, BrandAffinity> = {};
    const brandKeys = new Set([...Object.keys(lMap), ...Object.keys(rMap)]);
    for (const bKey of brandKeys) {
      if (!isSafeKey(bKey)) continue;
      const l = hasOwn(lMap, bKey) ? lMap[bKey] : undefined;
      const r = hasOwn(rMap, bKey) ? rMap[bKey] : undefined;
      if (l && r) {
        // Take the higher count / newer timestamp to keep CRDT merges idempotent
        combined[bKey] = {
          brand: l.lastSeenAt >= r.lastSeenAt ? l.brand : r.brand,
          score: +Math.min(MAX_AFFINITY_SCORE, Math.max(decayedScore(l, safeNow), decayedScore(r, safeNow))).toFixed(4),
          count: Math.max(l.count, r.count),
          lastSeenAt: Math.max(l.lastSeenAt, r.lastSeenAt),
        };
      } else if (l) {
        combined[bKey] = { ...l };
      } else if (r) {
        combined[bKey] = { ...r };
      }
    }
    const entries = Object.entries(combined)
      .sort((a, b) => decayedScore(b[1], safeNow) - decayedScore(a[1], safeNow))
      .slice(0, MAX_BRANDS_PER_ITEM);
    if (entries.length > 0) merged[itemKey] = Object.fromEntries(entries);
  }
  return capTrackedItems(merged);
}

/** Ranked preferred brands for `itemName` above MIN_PREFERENCE_SCORE. */
export function getPreferredBrands(
  prefs: BrandPreferenceMap | undefined,
  itemName: string,
  now: number = Date.now(),
): BrandAffinity[] {
  if (!isPlainObject(prefs)) return [];
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const itemKey = extractItemHeadNoun(itemName);
  if (!itemKey || !hasOwn(prefs, itemKey) || !isPlainObject(prefs[itemKey])) return [];
  return Object.values(prefs[itemKey])
    .filter((a): a is BrandAffinity => isPlainObject(a) && typeof a.brand === 'string')
    .map((a) => ({ ...a, score: decayedScore(a, safeNow) }))
    .filter((a) => a.score >= MIN_PREFERENCE_SCORE)
    .sort((a, b) => b.score - a.score || b.count - a.count);
}

/** Check if an offer's explicit brand or product title matches a learned brand. */
export function matchPreferredBrand(
  prefs: BrandPreferenceMap | undefined,
  itemName: string,
  offer: { brand?: string | null; matchedName?: string | null },
  now: number = Date.now(),
): { brand: string; score: number } | null {
  if (!offer || typeof offer !== 'object') return null;
  const preferred = getPreferredBrands(prefs, itemName, now);
  if (preferred.length === 0) return null;

  const offerBrandNorm = normalizeBrandName(offer.brand);
  const rawTitle = typeof offer.matchedName === 'string' ? offer.matchedName : '';
  const titleLower = ` ${rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;

  for (const pref of preferred) {
    const prefNorm = normalizeBrandName(pref.brand);
    if (!prefNorm) continue;
    if (offerBrandNorm && offerBrandNorm.key === prefNorm.key) {
      return { brand: pref.brand, score: pref.score };
    }
    const phrase = prefNorm.key.replace(/[^a-z0-9]+/g, ' ').trim();
    if (phrase.length >= 2 && titleLower.includes(` ${phrase} `)) {
      return { brand: pref.brand, score: pref.score };
    }
  }
  return null;
}

/** Flatten top learned brand per item for display in Settings. */
export function summarizeLearnedBrands(
  prefs: BrandPreferenceMap | undefined,
  limit: number = 12,
  now: number = Date.now(),
): LearnedBrandSummary[] {
  if (!isPlainObject(prefs)) return [];
  if (!Number.isFinite(limit) || limit <= 0) return [];
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const rows: LearnedBrandSummary[] = [];
  for (const itemKey of Object.keys(prefs)) {
    if (!isSafeKey(itemKey)) continue;
    const brandMap = prefs[itemKey];
    if (!isPlainObject(brandMap)) continue;
    const ranked = Object.values(brandMap)
      .filter((a): a is BrandAffinity => isPlainObject(a) && typeof a.brand === 'string')
      .map((a) => ({ ...a, score: decayedScore(a, safeNow) }))
      .filter((a) => a.score >= MIN_PREFERENCE_SCORE)
      .sort((a, b) => b.score - a.score);
    if (ranked[0]) {
      rows.push({
        itemKey,
        brand: ranked[0].brand,
        score: ranked[0].score,
        count: ranked[0].count,
        lastSeenAt: ranked[0].lastSeenAt,
      });
    }
  }
  return rows
    .sort((a, b) => b.score - a.score || b.lastSeenAt - a.lastSeenAt)
    .slice(0, Math.floor(limit));
}

// ─── Zustand store + encrypted persistence + family Yjs sync ────────────────

interface BrandPreferenceState {
  preferences: BrandPreferenceMap;
  loaded: boolean;
}

export const useBrandPreferenceStore = create<BrandPreferenceState>(() => ({
  preferences: {},
  loaded: false,
}));

const FAMILY_DOC_ID = '__family__';
const FAMILY_BRAND_MAP_KEY = 'brandPreferences';
let familyObserverInstalled = false;

async function persistBrandPreferences(prefs: BrandPreferenceMap): Promise<void> {
  try {
    const { updateSettings } = await import('../config/settings');
    await updateSettings({ brandPreferences: prefs });
  } catch (err) {
    console.warn('[brand-prefs] Failed to persist locally:', err);
  }
  try {
    const { getDoc } = await import('../sync/yjs-adapter');
    const { syncManager } = await import('../sync/sync-manager');
    // Registered first, so the change below is saved and sent.
    syncManager.registerList(FAMILY_DOC_ID);
    const doc = getDoc(FAMILY_DOC_ID);
    doc.transact(() => {
      doc.getMap(FAMILY_BRAND_MAP_KEY).set('v1', prefs);
    });
  } catch {
    // Family doc or sync may not be active yet (solo/offline)
  }
}

/** Hydrate brand preferences from encrypted settings and subscribe to family Yjs updates. */
export async function initBrandPreferences(): Promise<BrandPreferenceMap> {
  let local: BrandPreferenceMap = {};
  try {
    const { getSettings } = await import('../config/settings');
    const stored = getSettings().brandPreferences;
    if (stored) local = sanitizeBrandPreferenceMap(stored);
  } catch {
    // Settings not ready
  }
  useBrandPreferenceStore.setState({ preferences: local, loaded: true });

  if (!familyObserverInstalled) {
    familyObserverInstalled = true;
    try {
      const { getDoc, watchDocMap } = await import('../sync/yjs-adapter');
      const syncFromDoc = () => {
        const remote = getDoc(FAMILY_DOC_ID).getMap(FAMILY_BRAND_MAP_KEY).get('v1');
        if (!isPlainObject(remote)) return;
        const current = useBrandPreferenceStore.getState().preferences;
        const merged = mergeBrandPreferences(current, remote as BrandPreferenceMap);
        useBrandPreferenceStore.setState({ preferences: merged, loaded: true });
      };
      watchDocMap(FAMILY_DOC_ID, FAMILY_BRAND_MAP_KEY, syncFromDoc);
      syncFromDoc();
    } catch {
      // ignore
    }
  }

  return useBrandPreferenceStore.getState().preferences;
}

/**
 * Record a brand preference from a shopping interaction (barcode scan, check-off,
 * deal selection). No-ops silently when brand learning is disabled in settings.
 */
export async function learnBrandPreference(
  itemName: string,
  brand: string | null | undefined,
  weight: number = 2,
): Promise<void> {
  if (!brand) return;
  try {
    const { getSettings } = await import('../config/settings');
    if (getSettings().brandLearningEnabled === false) return;
  } catch {
    // allow in tests where settings aren't initialized
  }
  const current = useBrandPreferenceStore.getState().preferences;
  const updated = recordBrandAffinity(current, itemName, brand, weight);
  if (updated === current) return;
  useBrandPreferenceStore.setState({ preferences: updated, loaded: true });
  await persistBrandPreferences(updated);
}

/** Clear all learned brand preferences on this device (and broadcast clear to family). */
export async function clearBrandPreferences(): Promise<void> {
  useBrandPreferenceStore.setState({ preferences: {}, loaded: true });
  await persistBrandPreferences({});
}
