/**
 * TripPlanSheet — bottom sheet showing the optimized trip plan.
 *
 * Displays:
 *  - Per-stop sections: store name, items with line totals and where each
 *    price came from, subtotal
 *  - Each line's evidence, amount bought and arithmetic ("2 × $2.99 · 680 g")
 *  - "Held" section for sale-only items with no qualifying sale
 *  - "Not in this total" section for items without a usable offer, with why
 *  - Total row that says whether the plan is complete, and whether it is a
 *    verified result or an estimate; merchandise savings vs. the best
 *    single-store trip only when that trip prices exactly the same lines
 */

import React, { useRef } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  PanResponder,
  Animated,
  Dimensions,
} from 'react-native';
import { useActiveTheme } from '../state/useThemeStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TripPlan, TripPlanItem } from '../pricing/trip-plan';
import { describeReason } from '../pricing/basket';
import { navigateToStore } from '../utils/storeNavigation';
import { StoreLogo } from '../pricing/store-branding';

interface TripPlanSheetProps {
  visible: boolean;
  plan: TripPlan | null;
  onClose: () => void;
}

import { themeColors } from './groceryTheme';
import { fonts } from './typography';

export default function TripPlanSheet({
  visible,
  plan,
  onClose,
}: TripPlanSheetProps) {
  const activeTheme = useActiveTheme();
  const theme = themeColors[activeTheme];
  const insets = useSafeAreaInsets();

  const { height: SCREEN_H } = Dimensions.get('window');
  const COLLAPSED = SCREEN_H * 0.4;
  const EXPANDED  = SCREEN_H * 0.95;
  const sheetHeight = useRef(new Animated.Value(COLLAPSED)).current;
  const committedHeight = useRef(COLLAPSED);
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 5,
      onPanResponderMove: (_, g) => {
        const newH = committedHeight.current - g.dy;
        const clamped = Math.max(COLLAPSED, Math.min(EXPANDED, newH));
        sheetHeight.setValue(clamped);
      },
      onPanResponderRelease: (_, g) => {
        const target = (committedHeight.current - g.dy) > (COLLAPSED + (EXPANDED - COLLAPSED) * 0.35)
          ? EXPANDED : COLLAPSED;
        committedHeight.current = target;
        Animated.spring(sheetHeight, {
          toValue: target,
          useNativeDriver: false,
          tension: 60, friction: 11,
        }).start();
      },
    }),
  ).current;

  if (!plan) return null;
  const qtyLabel = (item: TripPlanItem) =>
    item.quantity === null ? ' · qty ?' : item.quantity !== 1 || item.unit ? ` ×${item.quantity}${item.unit ? ` ${item.unit}` : ''}` : '';
  const totalLabel =
    plan.fulfillment === 'complete' ? (plan.claim === 'verified' ? 'Total' : 'Estimated Total')
      : plan.fulfillment === 'complete_with_holds'
        ? `${plan.claim === 'verified' ? 'Total' : 'Estimated Total'} (${plan.costedCount} of ${plan.totalCount}; ${plan.held.length} held)`
        : `Partial Total (${plan.costedCount} of ${plan.totalCount} items)`;
  const claimNote =
    plan.claim === 'verified'
      ? 'Cheapest plan for at most this many stores, from verified prices.'
      : plan.claim === 'estimate'
        ? 'Estimate — some prices are unverified (crowd-reported, last-known, or branch, channel or stock unknown).'
        : 'Not a complete basket, so it is not a cheapest-basket result.';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={[styles.overlay, { backgroundColor: theme.overlay }]}>
        <Animated.View style={[styles.sheet, { backgroundColor: theme.cardBg, height: sheetHeight }]}>
          {/* Drag handle */}
          <View style={styles.handleContainer} {...panResponder.panHandlers}>
            <View style={[styles.handleBar, { backgroundColor: theme.secondaryText }]} />
          </View>
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <View style={styles.headerLeft}>
              <Text style={[styles.headerTitle, { color: theme.text }]}>
                🗺️ Trip Plan
              </Text>
              <Text style={[styles.headerSubtitle, { color: theme.secondaryText }]}>
                {plan.numStops} {plan.numStops === 1 ? 'stop' : 'stops'}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={[styles.closeText, { color: theme.secondaryText }]}>
                ✕
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Stops */}
            {plan.stops.map((stop, idx) => (
              <View
                key={stop.storeId}
                style={[
                  styles.stopCard,
                  {
                    backgroundColor: theme.stopBg,
                    borderColor: theme.border,
                  },
                ]}
              >
                <View style={styles.stopHeader}>
                  <Text style={[styles.stopLabel, { color: theme.primary }]}>
                    Stop {idx + 1}
                  </Text>
                  <TouchableOpacity onPress={() => navigateToStore(stop.storeName)} style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <StoreLogo storeId={stop.storeId} size={24} />
                    <Text style={[styles.stopStore, { color: theme.primary, marginLeft: 6 }]}>
                      {stop.storeName}
                    </Text>
                    <Text style={{ fontFamily: fonts.regular, fontSize: 14, marginLeft: 4, color: theme.primary }}>📍</Text>
                  </TouchableOpacity>
                </View>

                {stop.items.map((item, itemIdx) => (
                  <View
                    key={item.itemId}
                    style={[
                      styles.itemRow,
                      itemIdx < stop.items.length - 1 && {
                        borderBottomColor: theme.divider,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                      },
                    ]}
                  >
                    <View style={styles.itemCell}>
                      <Text style={[styles.itemName, { color: theme.text }]} numberOfLines={1}>
                        {item.itemName}
                        {qtyLabel(item)}
                      </Text>
                      <Text style={[styles.itemEvidence, { color: theme.secondaryText }]} numberOfLines={2}>
                        {[
                          item.evidence,
                          item.breakdown,
                          item.purchased ? `buys ${item.purchased}` : null,
                          item.verified ? null : 'unverified',
                        ].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <Text style={[styles.itemPrice, { color: theme.text }]}>
                      ${(item.lineTotal ?? 0).toFixed(2)}
                    </Text>
                  </View>
                ))}

                <View
                  style={[
                    styles.subtotalRow,
                    { borderTopColor: theme.divider, backgroundColor: theme.subtotalBg },
                  ]}
                >
                  <Text style={[styles.subtotalLabel, { color: theme.secondaryText }]}>
                    Subtotal
                  </Text>
                  <Text style={[styles.subtotalValue, { color: theme.text }]}>
                    ${stop.subtotal.toFixed(2)}
                  </Text>
                </View>
              </View>
            ))}

            {/* Held: sale only, no qualifying sale */}
            {plan.held.length > 0 && (
              <View
                style={[
                  styles.unassignedCard,
                  { backgroundColor: theme.stopBg, borderColor: theme.border },
                ]}
              >
                <Text style={[styles.unassignedTitle, { color: theme.text }]}>
                  ⏸ Held — sale only, no qualifying sale
                </Text>
                {plan.held.map((item) => (
                  <Text key={item.itemId} style={[styles.unassignedItem, { color: theme.secondaryText }]}>
                    • {item.itemName}{qtyLabel(item)}
                    {item.reasons?.length ? ` — ${item.reasons.map(describeReason).join(', ')}` : ''}
                  </Text>
                ))}
              </View>
            )}

            {/* Unassigned */}
            {plan.unassigned.length > 0 && (
              <View
                style={[
                  styles.unassignedCard,
                  {
                    backgroundColor: theme.unassignedBg,
                    borderColor: theme.unassignedBorder,
                  },
                ]}
              >
                <Text style={[styles.unassignedTitle, { color: theme.unassignedText }]}>
                  ⚠️ Not in this total — no usable price
                </Text>
                {plan.unassigned.map((item) => (
                  <Text
                    key={item.itemId}
                    style={[styles.unassignedItem, { color: theme.unassignedText }]}
                  >
                    • {item.itemName}{qtyLabel(item)}
                    {item.reasons?.length ? ` — ${item.reasons.map(describeReason).join(', ')}` : ''}
                  </Text>
                ))}
              </View>
            )}

            {/* Totals */}
            <View style={[styles.totalCard, { borderColor: theme.border }]}>
              <View style={styles.totalRow}>
                <Text style={[styles.totalLabel, { color: theme.secondaryText }]}>
                  {totalLabel}
                </Text>
                <Text style={[styles.totalValue, { color: theme.text }]}>
                  ${plan.totalCost.toFixed(2)}
                </Text>
              </View>
              <Text style={[styles.savingsLabel, { color: theme.secondaryText, marginTop: 6 }]}>
                {claimNote}
              </Text>
              {plan.savings === null && plan.numStops > 1 && (
                <Text style={[styles.savingsLabel, { color: theme.secondaryText, marginTop: 6 }]}>
                  Savings unavailable — no single store prices the same items.
                </Text>
              )}
              {plan.savings !== null && plan.numStops > 1 && (
                <View
                  style={[styles.savingsRow, { backgroundColor: theme.savingsBg }]}
                >
                  <Text style={[styles.savingsLabel, { color: theme.savingsText }]}>
                    💰 vs best single store (groceries only, travel not included)
                  </Text>
                  <Text style={[styles.savingsValue, { color: theme.savingsText }]}>
                    ${plan.savings.toFixed(2)}
                  </Text>
                </View>
              )}
            </View>
          </ScrollView>

          {/* Footer */}
          <TouchableOpacity
            style={[styles.doneBtn, { backgroundColor: theme.primary, marginBottom: 16 + insets.bottom }]}
            onPress={onClose}
            activeOpacity={0.8}
          >
            <Text style={styles.doneText}>Done</Text>
          </TouchableOpacity>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: fonts.bold,
  },
  headerSubtitle: {
    fontFamily: fonts.regular,
    fontSize: 13,
    marginTop: 2,
  },
  closeBtn: {
    padding: 8,
  },
  closeText: {
    fontSize: 18,
    fontFamily: fonts.semibold,
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    padding: 16,
    paddingBottom: 8,
  },
  stopCard: {
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
    overflow: 'hidden',
  },
  stopHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 8,
  },
  stopLabel: {
    fontSize: 11,
    fontFamily: fonts.extrabold,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  stopStore: {
    fontSize: 15,
    fontFamily: fonts.semibold,
    flex: 1,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  itemCell: {
    flex: 1,
    marginRight: 12,
  },
  itemName: {
    fontFamily: fonts.regular,
    fontSize: 13,
  },
  itemEvidence: {
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: 1,
  },
  itemPrice: {
    fontSize: 13,
    fontFamily: fonts.semibold,
    fontVariant: ['tabular-nums'],
  },
  subtotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  subtotalLabel: {
    fontSize: 12,
    fontFamily: fonts.semibold,
  },
  subtotalValue: {
    fontSize: 14,
    fontFamily: fonts.bold,
    fontVariant: ['tabular-nums'],
  },
  unassignedCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
  },
  unassignedTitle: {
    fontSize: 13,
    fontFamily: fonts.bold,
    marginBottom: 6,
  },
  unassignedItem: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
  },
  totalCard: {
    borderTopWidth: 1,
    paddingTop: 12,
    marginTop: 4,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  totalLabel: {
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
  totalValue: {
    fontSize: 20,
    fontFamily: fonts.extrabold,
    fontVariant: ['tabular-nums'],
  },
  savingsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  savingsLabel: {
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
  savingsValue: {
    fontSize: 16,
    fontFamily: fonts.extrabold,
    fontVariant: ['tabular-nums'],
  },
  doneBtn: {
    marginHorizontal: 16,
    marginBottom: 24,
    marginTop: 8,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  doneText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontFamily: fonts.bold,
  },
  handleContainer: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  handleBar: {
    width: 40,
    height: 5,
    borderRadius: 2.5,
    opacity: 0.35,
  },
});
