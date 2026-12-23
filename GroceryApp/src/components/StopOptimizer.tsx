/**
 * StopOptimizer — the Shop tab's "Plan my trip": the best plan for this list,
 * what single stores would cost, then the choices behind it (distance, stops,
 * day, memberships). It is worked out live from the list's basket analysis,
 * never a snapshot, so an edit or a price refresh can't leave a stale
 * recommendation on screen.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { solvePlan, suggestPlan, type BasketAnalysis, type BasketItem } from '../pricing/basket';
import { toTripPlan } from '../pricing/trip-plan';
import { MEMBERSHIP_STORES, type MembershipStore } from '../pricing/membership-stores';
import { DRIVING_RADIUS_OPTIONS_KM } from '../pricing/driving-radius';
import { StoreLogo } from '../pricing/store-branding';
import { useActiveTheme } from '../state/useThemeStore';
import Segmented from './Segmented';
import TripPlanSheet from './TripPlanSheet';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

export type ShoppingDay = 'today' | 'tomorrow' | 'week';

export interface PlanOptions {
  maxStops: number;
  shoppingDay: ShoppingDay;
  /** Confirmed memberships, e.g. ['costco'] */
  memberships: string[];
  /** Farthest the person will drive, in km */
  radiusKm: number;
  /** "Sale only" holds are needed now — fulfilment is incomplete without them */
  requireHeld: boolean;
}

/** What the priced part of the list costs at one store. */
export interface StoreTotal {
  storeId: string;
  storeName: string;
  total: number;
  coveredCount: number;
  totalCount: number;
}

interface StopOptimizerProps {
  /** Basket lines the analysis was built from */
  items: BasketItem[];
  analysis: BasketAnalysis;
  storeNameMap: Record<string, string>;
  options: PlanOptions;
  onChangeOptions: (options: PlanOptions) => void;
  /** Each store on its own, most items first */
  stores: StoreTotal[];
  /** Clock the analysis was evaluated at */
  now: number;
  /** Shop this plan: the list sorted by its stores. */
  onStart: (storeIds: string[]) => void;
  /** Prices are still being looked up */
  loading?: boolean;
  /** Membership stores to ask about (default: Costco only) */
  membershipStores?: MembershipStore[];
  /** Shown when nearby prices were left out for being beyond the radius */
  radiusNotice?: string | null;
}

const STOP_CHOICES = [1, 2, 3].map((n) => ({
  value: n,
  label: String(n),
  accessibilityLabel: n === 1 ? 'At most 1 stop' : `At most ${n} stops`,
}));
const RADIUS_CHOICES = DRIVING_RADIUS_OPTIONS_KM.map((km) => ({
  value: km as number,
  label: String(km),
  accessibilityLabel: `${km} kilometres`,
}));
const DAY_CHOICES: { value: ShoppingDay; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'week', label: 'This week' },
];

const money = (n: number) => `$${n.toFixed(2)}`;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

