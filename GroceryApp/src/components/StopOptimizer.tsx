/**
 * StopOptimizer — the Shop tab's "Plan my trip": how far, which memberships,
 * how many stops, and the best plan for this list. The plan is worked out
 * live from the same basket analysis as the store cards, never a snapshot, so
 * an edit or a price refresh can't leave a stale recommendation on screen.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { solvePlan, type BasketAnalysis, type BasketItem } from '../pricing/basket';
import { toTripPlan } from '../pricing/trip-plan';
import { MEMBERSHIP_STORES, type MembershipStore } from '../pricing/membership-stores';
import { DRIVING_RADIUS_OPTIONS_KM } from '../pricing/driving-radius';
import { StoreLogo } from '../pricing/store-branding';
import { useActiveTheme } from '../state/useThemeStore';
import RadiusMap from './RadiusMap';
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

interface StopOptimizerProps {
  /** Basket lines the analysis was built from */
  items: BasketItem[];
  analysis: BasketAnalysis;
  storeNameMap: Record<string, string>;
  options: PlanOptions;
  onChangeOptions: (options: PlanOptions) => void;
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
  now,
  onStart,
  loading = false,
  membershipStores = MEMBERSHIP_STORES.filter((m) => m.id === 'costco'),
  radiusNotice = null,
}: StopOptimizerProps) {
  const [showPrices, setShowPrices] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const theme = themeColors[useActiveTheme()];
  const setOption = useCallback(
    <K extends keyof PlanOptions>(key: K, value: PlanOptions[K]) => onChangeOptions({ ...options, [key]: value }),
    [options, onChangeOptions],
  );

  const plan = useMemo(() => {
    const ctx = { requireHeldItems: options.requireHeld };
    return toTripPlan(
      items,
      solvePlan(analysis, options.maxStops, ctx),
      solvePlan(analysis, 1, ctx),
      storeNameMap,
      now,
    );
  }, [items, analysis, options.maxStops, options.requireHeld, storeNameMap, now]);

  const hasPlan = plan.costedCount > 0;
  const saving = hasPlan && plan.numStops > 1 && plan.savings !== null && plan.savings >= 0.01 ? plan.savings : 0;
  const left = plan.unassigned.length;

  const card = [styles.card, { backgroundColor: theme.cardBg }];
  const cardTitle = [styles.cardTitle, { color: theme.title }];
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

      <View style={card}>
        <View style={styles.driveRow}>
          <View style={styles.flex}>
            <Text style={cardTitle}>How far will you drive?</Text>
            <Text style={[styles.radius, { color: theme.primary }]}>{options.radiusKm} km</Text>
          </View>
          <RadiusMap
            fraction={
              Math.max(0, RADIUS_CHOICES.findIndex((r) => r.value >= options.radiusKm)) / (RADIUS_CHOICES.length - 1)
            }
          />
        </View>
        <Segmented options={RADIUS_CHOICES} value={options.radiusKm} onChange={(km) => setOption('radiusKm', km)} />
        {radiusNotice ? <Text style={[styles.note, { color: theme.secondaryText }]}>{radiusNotice}</Text> : null}
      </View>

      <View style={styles.pair}>
        <View style={[card, styles.half]}>
          <Text style={cardTitle}>Memberships</Text>
          {membershipStores.map((m) => check(m.name, options.memberships.includes(m.id), () => toggleMembership(m.id)))}
        </View>
        <View style={[card, styles.half]}>
          <Text style={cardTitle}>Most stops</Text>
          <Segmented
            options={STOP_CHOICES}
            value={Math.min(options.maxStops, STOP_CHOICES.length)}
            onChange={(n) => setOption('maxStops', n)}
          />
        </View>
      </View>

      {hasPlan ? (
        <View style={[styles.plan, { backgroundColor: theme.cardBg }]}>
          <View style={[styles.planHeader, { backgroundColor: theme.sectionBg }]}>
            <Text style={[styles.planTitle, { color: theme.title }]}>Best plan: {count(plan.numStops, 'stop')}</Text>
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

      <TouchableOpacity
        style={styles.link}
        onPress={() => setShowMore((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: showMore }}
      >
        <Text style={[styles.linkText, { color: theme.title }]}>{showMore ? 'Fewer options' : 'More options'}</Text>
      </TouchableOpacity>
      {showMore ? (
        <View style={card}>
          <Text style={cardTitle}>When are you going?</Text>
          <Segmented options={DAY_CHOICES} value={options.shoppingDay} onChange={(d) => setOption('shoppingDay', d)} />
          <View style={styles.moreCheck}>
            {check('Buy "sale only" items even at full price', options.requireHeld, () =>
              setOption('requireHeld', !options.requireHeld),
            )}
          </View>
        </View>
      ) : null}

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
  cardTitle: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24, marginBottom: 8 },
  driveRow: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  radius: { fontFamily: fonts.extrabold, fontSize: 32, lineHeight: 40 },
  note: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, marginTop: 10 },
  pair: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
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
  moreCheck: { marginTop: 8 },
});
