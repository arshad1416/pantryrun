/**
 * TripPlanSheet — every price behind the plan: each stop's items with what
 * is bought and where the price came from, then anything left out and why,
 * then a total that says whether it is verified or an estimate.
 */

import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveTheme } from '../state/useThemeStore';
import type { TripPlan, TripPlanItem } from '../pricing/trip-plan';
import { describeReason } from '../pricing/basket';
import { usefulBreakdown } from '../pricing/quantity';
import { navigateToStore } from '../utils/storeNavigation';
import { StoreLogo } from '../pricing/store-branding';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface TripPlanSheetProps {
  visible: boolean;
  plan: TripPlan;
  onClose: () => void;
}

function quantityLabel(item: TripPlanItem): string {
  if (item.quantity === null) return '';
  return item.quantity !== 1 || item.unit ? ` · ${item.quantity}${item.unit ? ` ${item.unit}` : ''}` : '';
}

export default function TripPlanSheet({ visible, plan, onClose }: TripPlanSheetProps) {
  const theme = themeColors[useActiveTheme()];
  const insets = useSafeAreaInsets();

  const claimNote =
    plan.claim === 'verified'
      ? 'The lowest total for this many stops, from checked prices.'
      : plan.claim === 'estimate'
        ? 'An estimate: some prices are a few days old, or came from other shoppers.'
        : 'Some items have no price yet, so this is only part of your list.';

  const leftOut = (title: string, rows: TripPlanItem[]) =>
    rows.length > 0 ? (
      <View style={[styles.card, styles.cardPad, { backgroundColor: theme.cardBg }]}>
        <Text style={[styles.leftOutTitle, { color: theme.title }]}>{title}</Text>
        {rows.map((item) => (
          <View key={item.itemId} style={styles.leftOutRow}>
            <Text style={[styles.itemName, { color: theme.text }]}>{item.itemName}{quantityLabel(item)}</Text>
            {item.reasons?.length ? (
              <Text style={[styles.detail, { color: theme.secondaryText }]}>{item.reasons.map(describeReason).join(', ')}</Text>
            ) : null}
          </View>
        ))}
      </View>
    ) : null;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: theme.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { backgroundColor: theme.bg }]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.title }]} accessibilityRole="header">Every price</Text>
            <TouchableOpacity onPress={onClose} style={styles.close} accessibilityRole="button" accessibilityLabel="Close prices">
              <Ionicons name="close" size={26} color={theme.title} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
            {plan.stops.map((stop) => (
              <View key={stop.storeId} style={[styles.card, { backgroundColor: theme.cardBg }]}>
                <View style={[styles.stopHeader, { backgroundColor: theme.sectionBg }]}>
                  <StoreLogo storeId={stop.storeId} size={24} />
                  <Text style={[styles.stopName, { color: theme.title }]} numberOfLines={2}>{stop.storeName}</Text>
                  <TouchableOpacity
                    style={styles.directions}
                    onPress={() => navigateToStore(stop.storeName)}
                    accessibilityRole="button"
                    accessibilityLabel={`Directions to ${stop.storeName}`}
                  >
                    <Ionicons name="navigate-outline" size={18} color={theme.title} />
                    <Text style={[styles.directionsText, { color: theme.title }]}>Directions</Text>
                  </TouchableOpacity>
                </View>
                {stop.items.map((item) => (
                  <View key={item.itemId} style={[styles.itemRow, { borderBottomColor: theme.divider }]}>
                    <View style={styles.flex}>
                      <Text style={[styles.itemName, { color: theme.text }]}>{item.itemName}{quantityLabel(item)}</Text>
                      <Text style={[styles.detail, { color: theme.secondaryText }]}>
                        {[usefulBreakdown(item.breakdown), item.purchased ? `You get ${item.purchased}` : null, item.evidence]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </View>
                    <Text style={[styles.price, { color: theme.text }]}>${(item.lineTotal ?? 0).toFixed(2)}</Text>
                  </View>
                ))}
                <View style={styles.sumRow}>
                  <Text style={[styles.itemName, styles.flex, { color: theme.secondaryText }]}>Subtotal</Text>
                  <Text style={[styles.price, { color: theme.text }]}>${stop.subtotal.toFixed(2)}</Text>
                </View>
              </View>
            ))}

            {leftOut('Waiting for a sale', plan.held)}
            {leftOut('No price yet', plan.unassigned)}

            <View style={[styles.card, styles.cardPad, { backgroundColor: theme.cardBg }]}>
              <View style={styles.totalRow}>
                <Text style={[styles.leftOutTitle, styles.flex, { color: theme.title }]}>
                  {plan.claim === 'verified' ? 'Total' : 'Estimated total'}
                </Text>
                <Text style={[styles.total, { color: theme.title }]}>${plan.totalCost.toFixed(2)}</Text>
              </View>
              <Text style={[styles.detail, { color: theme.secondaryText }]}>{claimNote}</Text>
              {plan.numStops > 1 ? (
                <Text style={[styles.detail, { color: theme.secondaryText }]}>
                  {plan.savings === null
                    ? "No single store has all of these, so there's no one-store total to compare."
                    : `$${plan.savings.toFixed(2)} less than the best single store, before gas.`}
                </Text>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  sheet: { height: '88%', borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 22, paddingRight: 10, paddingTop: 12, paddingBottom: 6 },
  title: { flex: 1, fontFamily: fonts.extrabold, fontSize: 28, lineHeight: 36 },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: 16, gap: 12 },
  card: { borderRadius: 22, overflow: 'hidden' },
  cardPad: { padding: 16 },
  stopHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 16, paddingRight: 8, minHeight: 52 },
  stopName: { flex: 1, fontFamily: fonts.bold, fontSize: 18, lineHeight: 23 },
  directions: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 48, paddingHorizontal: 8 },
  directionsText: { fontFamily: fonts.bold, fontSize: 15 },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  itemName: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 21 },
  detail: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 19, marginTop: 2 },
  price: { fontFamily: fonts.bold, fontSize: 16, fontVariant: ['tabular-nums'] },
  sumRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 },
  leftOutTitle: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24 },
  leftOutRow: { marginTop: 8 },
  totalRow: { flexDirection: 'row', alignItems: 'center' },
  total: { fontFamily: fonts.extrabold, fontSize: 26, lineHeight: 32, fontVariant: ['tabular-nums'] },
});
