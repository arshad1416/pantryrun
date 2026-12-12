/**
 * GroceryListScreen — Antigravity redesign.
 * Main list view with search bar, category pills, store card row,
 * items grouped by category with quantity steppers, and bottom tab bar.
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  SectionList,
  LayoutAnimation,
  Platform,
  UIManager,
  RefreshControl,
  ScrollView,
  FlatList,
  Image,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import type { GroceryItem, GroceryCategory } from '../types';
import type { PriceResult } from '../pricing/types';
import { friendlyError } from '../utils/friendlyError';
import { BUILT_IN_CATEGORIES, STORE_PLAN_CATEGORY_ORDER } from '../types';
import { useGroceryStore } from '../state/useGroceryStore';
import { getListMeta, yjsSweepExpiredClaims } from '../sync/yjs-adapter';
import type { RootStackParamList } from '../navigation/deepLinks';
import AddItemSheet from './AddItemSheet';
import AddBar, { ADD_BAR_TOTAL_HEIGHT } from '../components/AddBar';
import ImportListSheet from './ImportListSheet';
import FlyerScanFlow from '../components/FlyerScanFlow';
import StopOptimizer from '../components/StopOptimizer';
import UndoToast from '../components/UndoToast';
import { usePriceStore } from '../pricing/price-store';
import { useThemeStore, useActiveTheme } from '../state/useThemeStore';
import { proposalsFromAnalysis } from '../pricing/stop-optimizer';
import { selectBestAutoRoute } from '../pricing/trip-plan';
import { analyzeBasket, planForStores, selectBasketItems, type PlanContext, type LineOption } from '../pricing/basket';
import { addLocalDays, deviceTimeZone, localDate } from '../pricing/eligibility';
import type { PlanOptions } from '../components/StopOptimizer';
import { discoverStores } from '../pricing/store-discovery';
import { getLivePriceStatus, getRadiusExclusion, refreshLivePrices, type RadiusExclusion } from '../pricing/live-prices';
import { DEFAULT_DRIVING_RADIUS_KM, drivingRadiusKm } from '../pricing/driving-radius';
import { membershipStoresFor } from '../pricing/membership-stores';
import { allowsFallback, findCheaperBrand, suggestFallbacks, withSwappedFrom, type CheaperBrand } from '../pricing/smart-swap';
import { setItemBrand } from '../pricing/item-brand';
import { getSettings, updateSettings } from '../config/settings';
import { fetchDealsForFSA, matchListItems, type FlippDealRow, type DealMatch } from '../services/dealMatcher';

// Extracted components
import SyncIndicator from '../components/SyncIndicator';
import ScreenHeader from '../components/ScreenHeader';
import MemberAvatars from '../components/MemberAvatars';
import ItemRow from '../components/ItemRow';
import CategoryHeader from '../components/CategoryHeader';
import GotItHeader from '../components/GotItHeader';
import type { StoreTotal } from '../components/StoreTotalBar';
import { themeColors } from '../components/groceryTheme';
import { listRowPalette } from '../components/listRowTheme';
import { useEntitlementStore } from '../config/entitlements';
import PlusPaywall, { usePlusPriceLabel } from '../components/PlusPaywall';
import { useBrandPreferenceStore, learnBrandPreference } from '../pricing/brand-preferences';

// New Antigravity components
import SearchBar from '../components/SearchBar';
import CategoryPill from '../components/CategoryPill';
import StoreCard from '../components/StoreCard';
import BottomTabBar, { useTabBarHeight, type TabName } from '../components/BottomTabBar';
import { fonts } from '../components/typography';
import { useTrackedPress, reportPressError, wrapTrackedPress } from '../diagnostics/useTrackedPress';

/**
 * Trip Optimizer (StopOptimizer → TripPlanSheet) is the paid tier's hero
 * feature. It shipped OFF in v1 (fully free, no IAP — Apple 3.1.1 rejects
 * visible paid features that can't be bought). PantryRun Plus (1.x) turns it
 * on behind the real entitlement check below: the flag says the feature
 * exists in this build; `isPlus` (from src/config/entitlements.ts, the ONLY
 * module that computes entitlement state) says this family paid for it.
 */
const TRIP_OPTIMIZER_ENABLED = true;

// Enable LayoutAnimation on Android
if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type Props = NativeStackScreenProps<RootStackParamList, 'GroceryList'>;
interface ListSection {
  title: string;
  data: GroceryItem[];
  subtotal?: number;
}
type ToastUndoAction =
  | { kind: 'setChecked'; itemId: string; targetChecked: boolean }
  | { kind: 'restoreDeleted'; itemId: string }
  | { kind: 'deleteImported'; itemIds: string[] };