export default function StopOptimizer({
  items,
  analysis,
  storeNameMap,
  options,
  onChangeOptions,
  stores,
  now,
  onStart,
  loading = false,
  membershipStores = MEMBERSHIP_STORES.filter((m) => m.id === 'costco'),
  radiusNotice = null,
}: StopOptimizerProps) {
  const [showPrices, setShowPrices] = useState(false);
  const theme = themeColors[useActiveTheme()];
  const setOption = useCallback(
    <K extends keyof PlanOptions>(key: K, value: PlanOptions[K]) => onChangeOptions({ ...options, [key]: value }),
    [options, onChangeOptions],
  );

  const plan = useMemo(() => {
    const ctx = { requireHeldItems: options.requireHeld };
    return toTripPlan(
      items,
      suggestPlan(analysis, options.maxStops, ctx),
      solvePlan(analysis, 1, ctx),
      storeNameMap,
      now,
    );
  }, [items, analysis, options.maxStops, options.requireHeld, storeNameMap, now]);

  const hasPlan = plan.costedCount > 0;
  const saving = hasPlan && plan.numStops > 1 && plan.savings !== null && plan.savings >= 0.01 ? plan.savings : 0;
  const left = plan.unassigned.length;
  const others = stores.filter((st) => plan.numStops > 1 || st.storeId !== plan.stops[0]?.storeId).slice(0, 3);
  // The cheapest split was skipped because it saves too little: say so.
  const skipped = useMemo(() => {
    if (!hasPlan) return 0;
    const ctx = { requireHeldItems: options.requireHeld };
    const cheapest = solvePlan(analysis, options.maxStops, ctx);
    return cheapest.costedCount === plan.costedCount && cheapest.storeIds.length > plan.numStops
      ? plan.totalCost - cheapest.totalCents / 100
      : 0;
  }, [analysis, hasPlan, options.maxStops, options.requireHeld, plan]);

  const card = [styles.card, { backgroundColor: theme.cardBg }];
  const cardTitle = [styles.cardTitle, { color: theme.title }];
  const optionLabel = [styles.optionLabel, { color: theme.secondaryText }];
  const check = (label: string, checked: boolean, onPress: () => void) => (
    <TouchableOpacity
      key={label}
      style={styles.check}
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
    >
      <Ionicons
        name={checked ? 'checkbox' : 'square-outline'}
        size={24}
        color={checked ? theme.primary : theme.secondaryText}
      />
      <Text style={[styles.checkText, { color: theme.text }]}>{label}</Text>
    </TouchableOpacity>
  );
  const toggleMembership = (id: string) =>
    setOption(
      'memberships',
      options.memberships.includes(id) ? options.memberships.filter((m) => m !== id) : [...options.memberships, id],
    );

  return (
    <View style={styles.container}>
      {saving > 0 ? (
        <View style={[styles.savePill, { backgroundColor: theme.savingsBg }]}>
          <Text style={[styles.saveText, { color: theme.savingsText }]}>Save {money(saving)} vs one store</Text>
        </View>
      ) : null}

      {hasPlan ? (
        <View style={[styles.plan, { backgroundColor: theme.cardBg }]}>
          <View style={[styles.planHeader, { backgroundColor: theme.sectionBg }]}>
            <Text style={[styles.planTitle, { color: theme.title }]}>{plan.numStops === 1 ? 'Best plan: one stop' : `Best plan: ${plan.numStops} stops`}</Text>
            <MaterialCommunityIcons name="map-marker-path" size={28} color={theme.coral} />
          </View>
          {plan.stops.map((stop) => (
            <View key={stop.storeId} style={[styles.stop, { borderBottomColor: theme.divider }]}>
              <StoreLogo storeId={stop.storeId} size={32} />
              <View style={styles.flex}>
                <Text style={[styles.stopName, { color: theme.text }]} numberOfLines={2}>{stop.storeName}</Text>
                <Text style={[styles.stopCount, { color: theme.secondaryText }]}>{count(stop.items.length, 'item')}</Text>
              </View>
              <Text style={[styles.stopTotal, { color: theme.text }]}>{money(stop.subtotal)}</Text>
            </View>
          ))}
          <View style={styles.total}>
            <Text style={[styles.planTitle, styles.flex, { color: theme.title }]}>
              {plan.claim === 'verified' ? 'Total' : 'Estimated total'}
            </Text>
            <Text style={[styles.totalValue, { color: theme.title }]}>{money(plan.totalCost)}</Text>
          </View>
          {left > 0 || plan.held.length > 0 ? (
            <Text style={[styles.planNote, { color: theme.secondaryText }]}>
              {[
                left > 0 ? `No price yet for ${count(left, 'item')}, so ${left === 1 ? "it isn't" : "they aren't"} in the total.` : null,
                plan.held.length > 0 ? `${count(plan.held.length, 'item')} waiting for a sale.` : null,
              ].filter(Boolean).join(' ')}
            </Text>
          ) : null}
          {skipped >= 0.01 ? (
            <Text style={[styles.planNote, { color: theme.secondaryText }]}>
              A second stop would save only {money(skipped)}, so it isn't worth the drive.
            </Text>
          ) : null}
        </View>
      ) : (
        <View style={card}>
          <Text style={cardTitle}>
            {items.length === 0 ? 'Your list is empty' : loading ? 'Looking for prices…' : 'No prices for this list yet'}
          </Text>
          <Text style={[styles.note, { color: theme.secondaryText, marginTop: 0 }]}>
            {items.length === 0
              ? 'Add a few things and the best place to buy them shows up here.'
              : loading
                ? 'This takes a few seconds.'
                : 'Nearby stores have no match for these items right now. Try driving a little farther, or simpler names like "milk".'}
          </Text>
        </View>
      )}

      {hasPlan ? (
        <>
          <TouchableOpacity
            style={[styles.start, { backgroundColor: theme.primary }]}
            onPress={() => onStart(plan.stops.map((s) => s.storeId))}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Start shopping"
          >
            <Text style={[styles.startText, { color: theme.onPrimary }]}>Start shopping</Text>
            <Ionicons name="arrow-forward" size={22} color={theme.onPrimary} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.link} onPress={() => setShowPrices(true)} accessibilityRole="button">
            <Text style={[styles.linkText, { color: theme.title }]}>See every price</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {hasPlan && others.length > 0 ? (
        <View style={card}>
          <Text style={cardTitle}>Or go to one store</Text>
          {others.map((st) => (
            <TouchableOpacity
              key={st.storeId}
              style={styles.other}
              onPress={() => onStart([st.storeId])}
              accessibilityRole="button"
              accessibilityLabel={`Shop at ${st.storeName}, ${money(st.total)} for ${st.coveredCount} of ${st.totalCount} items`}
            >
              <StoreLogo storeId={st.storeId} size={32} />
              <View style={styles.flex}>
                <Text style={[styles.stopName, { color: theme.text }]} numberOfLines={2}>{st.storeName}</Text>
                <Text style={[styles.stopCount, { color: theme.secondaryText }]}>
                  {st.coveredCount === st.totalCount
                    ? count(st.totalCount, 'item')
                    : `Prices for ${st.coveredCount} of ${st.totalCount} items`}
                </Text>
              </View>
              <Text style={[styles.stopTotal, { color: theme.text }]}>{money(st.total)}</Text>
              <Ionicons name="chevron-forward" size={18} color={theme.secondaryText} />
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      <View style={card}>
        <Text style={cardTitle}>Your trip</Text>
        <Text style={optionLabel}>How far you'll drive, in km</Text>
        <Segmented options={RADIUS_CHOICES} value={options.radiusKm} onChange={(km) => setOption('radiusKm', km)} />
        {radiusNotice ? <Text style={[styles.note, { color: theme.secondaryText }]}>{radiusNotice}</Text> : null}
        <Text style={optionLabel}>Most stops</Text>
        <Segmented
          options={STOP_CHOICES}
          value={Math.min(options.maxStops, STOP_CHOICES.length)}
          onChange={(n) => setOption('maxStops', n)}
        />
        <Text style={optionLabel}>When you're going</Text>
        <Segmented options={DAY_CHOICES} value={options.shoppingDay} onChange={(d) => setOption('shoppingDay', d)} />
        <View style={styles.checks}>
          {membershipStores.map((m) =>
            check(`I have a ${m.name} membership`, options.memberships.includes(m.id), () => toggleMembership(m.id)),
          )}
          {check('Buy "sale only" items even at full price', options.requireHeld, () =>
            setOption('requireHeld', !options.requireHeld),
          )}
        </View>
      </View>

      <TripPlanSheet visible={showPrices && hasPlan} plan={plan} onClose={() => setShowPrices(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, paddingTop: 4, gap: 12 },
  flex: { flex: 1 },
  savePill: { alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 7, marginLeft: 4 },
  saveText: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24 },
  card: { borderRadius: 22, padding: 16 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24, marginBottom: 4 },
  optionLabel: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20, marginTop: 12, marginBottom: 6 },
  note: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, marginTop: 10 },
  other: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 6 },
  checks: { marginTop: 12 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  checkText: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, lineHeight: 21 },
  plan: { borderRadius: 22, overflow: 'hidden' },
  planHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  planTitle: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 26 },
  stop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stopName: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 22 },
  stopCount: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 19 },
  stopTotal: { fontFamily: fonts.bold, fontSize: 17, fontVariant: ['tabular-nums'] },
  total: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  totalValue: { fontFamily: fonts.extrabold, fontSize: 26, lineHeight: 32, fontVariant: ['tabular-nums'] },
  planNote: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingBottom: 14 },
  start: {
    minHeight: 56,
    borderRadius: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  startText: { fontFamily: fonts.bold, fontSize: 19 },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  linkText: { fontFamily: fonts.bold, fontSize: 16, textDecorationLine: 'underline' },
});