export default function GroceryListScreen({ route, navigation }: Props) {
  const { listId, initialTab } = route.params;
  const isFocused = useIsFocused();

  const themeMode = useThemeStore((s) => s.themeMode);
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  // Stores
  const items = useGroceryStore((s) => s.items);
  const isLoading = useGroceryStore((s) => s.isLoading);
  const error = useGroceryStore((s) => s.error);
  const loadItems = useGroceryStore((s) => s.loadItems);
  const toggleChecked = useGroceryStore((s) => s.toggleChecked);
  const deleteItem = useGroceryStore((s) => s.deleteItem);
  const restoreItem = useGroceryStore((s) => s.restoreItem);
  const reorderItem = useGroceryStore((s) => s.reorderItem);
  const claimItem = useGroceryStore((s) => s.claimItem);
  const unclaimItem = useGroceryStore((s) => s.unclaimItem);

  // PantryRun Plus — entitlement state is computed ONLY in
  // src/config/entitlements.ts; this screen just reads and routes to it.
  const isPlus = useEntitlementStore((s) => s.isPlus);
  // Plus is sold on the PlusPaywall modal (Guideline 3.1.2 disclosures),
  // never from a system Alert.
  const [showPlusPaywall, setShowPlusPaywall] = useState(false);
  const plusPriceLabel = usePlusPriceLabel();
  const handlePlusUpsell = useCallback(() => setShowPlusPaywall(true), []);

  // Price store
  const priceLoading = usePriceStore((s) => s.isLoading);
  const itemLoading = usePriceStore((s) => s.itemLoading);
  const loadPricesForAllStores = usePriceStore((s) => s.loadPricesForAllStores);
  const perStorePrices = usePriceStore((s) => s.perStorePrices);
  const isRefreshingPrices = usePriceStore((s) => s.isRefreshing);
  const refreshAllPrices = usePriceStore((s) => s.refreshAllPrices);
  const priceTimestamps = usePriceStore((s) => s.priceTimestamps);

  // Local state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  // The add bar sits in flow directly above the tab bar, whose height follows
  // the phone's own navigation inset; the Undo toast floats above both.
  const tabBarHeight = useTabBarHeight();
  const [showAddSheet, setShowAddSheet] = useState(false);
  const [addWithVoice, setAddWithVoice] = useState(false);
  const [showImportSheet, setShowImportSheet] = useState(false);
  const [showFlyerScan, setShowFlyerScan] = useState(false);
  const [listName, setListName] = useState('Grocery List');
  const [gotItExpanded, setGotItExpanded] = useState(false);
  const toastCounterRef = useRef(0);
  const [toastState, setToastState] = useState<{
    visible: boolean;
    message: string;
    toastKey: number;
    undoAction: ToastUndoAction;
  } | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [selectedRouteNumStops, setSelectedRouteNumStops] = useState<number | null>(null);
  const [availableStores, setAvailableStores] = useState<{ storeId: string; storeName: string }[]>([]);
  const [radiusExclusion, setRadiusExclusion] = useState<RadiusExclusion | null>(null);
  const [liveStatus, setLiveStatus] = useState(getLivePriceStatus);
  const [priceSummaryItem, setPriceSummaryItem] = useState<{ id: string; name: string } | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [activeTab, setActiveTab] = useState<'lists' | 'shop' | 'deals'>(initialTab ?? 'lists');

  // Flyer deals states & matched calculation
  const [fsaDeals, setFsaDeals] = useState<FlippDealRow[]>([]);
  const [fsaDealsLoading, setFsaDealsLoading] = useState(false);
  const [fsaDealsError, setFsaDealsError] = useState<string | null>(null);

  const matchedDealsMap = useMemo(() => {
    if (fsaDeals.length === 0) return new Map<string, DealMatch[]>();
    const activeListItems = Object.values(items)
      .filter((item) => !item.isDeleted && item.listId === listId && !item.isChecked);
    return matchListItems(activeListItems, fsaDeals);
  }, [items, listId, fsaDeals]);

  // Build dynamic store name map from available stores
  const storeNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of availableStores) map[s.storeId] = s.storeName;
    return map;
  }, [availableStores]);

  // The basket: unchecked, undeleted items on this list with a quantity
  // other than 0. Prices are fetched and compared for these only —
  // checked items are already in the cart.
  const basketItems = useMemo(() => selectBasketItems(items, listId), [items, listId]);

  // The clock the plan is evaluated at. Ticks every minute (and on focus),
  // so an offer that expires while the list is open stops counting even if
  // nothing else changes.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (isFocused) setClock(Date.now());
  }, [isFocused]);

  const brandPreferences = useBrandPreferenceStore((s) => s.preferences);

  const [autoSortByRoute, setAutoSortByRoute] = useState<boolean>(() => {
    try {
      return getSettings().autoSortByRoute ?? true;
    } catch {
      return true;
    }
  });

  const [planOptions, setPlanOptions] = useState<PlanOptions>(() => {
    let initialMaxStops = 2;
    try {
      const saved = getSettings().preferredMaxStops;
      if (typeof saved === 'number' && Number.isInteger(saved) && saved >= 1 && saved <= 4) {
        initialMaxStops = saved;
      }
    } catch {
      // default 2 stops
    }
    let memberships: string[] = [];
    let radiusKm = DEFAULT_DRIVING_RADIUS_KM;
    try {
      const saved = getSettings();
      if (Array.isArray(saved.confirmedMemberships)) {
        memberships = saved.confirmedMemberships.filter((m): m is string => typeof m === 'string');
      }
      radiusKm = drivingRadiusKm();
    } catch {
      // defaults
    }
    return {
      maxStops: initialMaxStops,
      shoppingDay: 'today',
      memberships,
      radiusKm,
      requireHeld: false,
    };
  });

  const brandLearningOn = useMemo(() => {
    try {
      return getSettings().brandLearningEnabled !== false;
    } catch {
      return true;
    }
  }, [isFocused]);

  const planCtx = useMemo<PlanContext>(() => {
    const timeZone = deviceTimeZone();
    const today = localDate(clock, timeZone);
    const from = planOptions.shoppingDay === 'tomorrow' ? addLocalDays(today, 1) : today;
    const through = planOptions.shoppingDay === 'week' ? addLocalDays(today, 6) : from;
    return {
      now: clock,
      timeZone,
      shoppingDate: from,
      shoppingThrough: through,
      includeDemo: __DEV__,
      memberships: planOptions.memberships,
      requireHeldItems: planOptions.requireHeld,
      ...(isPlus && brandLearningOn && Object.keys(brandPreferences).length > 0
        ? { brandPreferences }
        : {}),
    };
  }, [clock, planOptions.shoppingDay, planOptions.memberships, planOptions.requireHeld, isPlus, brandLearningOn, brandPreferences]);

  // One analysis of the whole basket: eligibility on the shopping date,
  // variant / sale-only rules, and purchase math. Store cards, route cards,
  // route sections, price badges and Plan My Trip all read from it.
  const analysis = useMemo(
    () => analyzeBasket(basketItems, perStorePrices, planCtx),
    [basketItems, perStorePrices, planCtx],
  );

  const swapBrandInner = useCallback((id: string, brand: string) => {
    const store = useGroceryStore.getState();
    const current = store.items[id];
    if (!current || current.isDeleted) return;
    store.updateItem(id, { notes: setItemBrand(current.notes, brand) || undefined }).catch((err: Error) => {
      reportPressError('list.swapBrand', err);
      Alert.alert('Something went wrong', friendlyError(err));
    });
  }, []);
  const handleSwapBrand = useTrackedPress('list.swapBrand', swapBrandInner);

  const stopProposals = useMemo(
    () => proposalsFromAnalysis(analysis, storeNameMap, planOptions.maxStops, planCtx),
    [analysis, storeNameMap, planOptions.maxStops, planCtx],
  );

  // Best-value route within the user's maxStops cap (highest coverage first,
  // then lowest total cost, then fewest stops) — used when auto-sort is active.
  const autoBestRouteNumStops = useMemo(() => {
    if (!isPlus || !autoSortByRoute) return null;
    return selectBestAutoRoute(stopProposals);
  }, [isPlus, autoSortByRoute, stopProposals]);

  // Effective route stops: explicit selection wins, otherwise Plus auto-sort
  const effectiveRouteNumStops = isPlus
    ? (selectedRouteNumStops ?? (selectedStoreId ? null : autoBestRouteNumStops))
    : null;

  // Where each basket item is cheapest across every store, and across the
  // selected route — the same assignment the totals were computed from.
  const bestLines = useMemo(() => planForStores(analysis, analysis.storeIds), [analysis]);
  const selectedRoute = useMemo(() => {
    if (!effectiveRouteNumStops) return null;
    return stopProposals.find((p) => p.numStops === effectiveRouteNumStops) ?? null;
  }, [effectiveRouteNumStops, stopProposals]);

  // The costed line for an item: the selected store's option, else the
  // selected route's (or cheapest) plan line. Carries what buying the listed
  // quantity actually costs, not just the offer's per-unit price.
  const getItemLine = useCallback(
    (itemId: string): LineOption | null => {
      const entry = analysis.items.find((a) => a.item.id === itemId);
      if (selectedStoreId) return entry?.options.find((o) => o.storeId === selectedStoreId) ?? null;
      const plan = selectedRoute?.plan ?? bestLines;
      return plan.lines.find((l) => l.itemId === itemId)?.option ?? null;
    },
    [analysis, selectedStoreId, selectedRoute, bestLines],
  );

  const getItemPrice = useCallback(
    (itemId: string): PriceResult | null => getItemLine(itemId)?.offer ?? null,
    [getItemLine],
  );

  // Smart Swap (Plus): a cheaper brand of the same product, per item set to
  // cheaper/both. Compared only at the store the trip plan buys the item at
  // (so a swap never flips back), same size and attributes; see smart-swap.ts.
  // Unchanged suggestions keep their identity so memoized rows don't re-render
  // when planCtx ticks.
  const cheaperSwapCache = useRef<Record<string, CheaperBrand>>({});
  const cheaperSwaps = useMemo(() => {
    const out: Record<string, CheaperBrand> = {};
    if (!isPlus) {
      cheaperSwapCache.current = out;
      return out;
    }
    const prev = cheaperSwapCache.current;
    for (const item of basketItems) {
      const line = getItemLine(item.id);
      if (!line) continue;
      const found = findCheaperBrand(item, {
        perStorePrices,
        brandPreferences: brandLearningOn ? brandPreferences : undefined,
        plan: planCtx,
        storeId: line.storeId,
        plannedOffer: line.offer,
      });
      if (!found) continue;
      const old = prev[item.id];
      out[item.id] =
        old && old.brand === found.brand && old.saving === found.saving && old.storeId === found.storeId
          ? old
          : found;
    }
    cheaperSwapCache.current = out;
    return out;
  }, [isPlus, basketItems, perStorePrices, brandLearningOn, brandPreferences, planCtx, getItemLine]);

  useEffect(() => {
    const timer = setInterval(() => {
      // Actually release claims past the 30-min expiry (syncs to the family
      // via the normal Yjs path), then advance the clock so claim badges and
      // offer expiry update.
      try {
        // The visible items come from the store, not the doc: refresh it.
        if (yjsSweepExpiredClaims(listId) > 0) loadItems(listId).catch(() => {});
      } catch {
        // Yjs doc not yet hydrated — nothing to sweep
      }
      setClock(Date.now());
    }, 60_000);
    return () => clearInterval(timer);
  }, [listId, loadItems]);

  useEffect(() => {
    loadItems(listId).catch((err: Error) => {
      Alert.alert('Something went wrong', friendlyError(err));
    });

    import('../state/useNotificationStore')
      .then(({ useNotificationStore }) => {
        if (useNotificationStore.getState().unreadCount > 0) {
          return useNotificationStore.getState().markListRead(listId);
        }
      })
      .catch(() => {});

    try {
      const meta = getListMeta(listId);
      const name = meta.get('name') as string | undefined;
      if (name) {
        setListName(name);
      }
    } catch {
      // Yjs doc not yet hydrated — use default
    }
  }, [listId, loadItems]);

  // Store discovery asks the relay for the user's region, so it waits for the
  // price opt-in; re-checked on focus, so opting in (Settings or the flyer
  // scan prompt) loads stores without a restart.
  useEffect(() => {
    if (!isFocused || !(getSettings().pricingOptedIn ?? false)) return;
    discoverStores()
      .then((stores) => {
        setAvailableStores(stores);
        setLiveStatus(getLivePriceStatus());
        setRadiusExclusion(getRadiusExclusion());
      })
      .catch(err => console.warn('[stores] Failed to load stores:', err));
  }, [isFocused, showFlyerScan]);

  // Fetch prices for basket items whose price is missing, older than an hour,
  // or was fetched under a different name (a rename is a different product).
  const fetchedNames = useRef<Record<string, string>>({});
  const basketKey = useMemo(
    () => basketItems.map((i) => `${i.id}:${i.name}`).sort().join('|'),
    [basketItems],
  );
  useEffect(() => {
    const storeIds = availableStores.map(s => s.storeId);
    if (storeIds.length === 0 || basketItems.length === 0) return;
    const FRESHNESS_THRESHOLD = 60 * 60 * 1000;
    const toFetch = basketItems.filter((item) => {
      const ts = priceTimestamps[item.id];
      const fetchedAs = fetchedNames.current[item.id];
      if (ts && fetchedAs === undefined) fetchedNames.current[item.id] = item.name;
      return !ts || Date.now() - ts > FRESHNESS_THRESHOLD ||
        (fetchedAs !== undefined && fetchedAs !== item.name);
    });
    if (toFetch.length > 0) {
      for (const item of toFetch) fetchedNames.current[item.id] = item.name;
      loadPricesForAllStores(
        toFetch.map((item) => ({ id: item.id, name: item.name })),
        storeIds,
      ).catch(err => console.warn('[prices] loadPricesForAllStores failed:', err));
    }
  }, [basketKey, listId, loadPricesForAllStores, isFocused, availableStores]);

  // Available categories from items
  const availableCategories = useMemo(() => {
    const cats = new Set<string>();
    Object.values(items)
      .filter((i) => !i.isDeleted && i.listId === listId && !i.isChecked)
      .forEach((i) => cats.add(i.category || 'other'));
    const builtIn = [...BUILT_IN_CATEGORIES] as string[];
    // When list is empty, show All + all built-in categories so pills are visible
    if (cats.size === 0) {
      return ['All', 'produce', 'dairy', 'meat', 'bakery', 'frozen'];
    }
    return ['All', ...builtIn.filter(c => cats.has(c)), ...Array.from(cats).filter(c => !builtIn.includes(c)).sort()];
  }, [items, listId]);

  // Grouped sections
  const groupedSections = useMemo(() => {
    const allItems = Object.values(items).filter(
      (item) => !item.isDeleted && item.listId === listId,
    );

    const filtered = searchQuery.trim()
      ? allItems.filter((item) =>
          item.name.toLowerCase().includes(searchQuery.toLowerCase()),
        )
      : allItems;

    // Filter by active category
    const categoryFiltered = activeCategory === 'All'
      ? filtered
      : filtered.filter((item) => (item.category || 'other') === activeCategory);

    categoryFiltered.sort((a, b) => a.sortOrder - b.sortOrder);

    const unchecked = categoryFiltered.filter((item) => !item.isChecked);
    const checked = categoryFiltered.filter((item) => item.isChecked);

    const groups: Record<string, GroceryItem[]> = {};
    for (const item of unchecked) {
      const cat = item.category || 'other';
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(item);
    }

    const sections: ListSection[] = [];
    const builtInSet = new Set(BUILT_IN_CATEGORIES);

    for (const cat of BUILT_IN_CATEGORIES) {
      if (groups[cat]) {
        sections.push({ title: cat, data: groups[cat] });
        delete groups[cat];
      }
    }

    for (const cat of Object.keys(groups).sort()) {
      sections.push({ title: cat, data: groups[cat] });
    }

    if (checked.length > 0) {
      sections.push({
        title: '__got_it__',
        data: gotItExpanded ? checked : [],
      });
    }

    return sections;
  }, [items, listId, searchQuery, gotItExpanded, activeCategory]);

  // Store totals — each store's total covers only the lines it can price, so
  // sort coverage-first: a cheap partial basket never outranks a full one.
  const storeTotals = useMemo(() => {
    const totals: StoreTotal[] = analysis.storeIds.map((storeId) => {
      const plan = planForStores(analysis, [storeId]);
      return {
        storeId,
        storeName: storeNameMap[storeId] ?? storeId,
        total: plan.totalCents / 100,
        coveredCount: plan.costedCount,
        totalCount: plan.totalCount,
      };
    });
    totals.sort((a, b) => b.coveredCount - a.coveredCount || a.total - b.total || a.storeId.localeCompare(b.storeId));
    return totals;
  }, [analysis, storeNameMap]);

  // Store-plan sections
  const storePlanSections = useMemo(() => {
    if (!selectedStoreId) return null;

    const allItems = Object.values(items).filter(
      (item) => !item.isDeleted && item.listId === listId,
    );

    const filtered = searchQuery.trim()
      ? allItems.filter((item) =>
          item.name.toLowerCase().includes(searchQuery.toLowerCase()),
        )
      : allItems;

    filtered.sort((a, b) => a.sortOrder - b.sortOrder);

    const unchecked = filtered.filter((item) => !item.isChecked);
    const checked = filtered.filter((item) => item.isChecked);

    const groups: Record<string, GroceryItem[]> = {};
    for (const item of unchecked) {
      const cat = item.category || 'other';
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(item);
    }

    const sections: ListSection[] = [];

    for (const cat of STORE_PLAN_CATEGORY_ORDER) {
      if (groups[cat]) {
        sections.push({ title: cat, data: groups[cat] });
        delete groups[cat];
      }
    }

    for (const cat of Object.keys(groups).sort()) {
      sections.push({ title: cat, data: groups[cat] });
    }

    if (checked.length > 0) {
      sections.push({
        title: '__got_it__',
        data: gotItExpanded ? checked : [],
      });
    }

    return sections;
  }, [items, listId, searchQuery, gotItExpanded, selectedStoreId]);

  // Route-plan sections — grouped by the same plan the route card's total
  // was computed from.
  const routePlanSections = useMemo(() => {
    if (!selectedRoute) return null;
    const { plan, stores } = selectedRoute;
    const lineById = new Map(plan.lines.map((l) => [l.itemId, l]));

    const allItems = Object.values(items).filter(
      (item) => !item.isDeleted && item.listId === listId,
    );

    const filtered = searchQuery.trim()
      ? allItems.filter((item) =>
          item.name.toLowerCase().includes(searchQuery.toLowerCase()),
        )
      : allItems;

    const unchecked = filtered.filter((item) => !item.isChecked);
    const checked = filtered.filter((item) => item.isChecked);

    const storeGroups: Record<string, GroceryItem[]> = {};
    const storeSubtotals: Record<string, number> = {};
    const heldGroup: GroceryItem[] = [];
    const fallbackGroup: GroceryItem[] = [];

    for (const item of unchecked) {
      const line = lineById.get(item.id);
      if (line?.option) {
        const sid = line.option.storeId;
        (storeGroups[sid] ??= []).push(item);
        storeSubtotals[sid] = (storeSubtotals[sid] ?? 0) + line.option.purchase.costCents / 100;
      } else if (line?.status === 'held') {
        heldGroup.push(item);
      } else if (line) {
        fallbackGroup.push(item);
      }
      // No line: quantity 0 — not part of the basket.
    }

    const sections: ListSection[] = [];

    stores.forEach((store, idx) => {
      const data = storeGroups[store.storeId];
      if (data && data.length > 0) {
        sections.push({
          title: `Stop ${idx + 1}: ${store.storeName}`,
          data,
          subtotal: storeSubtotals[store.storeId],
        });
      }
    });

    if (heldGroup.length > 0) {
      sections.push({
        title: 'Held — sale only, no qualifying sale',
        data: heldGroup,
      });
    }

    if (fallbackGroup.length > 0) {
      sections.push({
        title: 'Not on this route (no usable price)',
        data: fallbackGroup,
      });
    }

    if (checked.length > 0) {
      sections.push({
        title: '__got_it__',
        data: gotItExpanded ? checked : [],
      });
    }

    return sections;
  }, [items, listId, searchQuery, gotItExpanded, selectedRoute]);

  // AI Flyer Photo Scanning is a PantryRun Plus feature. Free users see the
  // paywall; Plus users who haven't opted into pricing yet see the disclosure.
  const handleFlyerScanPress = useCallback(() => {
    if (!isPlus) {
      setShowPlusPaywall(true);
      return;
    }
    if (getSettings().pricingOptedIn ?? false) {
      setShowFlyerScan(true);
      return;
    }
    Alert.alert(
      'Turn on price lookups to scan flyers?',
      'Flyer scanning reads prices from your photo into your local price list. The photo (with location metadata removed) is sent to your sync relay (PantryRun’s, or your own if you self-host) for extraction and then discarded — your item names and shopping habits never leave this device. You can turn this off anytime in Settings.',
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Turn on & scan',
          onPress: async () => {
            try {
              await updateSettings({ pricingOptedIn: true });
              setShowFlyerScan(true);
            } catch (err) {
              Alert.alert('Could not enable', err instanceof Error ? err.message : 'Please try again.');
            }
          },
        },
      ],
    );
  }, [isPlus]);

  // Single tap opens the editor directly (the old double-tap — first tap shows
  // a price panel, second tap edits — was undiscoverable). Price details moved
  // to the long-press menu ("View prices").
  const handleItemPress = useCallback(
    (item: GroceryItem) => {
      setPriceSummaryItem(null);
      navigation.navigate('ItemEdit', { listId, itemId: item.id });
    },
    [navigation, listId],
  );

  const [togglingItems, setTogglingItems] = useState<Set<string>>(new Set());
  const toggleInner = useCallback(
    (id: string) => {
      const item = items[id];
      if (!item) return;

      if (togglingItems.has(id)) return;
      setTogglingItems((prev) => new Set(prev).add(id));

      const wasChecked = item.isChecked;
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      if (!wasChecked) {
        // Passively learn household brand preference from checked-off matched offers
        const matchedOffer = getItemPrice(item.id);
        if (matchedOffer?.brand) {
          void learnBrandPreference(item.name, matchedOffer.brand, 2);
        }
      }

      toggleChecked(id)
        .catch((err: Error) => {
          reportPressError('list.checkItem', err);
          Alert.alert('Something went wrong', friendlyError(err));
        })
        .finally(() => {
          setTogglingItems((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        });

      setToastState({
        visible: true,
        message: wasChecked
          ? `${item.name} moved back to list`
          : `${item.name} ✓ checked off`,
        toastKey: ++toastCounterRef.current,
        undoAction: {
          kind: 'setChecked',
          itemId: item.id,
          targetChecked: wasChecked,
        },
      });
    },
    [items, toggleChecked, togglingItems, getItemPrice],
  );
  const handleToggle = useTrackedPress('list.checkItem', toggleInner);

  const handleSwipeDelete = useCallback(
    (id: string, name: string) => {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      deleteItem(id).catch((err: Error) => {
        Alert.alert('Something went wrong', friendlyError(err));
      });
      setToastState({
        visible: true,
        message: `Deleted ${name}`,
        toastKey: ++toastCounterRef.current,
        undoAction: { kind: 'restoreDeleted', itemId: id },
      });
    },
    [deleteItem],
  );

  const handleUndo = useCallback(() => {
    if (!toastState) return;
    const action = toastState.undoAction;
    setToastState(null);
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    let undo: Promise<unknown>;
    if (action.kind === 'deleteImported') {
      undo = Promise.all(action.itemIds.map((id) => deleteItem(id)));
    } else if (action.kind === 'restoreDeleted') {
      undo = restoreItem(action.itemId);
    } else {
      const current = useGroceryStore.getState().items[action.itemId];
      undo =
        current && current.isChecked !== action.targetChecked
          ? toggleChecked(action.itemId)
          : Promise.resolve();
    }
    undo.catch((err: Error) => {
      Alert.alert('Something went wrong', friendlyError(err));
    });
  }, [toastState, toggleChecked, deleteItem, restoreItem]);

  const handleDismissToast = useCallback(() => {
    setToastState(null);
  }, []);

  // Smart Swap (Plus): replace an out-of-stock item with a chosen substitute.
  const applyFallbackInner = useCallback((id: string, substitute: string) => {
    const store = useGroceryStore.getState();
    const current = store.items[id];
    if (!current || current.isDeleted) return;
    store.updateItem(id, {
      name: substitute,
      notes: withSwappedFrom(setItemBrand(current.notes, null) || undefined, current.name),
      swapBackup: undefined,
    }).catch((err: Error) => {
      reportPressError('list.swapAccept', err);
      Alert.alert('Something went wrong', friendlyError(err));
    });
  }, []);
  const applyFallback = useTrackedPress('list.swapAccept', applyFallbackInner);

  const openOutOfStock = useCallback((id: string) => {
    const current = useGroceryStore.getState().items[id];
    if (!current || current.isDeleted) return;
    const suggestions = suggestFallbacks(current);
    if (suggestions.length === 0) {
      Alert.alert(`${current.name} is out of stock`, 'No backup was set for this item.', [{ text: 'OK', style: 'cancel' }]);
      return;
    }
    Alert.alert(`${current.name} is out of stock`, 'Get one of these instead?', [
      ...suggestions.map((s) => ({
        text: s.source === 'family' ? `${s.name} (family backup)` : s.name,
        onPress: () => applyFallback(id, s.name),
      })),
      { text: 'Keep', style: 'cancel' as const, onPress: wrapTrackedPress('list.swapDismiss', () => {}) },
    ]);
  }, [applyFallback]);

  const handleItemLongPress = useCallback(
    (id: string, name: string) => {
      const current = useGroceryStore.getState().items[id];
      const outOfStock = isPlus && current && allowsFallback(current.swapMode)
        ? [{ text: 'Out of stock', onPress: () => openOutOfStock(id) }]
        : [];
      Alert.alert(name, 'What would you like to do?', [
        {
          text: 'Edit',
          onPress: () => {
            navigation.navigate('ItemEdit', { listId, itemId: id });
          },
        },
        {
          text: 'View prices',
          onPress: () => {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setPriceSummaryItem({ id, name });
          },
        },
        ...outOfStock,
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            Alert.alert('Delete Item', `Delete "${name}"?`, [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  deleteItem(id).catch((err: Error) => {
                    Alert.alert('Something went wrong', friendlyError(err));
                  });
                },
              },
            ]);
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
    },
    [deleteItem, navigation, listId, isPlus, openOutOfStock],
  );

  const handleClaim = useCallback(
    (id: string) => {
      claimItem(id);
    },
    [claimItem],
  );

  const handleUnclaim = useCallback(
    (id: string) => {
      unclaimItem(id);
    },
    [unclaimItem],
  );

  const handleMoveUp = useCallback(
    (id: string) => {
      reorderItem(id, 'up', listId).catch((err: Error) => {
        Alert.alert('Something went wrong', friendlyError(err));
      });
    },
    [reorderItem, listId],
  );

  const handleMoveDown = useCallback(
    (id: string) => {
      reorderItem(id, 'down', listId).catch((err: Error) => {
        Alert.alert('Something went wrong', friendlyError(err));
      });
    },
    [reorderItem, listId],
  );

  const handleSettings = useCallback(() => {
    navigation.navigate('Settings');
  }, [navigation]);

  const refreshPricesInner = useCallback(async () => {
    // Ask the relay again (not the 15-minute snapshot), then re-discover
    // stores — a new flyer week can add or drop merchants.
    await refreshLivePrices(getSettings().flippFsa);
    setLiveStatus(getLivePriceStatus());
    const stores = await discoverStores().catch(() => availableStores);
    setAvailableStores(stores);
    setRadiusExclusion(getRadiusExclusion());
    const storeIds = stores.map(s => s.storeId);
    if (storeIds.length === 0 || basketItems.length === 0) return;
    for (const item of basketItems) fetchedNames.current[item.id] = item.name;
    refreshAllPrices(
      basketItems.map((item) => ({ id: item.id, name: item.name })),
      storeIds,
    ).catch(() => {});
  }, [basketItems, availableStores, refreshAllPrices]);
  const handleRefreshPrices = useTrackedPress('list.refresh', refreshPricesInner);

  // Memberships and radius are remembered; a new radius changes which
  // stores' prices count, so stores and prices are re-read.
  const handlePlanOptionsChange = useCallback((next: PlanOptions) => {
    const radiusChanged = next.radiusKm !== planOptions.radiusKm;
    setPlanOptions(next);
    updateSettings({
      preferredMaxStops: next.maxStops,
      confirmedMemberships: next.memberships,
      drivingRadiusKm: next.radiusKm,
    })
      .then(async () => {
        if (!radiusChanged) return;
        const stores = await discoverStores().catch(() => availableStores);
        setAvailableStores(stores);
        setRadiusExclusion(getRadiusExclusion());
        const storeIds = stores.map((st) => st.storeId);
        // Stores now outside the radius must not keep their earlier prices.
        const keep = new Set(storeIds);
        usePriceStore.setState((state) => ({
          perStorePrices: Object.fromEntries(Object.entries(state.perStorePrices).filter(([id]) => keep.has(id))),
        }));
        if (basketItems.length === 0) return;
        for (const item of basketItems) fetchedNames.current[item.id] = item.name;
        await refreshAllPrices(basketItems.map((item) => ({ id: item.id, name: item.name })), storeIds);
      })
      .catch(() => {});
  }, [planOptions.radiusKm, availableStores, basketItems, refreshAllPrices]);

  const handleQuantityChange = useCallback(
    (id: string, delta: number) => {
      const item = items[id];
      if (!item) return;
      const newQty = Math.max(1, item.quantity + delta);
      // Update quantity via the store
      const { updateItem } = useGroceryStore.getState();
      if (updateItem) {
        updateItem(id, { quantity: newQty }).catch((err: Error) => {
          Alert.alert('Something went wrong', friendlyError(err));
        });
      }
    },
    [items],
  );

  const loadFsaDeals = useCallback(async () => {
    setFsaDealsLoading(true);
    setFsaDealsError(null);
    try {
      const settings = getSettings();
      const fsa = settings.flippFsa;
      if (!fsa) {
        setFsaDealsError('fsa_missing');
        setFsaDealsLoading(false);
        return;
      }
      if (!settings.relayUrl) {
        setFsaDealsError('relay_missing');
        setFsaDealsLoading(false);
        return;
      }
      const fetched = await fetchDealsForFSA(fsa);
      setFsaDeals(fetched);
    } catch (err) {
      setFsaDealsError(err instanceof Error ? err.message : 'Failed to load flyer deals');
    } finally {
      setFsaDealsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'deals') {
      loadFsaDeals();
    }
  }, [activeTab, loadFsaDeals]);

  const handleTabPress = useCallback((tab: TabName) => {
    if (tab === 'family') {
      navigation.navigate('Family');
    } else if (tab === 'shop' || tab === 'deals') {
      setActiveTab(tab);
    } else if (activeTab === 'lists') {
      navigation.goBack();
    } else {
      setActiveTab('lists');
    }
  }, [activeTab, navigation]);

  const hasPrices = Object.keys(priceTimestamps).length > 0;

  if (isLoading) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[styles.loadingText, { color: theme.secondaryText }]}>Loading items...</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: theme.bg }]}>
        <Ionicons name="alert-circle-outline" size={48} color="#EF4444" />
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity
          style={[styles.retryButton, { backgroundColor: theme.primary }]}
          onPress={() => loadItems(listId)}
        >
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Shop tab — trip planning. Plus users get the Trip Optimizer; everyone else
  // sees what it does and a way to find the Plus section in Settings.
  const renderTripOptimizer = () => (
    <>
      {TRIP_OPTIMIZER_ENABLED && isPlus && (
        <StopOptimizer
          items={basketItems}
          analysis={analysis}
          proposals={stopProposals}
          storeNameMap={storeNameMap}
          options={planOptions}
          onChangeOptions={handlePlanOptionsChange}
          membershipStores={membershipStoresFor(availableStores)}
          radiusNotice={radiusExclusion
            ? `Prices nearby come from stores about ${Math.round(radiusExclusion.distanceKm)} km away, outside your ${radiusExclusion.radiusKm} km radius, so they're left out.`
            : null}
          now={clock}
          selectedRouteNumStops={effectiveRouteNumStops}
          onSelectRouteNumStops={(numStops) => {
            setSelectedRouteNumStops(numStops);
            setSelectedStoreId(null);
            if (numStops === null) {
              setAutoSortByRoute(false);
              updateSettings({ autoSortByRoute: false }).catch(() => {});
            }
          }}
        />
      )}
    </>
  );

  const renderShopView = () => {
    if (!(TRIP_OPTIMIZER_ENABLED && isPlus)) {
      return (
        <View style={styles.emptyContainer}>
          <Ionicons name="cart-outline" size={48} color={theme.secondaryText} />
          <Text style={[styles.emptyTitle, { color: theme.text, marginTop: 12 }]}>
            Plan your shopping trip
          </Text>
          <Text style={[styles.emptySubtitle, { color: theme.secondaryText, marginBottom: 16 }]}>
            Trip planning compares stores to find the cheapest way to shop your list, and it is part of PantryRun Plus.
          </Text>
          <TouchableOpacity
            style={[styles.createBtn, { backgroundColor: theme.primary }]}
            onPress={handleSettings}
            accessibilityRole="button"
            accessibilityLabel="See PantryRun Plus in Settings"
          >
            <Text style={styles.createBtnText}>See PantryRun Plus</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return (
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 24 }}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.shopTitle, { color: theme.text }]}>Plan my trip</Text>
        {renderTripOptimizer()}
      </ScrollView>
    );
  };

  const renderMatchedDealsView = () => {
    const settings = getSettings();
    const fsa = (settings as any).flippFsa;

    const activeListItems = Object.values(items)
      .filter((item) => !item.isDeleted && item.listId === listId && !item.isChecked);

    if (fsaDealsLoading) {
      return (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text style={[styles.loadingText, { color: theme.secondaryText, marginTop: 12 }]}>
            Matching flyer deals...
          </Text>
        </View>
      );
    }

    if (fsaDealsError === 'fsa_missing' || fsaDealsError === 'relay_missing' || (!fsa && !fsaDealsError)) {
      return (
        <View style={styles.emptyContainer}>
          <Ionicons name="pricetag-outline" size={48} color={theme.secondaryText} />
          <Text style={[styles.emptyTitle, { color: theme.text, marginTop: 12 }]}>
            Flyer Matching Unconfigured
          </Text>
          <Text style={[styles.emptySubtitle, { color: theme.secondaryText, textAlign: 'center', marginBottom: 20 }]}>
            {!fsa
              ? 'Please configure your FSA (postal code prefix) in settings to match list items with flyer deals.'
              : 'Set up your relay in Settings to match list items with this week\'s flyer deals.'}
          </Text>
          <TouchableOpacity
            style={[styles.createBtn, { backgroundColor: theme.primary }]}
            onPress={() => navigation.navigate('Settings')}
          >
            <Text style={styles.createBtnText}>Go to Settings</Text>
          </TouchableOpacity>
        </View>
      );
    }

    if (fsaDealsError) {
      return (
        <View style={styles.emptyContainer}>
          <Ionicons name="alert-circle-outline" size={48} color="#EF4444" />
          <Text style={[styles.emptyTitle, { color: '#EF4444', marginTop: 12 }]}>Failed to load deals</Text>
          <Text style={[styles.emptySubtitle, { color: theme.secondaryText }]}>{fsaDealsError}</Text>
          <TouchableOpacity style={[styles.createBtn, { backgroundColor: theme.primary }]} onPress={loadFsaDeals}>
            <Text style={styles.createBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      );
    }

    const itemsWithMatches = activeListItems.filter((item) => {
      const matches = matchedDealsMap.get(item.id);
      return matches && matches.length > 0;
    });

    if (itemsWithMatches.length === 0) {
      return (
        <View style={styles.emptyContainer}>
          <Ionicons name="pricetags-outline" size={48} color={theme.secondaryText} />
          <Text style={[styles.emptyTitle, { color: theme.text, marginTop: 12 }]}>
            No deals matched
          </Text>
          <Text style={[styles.emptySubtitle, { color: theme.secondaryText, textAlign: 'center' }]}>
            We couldn't find any flyer deals in your area (FSA: {fsa}) for the items on your list.
          </Text>
        </View>
      );
    }

    const visibleDealsFor = (matches: DealMatch[]) => (isPlus ? matches : matches.slice(0, 1));

    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
        <View style={{ paddingHorizontal: 20, paddingVertical: 12 }}>
          <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.secondaryText }}>
            Matched flyer deals for your shopping list items (FSA: <Text style={{ color: theme.primary, fontFamily: fonts.bold }}>{fsa}</Text>)
          </Text>
          {!isPlus && (
            <TouchableOpacity
              style={[
                styles.findPricesBtn,
                { marginHorizontal: 0, marginTop: 10, backgroundColor: isDark ? 'rgba(255, 193, 7, 0.12)' : 'rgba(255, 179, 0, 0.14)' },
              ]}
              onPress={handlePlusUpsell}
              activeOpacity={0.7}
            >
              <Ionicons name="lock-closed" size={14} color={isDark ? '#FFC107' : '#B28704'} />
              <Text style={[styles.findPricesText, { color: isDark ? '#FFC107' : '#B28704' }]}>
                Showing 1 store free · Unlock all weekly flyers with Plus ({plusPriceLabel})
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {itemsWithMatches.map((item) => {
          const allMatches = matchedDealsMap.get(item.id) || [];
          const matches = visibleDealsFor(allMatches);
          const hiddenCount = allMatches.length - matches.length;
          return (
            <View key={item.id} style={{ marginHorizontal: 16, marginVertical: 8 }}>
              <Text style={{ fontSize: 16, fontFamily: fonts.bold, color: theme.text, marginBottom: 8, marginLeft: 4 }}>
                {item.name}
              </Text>
              
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingVertical: 4 }}>
                {matches.map((deal, idx) => (
                  <View
                    key={`${deal.merchant}-${idx}`}
                    style={[
                      styles.matchedDealCard,
                      {
                        backgroundColor: theme.cardBg,
                        borderColor: theme.border,
                      },
                    ]}
                  >
                    {deal.imageUrl ? (
                      <Image source={{ uri: deal.imageUrl }} style={styles.matchedDealImage} resizeMode="contain" />
                    ) : (
                      <View style={[styles.matchedDealPlaceholder, { backgroundColor: theme.inputBg }]}>
                        <Ionicons name="fast-food-outline" size={16} color={theme.secondaryText} />
                      </View>
                    )}
                    <View style={{ flex: 1, marginLeft: 10 }}>
                      <Text style={[styles.matchedDealMerchant, { color: theme.primary }]}>
                        {deal.merchant}
                      </Text>
                      <Text style={[styles.matchedDealName, { color: theme.text }]} numberOfLines={2}>
                        {deal.itemName}
                      </Text>
                      <Text style={[styles.matchedDealPrice, { color: theme.accent }]}>
                        {deal.price}
                      </Text>
                      {deal.validTo && (
                        <Text style={{ fontFamily: fonts.regular, fontSize: 9, color: theme.secondaryText, marginTop: 2 }}>
                          Ends {new Date(deal.validTo).toLocaleDateString()}
                        </Text>
                      )}
                    </View>
                  </View>
                ))}
                {!isPlus && hiddenCount > 0 && (
                  <TouchableOpacity
                    style={[
                      styles.matchedDealCard,
                      {
                        backgroundColor: isDark ? 'rgba(255, 193, 7, 0.10)' : 'rgba(255, 179, 0, 0.12)',
                        borderColor: isDark ? '#FFC107' : '#B28704',
                        justifyContent: 'center',
                        alignItems: 'center',
                        paddingHorizontal: 14,
                      },
                    ]}
                    onPress={handlePlusUpsell}
                    activeOpacity={0.75}
                  >
                    <Ionicons name="lock-closed" size={18} color={isDark ? '#FFC107' : '#B28704'} />
                    <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: isDark ? '#FFC107' : '#B28704', marginTop: 6, textAlign: 'center' }}>
                      +{hiddenCount} more store{hiddenCount === 1 ? '' : 's'}
                    </Text>
                    <Text style={{ fontFamily: fonts.regular, fontSize: 10, color: theme.secondaryText, marginTop: 2 }}>
                      PantryRun Plus
                    </Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
            </View>
          );
        })}
      </ScrollView>
    );
  };

  const totalItems = Object.values(items).filter(
    (i) => !i.isDeleted && i.listId === listId,
  ).length;

  const checkedItemsCount = Object.values(items).filter(
    (i) => {
      if (i.isDeleted || i.listId !== listId || !i.isChecked) return false;
      if (searchQuery.trim()) {
        return i.name.toLowerCase().includes(searchQuery.toLowerCase());
      }
      return true;
    },
  ).length;

  return (
    <View style={[styles.container, { backgroundColor: listRowPalette(activeTheme === 'dark').pageBg }]}>
      {/* Header */}
      <ScreenHeader
        title={listName}
        onBack={() => navigation.goBack()}
        backLabel="All lists"
        actions={[
          ...(activeTab === 'lists'
            ? [{
                icon: 'search' as const,
                label: 'Search groceries',
                onPress: () => setSearchOpen((open) => !open),
                active: searchOpen || !!searchQuery,
                expanded: searchOpen,
              }]
            : []),
          // Flyer scan requires BOTH the feature toggle and the AC-14 pricing
          // opt-in — without the latter the registry returns no prices and a
          // scan would appear to silently do nothing.
          ...((getSettings().flyerScanEnabled ?? false)
            ? [{ icon: 'camera-outline' as const, label: 'Scan a store flyer for prices', onPress: handleFlyerScanPress }]
            : []),
          { icon: 'settings-outline' as const, label: 'Settings', onPress: handleSettings },
        ]}
      >
        <View style={styles.headerMeta}>
          <MemberAvatars />
          <SyncIndicator listId={listId} />
        </View>
      </ScreenHeader>

      {activeTab === 'lists' ? (
        <>
          {/* Search — opened from the header icon */}
          {(searchOpen || searchQuery.length > 0) && (
            <SearchBar
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search this list..."
              autoFocus
              onClose={() => setSearchOpen(false)}
            />
          )}

          {/* Store card row — horizontal scroll (1 store free, multi-store comparison behind Plus) */}
          {(storeTotals.length > 0 || availableStores.length > 0) && (() => {
            const visibleStoreTotals = isPlus ? storeTotals : storeTotals.slice(0, 1);
            const visibleAvailable = isPlus ? availableStores : availableStores.slice(0, 1);
            const extraStoresCount = storeTotals.length > 0
              ? Math.max(0, storeTotals.length - visibleStoreTotals.length)
              : Math.max(0, availableStores.length - visibleAvailable.length);
            const fullTotals = visibleStoreTotals.filter((st) => st.coveredCount > 0 && st.coveredCount === st.totalCount);
            const cheapestStoreId = visibleStoreTotals.length >= 2 && fullTotals.length > 0
              ? fullTotals.reduce((a, b) => (b.total < a.total ? b : a)).storeId
              : null;

            return (
              <View style={styles.storeCardRow}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.storeCardScroll}
                >
                  {storeTotals.length > 0 ? visibleStoreTotals.map((st) => (
                    <StoreCard
                      key={st.storeId}
                      storeName={st.storeName}
                      storeId={st.storeId}
                      total={st.total}
                      coveredCount={st.coveredCount}
                      totalCount={st.totalCount}
                      isSelected={selectedStoreId === st.storeId}
                      isCheapest={st.storeId === cheapestStoreId}
                      onPress={() => {
                        if (selectedStoreId === st.storeId) {
                          setSelectedStoreId(null);
                        } else {
                          setSelectedStoreId(st.storeId);
                          setSelectedRouteNumStops(null);
                        }
                      }}
                    />
                  )) : visibleAvailable.map((s) => (
                    <StoreCard
                      key={s.storeId}
                      storeName={s.storeName}
                      storeId={s.storeId}
                      total={0}
                      coveredCount={0}
                      totalCount={basketItems.length}
                      isSelected={selectedStoreId === s.storeId}
                      onPress={() => {
                        if (selectedStoreId === s.storeId) {
                          setSelectedStoreId(null);
                        } else {
                          setSelectedStoreId(s.storeId);
                          setSelectedRouteNumStops(null);
                        }
                      }}
                    />
                  ))}
                  {!isPlus && extraStoresCount > 0 && (
                    <TouchableOpacity
                      style={[
                        styles.findPricesBtn,
                        {
                          marginHorizontal: 0,
                          marginVertical: 0,
                          paddingHorizontal: 14,
                          minWidth: 132,
                          minHeight: 44,
                          justifyContent: 'center',
                          borderRadius: 22,
                          borderWidth: 1,
                          borderColor: isDark ? '#FFC107' : '#B28704',
                          backgroundColor: isDark ? 'rgba(255, 193, 7, 0.10)' : 'rgba(255, 179, 0, 0.12)',
                        },
                      ]}
                      onPress={handlePlusUpsell}
                      activeOpacity={0.75}
                    >
                      <Ionicons name="lock-closed" size={14} color={isDark ? '#FFC107' : '#B28704'} />
                      <Text style={[styles.findPricesText, { color: isDark ? '#FFC107' : '#B28704' }]}>
                        +{extraStoresCount} stores (Plus)
                      </Text>
                    </TouchableOpacity>
                  )}
                </ScrollView>
              </View>
            );
          })()}

          {/* Category pills */}
          <View style={styles.categoryPillContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoryPillScroll}
            >
              {availableCategories.map((cat) => (
                <CategoryPill
                  key={cat}
                  label={cat === 'All' ? 'All' : cat.charAt(0).toUpperCase() + cat.slice(1)}
                  isActive={activeCategory === cat}
                  onPress={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setActiveCategory(cat);
                  }}
                />
              ))}
            </ScrollView>
          </View>

          {/* Auto-sort by best store route pill (Plus) */}
          {TRIP_OPTIMIZER_ENABLED && isPlus && stopProposals.length > 0 && !selectedStoreId && (
            <TouchableOpacity
              style={[
                styles.findPricesBtn,
                {
                  backgroundColor: autoSortByRoute
                    ? (isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(16, 185, 129, 0.12)')
                    : (isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.05)'),
                },
              ]}
              onPress={() => {
                const next = !autoSortByRoute;
                setAutoSortByRoute(next);
                if (!next) setSelectedRouteNumStops(null);
                updateSettings({ autoSortByRoute: next }).catch(() => {});
              }}
              activeOpacity={0.75}
            >
              <Ionicons
                name={autoSortByRoute ? 'swap-vertical' : 'list-outline'}
                size={14}
                color={autoSortByRoute ? theme.primary : theme.secondaryText}
              />
              <Text style={[styles.findPricesText, { color: autoSortByRoute ? theme.primary : theme.secondaryText }]}>
                {autoSortByRoute && selectedRoute
                  ? `Auto-sorted by ${selectedRoute.numStops} stop${selectedRoute.numStops === 1 ? '' : 's'} (max ${planOptions.maxStops}) · Tap for categories`
                  : `Auto-sort list by cheapest ${planOptions.maxStops}-stop route`}
              </Text>
            </TouchableOpacity>
          )}

          {/* PantryRun Plus upsell — shown where the Trip Optimizer would be */}
          {TRIP_OPTIMIZER_ENABLED && !isPlus && (
            <TouchableOpacity
              style={[styles.findPricesBtn, { backgroundColor: isDark ? 'rgba(255, 193, 7, 0.10)' : 'rgba(255, 179, 0, 0.12)' }]}
              onPress={handlePlusUpsell}
              activeOpacity={0.7}
            >
              <Ionicons name="lock-closed" size={14} color={isDark ? '#FFC107' : '#B28704'} />
              <Text style={[styles.findPricesText, { color: isDark ? '#FFC107' : '#B28704' }]}>
                Auto-sort by cheapest stores & brand learning — PantryRun Plus ({plusPriceLabel})
              </Text>
            </TouchableOpacity>
          )}
          {/* Live prices couldn't refresh — say what's being shown */}
          {liveStatus.state === 'failed' && (
            <View
              style={[styles.livePriceBanner, { backgroundColor: theme.unassignedBg, borderColor: theme.unassignedBorder }]}
              accessibilityRole="alert"
            >
              <Ionicons name="cloud-offline-outline" size={14} color={theme.unassignedText} />
              <Text style={[styles.livePriceBannerText, { color: theme.unassignedText }]}>
                {liveStatus.detail ?? 'Live prices unavailable — showing last known.'}
              </Text>
            </View>
          )}

          {/* Find Prices button */}
          {!priceLoading && (
            <TouchableOpacity
              style={[styles.findPricesBtn, { backgroundColor: theme.chipBg }]}
              onPress={handleRefreshPrices}
              activeOpacity={0.7}
            >
              <Ionicons name={hasPrices ? 'refresh' : 'search'} size={14} color={theme.primary} />
              <Text style={[styles.findPricesText, { color: theme.primary }]}>
                {hasPrices ? 'Refresh Prices' : 'Find Prices'}
              </Text>
            </TouchableOpacity>
          )}

          {/* Price summary banner */}
          {priceSummaryItem && (() => {
            const priceEntries = availableStores
              .map((store) => {
                const pr = analysis.items
                  .find((a) => a.item.id === priceSummaryItem.id)
                  ?.options.find((o) => o.storeId === store.storeId)?.offer;
                return pr ? `${store.storeName} $${pr.price.toFixed(2)}` : null;
              })
              .filter(Boolean);
            return (
              <View style={[styles.priceSummaryBanner, {
                backgroundColor: theme.cardBg,
                borderColor: theme.border,
              }]}>
                <Text style={[styles.priceSummaryName, { color: theme.text }]}>
                  {priceSummaryItem.name}
                </Text>
                {priceEntries.length > 0 ? (
                  <Text style={[styles.priceSummaryText, { color: theme.secondaryText }]} numberOfLines={2}>
                    {priceEntries.join('  ·  ')}
                  </Text>
                ) : (
                  <Text style={[styles.priceSummaryText, { color: theme.secondaryText }]}>
                    No prices found
                  </Text>
                )}
                <TouchableOpacity
                  style={styles.priceSummaryDismiss}
                  onPress={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setPriceSummaryItem(null);
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={16} color={theme.secondaryText} />
                </TouchableOpacity>
              </View>
            );
          })()}

          {/* Sectioned list */}
          {(() => {
            const activeSections = selectedStoreId && storePlanSections
              ? storePlanSections
              : effectiveRouteNumStops && routePlanSections
              ? routePlanSections
              : groupedSections;
            const isStorePlan = selectedStoreId !== null || effectiveRouteNumStops !== null;

            if (activeSections.length === 0) {
              return (
                <View style={styles.emptyContainer}>
                  <Ionicons name="cart-outline" size={48} color={theme.secondaryText} />
                  <Text style={[styles.emptyTitle, { color: theme.text, marginTop: 12 }]}>
                    {searchQuery ? 'No results' : 'List is empty'}
                  </Text>
                  <Text style={[styles.emptySubtitle, { color: theme.secondaryText }]}>
                    {searchQuery
                      ? 'Try a different search term'
                      : 'Tap + to add your first item'}
                  </Text>
                </View>
              );
            }
            return (
              <SectionList
                sections={activeSections}
                keyExtractor={(item) => item.id}
                refreshControl={
                  <RefreshControl
                    refreshing={isRefreshingPrices}
                    onRefresh={handleRefreshPrices}
                    tintColor={theme.primary}
                    colors={[theme.primary]}
                  />
                }
                renderItem={({ item, index, section }) => {
                  if (section.title === '__got_it__') {
                    return (
                      <ItemRow
                        item={item}
                        onToggle={handleToggle}
                        onPress={handleItemPress}
                        onLongPress={handleItemLongPress}
                        onDelete={handleSwipeDelete}
                        isFirst={index === 0}
                        isLast={index === section.data.length - 1}
                        price={getItemPrice(item.id)}
                        line={getItemLine(item.id)}
                        priceLoading={itemLoading[item.id] ?? false}
                        onQuantityChange={handleQuantityChange}
                      />
                    );
                  }
                  return (
                    <ItemRow
                      item={item}
                      onToggle={handleToggle}
                      onPress={handleItemPress}
                      onLongPress={handleItemLongPress}
                      onDelete={handleSwipeDelete}
                      onMoveUp={isStorePlan ? undefined : handleMoveUp}
                      onMoveDown={isStorePlan ? undefined : handleMoveDown}
                      isFirst={index === 0}
                      isLast={index === section.data.length - 1}
                      price={getItemPrice(item.id)}
                      line={getItemLine(item.id)}
                      priceLoading={itemLoading[item.id] ?? false}
                      onQuantityChange={handleQuantityChange}
                      cheaperSwap={cheaperSwaps[item.id]}
                      onSwapBrand={handleSwapBrand}
                    />
                  );
                }}
                renderSectionHeader={({ section }) => {
                  if (section.title === '__got_it__') {
                    return (
                      <GotItHeader
                        count={checkedItemsCount}
                        isExpanded={gotItExpanded}
                        onToggle={() => setGotItExpanded((prev) => !prev)}
                      />
                    );
                  }
                  return (
                    <CategoryHeader
                      category={section.title}
                      count={section.data.length}
                      subtotal={section.subtotal}
                    />
                  );
                }}
                contentContainerStyle={styles.listContent}
                stickySectionHeadersEnabled={false}
                showsVerticalScrollIndicator={false}
              />
            );
          })()}
        </>
      ) : activeTab === 'shop' ? (
        renderShopView()
      ) : (
        renderMatchedDealsView()
      )}

      {/* Add bar — in flow directly above the tab bar, lists view only */}
      {activeTab === 'lists' && (
        <AddBar
          onPress={() => {
            setAddWithVoice(false);
            setShowAddSheet(true);
          }}
          onVoicePress={() => {
            setAddWithVoice(true);
            setShowAddSheet(true);
          }}
        />
      )}

      {/* Bottom Tab Bar */}
      <BottomTabBar activeTab={activeTab} onTabPress={handleTabPress} />

      {/* Undo Toast — rendered last so it sits topmost in z-order */}
      {toastState?.visible && (
        <UndoToast
          key={toastState.toastKey}
          message={toastState.message}
          onUndo={handleUndo}
          duration={5000}
          onDismiss={handleDismissToast}
          bottomOffset={tabBarHeight + ADD_BAR_TOTAL_HEIGHT + 12}
        />
      )}

      {/* Add Item Sheet */}
      <AddItemSheet
        visible={showAddSheet}
        listId={listId}
        startWithVoice={addWithVoice}
        onClose={() => {
          setShowAddSheet(false);
          setAddWithVoice(false);
        }}
        onItemAdded={() => {
          setShowAddSheet(false);
          setAddWithVoice(false);
        }}
        onImportList={() => {
          setShowAddSheet(false);
          setShowImportSheet(true);
        }}
      />

      {/* Google Keep import (paste) */}
      <ImportListSheet
        visible={showImportSheet}
        listId={listId}
        onClose={() => {
          setShowImportSheet(false);
          setActiveTab('lists');
        }}
        onImported={(ids) => {
          setShowImportSheet(false);
          setActiveTab('lists');
          setToastState({
            visible: true,
            message: `Imported ${ids.length} item${ids.length === 1 ? '' : 's'} from Keep`,
            toastKey: ++toastCounterRef.current,
            undoAction: { kind: 'deleteImported', itemIds: ids },
          });
        }}
      />

      {/* Flyer Scan Flow (AI price extraction via relay) */}
      <FlyerScanFlow
        visible={showFlyerScan}
        onClose={() => setShowFlyerScan(false)}
        stores={availableStores}
        theme={theme}
        onComplete={() => {
          handleRefreshPrices();
        }}
      />

      {/* PantryRun Plus paywall */}
      <PlusPaywall visible={showPlusPaywall} onClose={() => setShowPlusPaywall(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  errorText: {
    fontFamily: fonts.regular,
    fontSize: 16,
    color: '#EF4444',
    marginTop: 12,
    marginBottom: 16,
    textAlign: 'center',
    paddingHorizontal: 32,
  },
  retryButton: {
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 12,
  },
  retryText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
  headerMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 4,
  },
  categoryPillContainer: {
    paddingVertical: 4,
  },
  categoryPillScroll: {
    paddingHorizontal: 16,
    gap: 0,
  },
  storeCardRow: {
    paddingVertical: 8,
  },
  storeCardScroll: {
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  listContent: {
    paddingBottom: 16,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
  },
  emptyTitle: {
    fontSize: 18,
    fontFamily: fonts.semibold,
    marginBottom: 4,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontFamily: fonts.regular,
    fontSize: 14,
    textAlign: 'center',
  },
  shopTitle: {
    fontSize: 20,
    fontFamily: fonts.bold,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  findPricesBtn: {
    marginHorizontal: 16,
    marginBottom: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  findPricesText: {
    fontSize: 13,
    fontFamily: fonts.semibold,
  },
  livePriceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  livePriceBannerText: {
    flex: 1,
    fontSize: 12,
    fontFamily: fonts.semibold,
  },
  priceSummaryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginBottom: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  priceSummaryName: {
    fontSize: 14,
    fontFamily: fonts.bold,
    marginRight: 10,
  },
  priceSummaryText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    flex: 1,
  },
  priceSummaryDismiss: {
    marginLeft: 8,
    padding: 4,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
    marginTop: 12,
  },
  createBtnText: {
    color: '#fff',
    fontSize: 15,
    fontFamily: fonts.semibold,
  },
  matchedDealCard: {
    width: 220,
    flexDirection: 'row',
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
    alignItems: 'center',
  },
  matchedDealImage: {
    width: 48,
    height: 48,
    borderRadius: 6,
  },
  matchedDealPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  matchedDealMerchant: {
    fontSize: 9,
    fontFamily: fonts.bold,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  matchedDealName: {
    fontSize: 12,
    fontFamily: fonts.semibold,
    lineHeight: 15,
  },
  matchedDealPrice: {
    fontSize: 13,
    fontFamily: fonts.bold,
    marginTop: 2,
  },
});
