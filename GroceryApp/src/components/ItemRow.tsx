/**
 * ItemRow — Renders a single grocery item as a rounded card: check circle,
 * item picture, name and amount, brand/notes, price, who added it, and
 * bidirectional swipe gestures:
 *   - Swipe right → Check / Uncheck
 *   - Swipe left  → Delete
 */

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  PanResponder,
  Dimensions,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from 'react-native';
import type { GroceryItem } from '../types';
import type { PriceResult } from '../pricing/types';
import type { LineOption } from '../pricing/basket';
import { biggerPackNote, formatCents, usefulBreakdown } from '../pricing/quantity';
import type { CheaperBrand } from '../pricing/smart-swap';
import { useActiveTheme } from '../state/useThemeStore';
import { useFamilyStore } from '../state/useFamilyStore';
import { themeColors } from './groceryTheme';
import { listRowPalette } from './listRowTheme';
import { Ionicons } from '@expo/vector-icons';
import ItemIcon from './ItemIcon';
import CheckOffAnimation from './CheckOffAnimation';
import {
  clampSwipeTranslation,
  resolveSwipeOutcome,
  shouldClaimHorizontalSwipe,
  SWIPE_ACTION_THRESHOLD,
} from './swipeGesture';
import { memberColor } from '../utils/memberColor';
import { fonts } from './typography';
import { quantityLabel } from '../utils/quantityLabel';

export interface ItemRowProps {
  item: GroceryItem;
  /** `checked` is what the person meant; without it the tick just flips. */
  onToggle: (id: string, checked?: boolean) => void;
  onPress: (item: GroceryItem) => void;
  onLongPress?: (id: string, name: string) => void;
  onDelete?: (id: string, name: string) => void;
  price?: PriceResult | null;
  /**
   * The costed line: what buying this item's quantity costs at the chosen
   * store. Shown instead of the offer's bare price, which may be per lb or
   * per package and read as the cost of the whole line.
   */
  line?: LineOption | null;
  priceLoading?: boolean;
  /** Smart Swap (Plus): a cheaper brand of the same product, if one is known. */
  cheaperSwap?: CheaperBrand | null;
  /** Apply the cheaper brand to the item. */
  onSwapBrand?: (id: string, brand: string) => void;
}

/** Deep enough that white initials pass 4.5:1 on each. */
/** How long a tapped item shows its tick before moving to "In the cart". */
const TICK_HOLD_MS = 420;
/** Then the row closes up, so the rows below glide instead of jumping. */
const CLOSE_MS = 180;
/** If a closed row is still here after this, the change failed: show it again. */
const REOPEN_MS = 1500;

const ItemRow = memo(function ItemRow({
  item,
  onToggle,
  onPress,
  onLongPress,
  onDelete,
  price,
  line,
  priceLoading,
  cheaperSwap,
  onSwapBrand,
}: ItemRowProps) {
  const activeTheme = useActiveTheme();
  const theme = activeTheme === 'dark' ? themeColors.dark : themeColors.light;
  const isDark = activeTheme === 'dark';
  const palette = listRowPalette(isDark);

  // Who added it, when it was someone else.
  const members = useFamilyStore((st) => st.members);
  const activeMemberId = useFamilyStore((st) => st.activeMemberId);
  const addedByName = item.addedBy === activeMemberId ? null : (members[item.addedBy]?.displayName ?? null);

  // Animation values
  const translateX = useRef(new Animated.Value(0)).current;
  const isSwiping = useRef(false);
  const isDismissing = useRef(false);
  const rowHeight = useRef(0);
  const closing = useRef(new Animated.Value(1)).current;
  const [closingFrom, setClosingFrom] = useState<number | null>(null);
  const reopenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stable refs so PanResponder never operates on stale item props or callbacks
  const itemRef = useRef(item);
  const onToggleRef = useRef(onToggle);
  const onPressRef = useRef(onPress);
  const onLongPressRef = useRef(onLongPress);
  const onDeleteRef = useRef(onDelete);
  itemRef.current = item;
  onToggleRef.current = onToggle;
  onPressRef.current = onPress;
  onLongPressRef.current = onLongPress;
  onDeleteRef.current = onDelete;

  // A tapped item shows its tick for a moment before it leaves the list, so
  // people see what they checked. The change is never lost: leaving the
  // screen mid-tick applies it at once.
  const [ticking, setTicking] = useState(false);
  const tickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // What the row will do once it has closed; also run if it unmounts first.
  const afterClose = useRef<(() => void) | null>(null);
  const finishClose = useCallback(() => {
    const apply = afterClose.current;
    afterClose.current = null;
    apply?.();
  }, []);
  const reopen = useCallback(() => {
    if (reopenTimer.current) clearTimeout(reopenTimer.current);
    reopenTimer.current = null;
    isDismissing.current = false;
    isSwiping.current = false;
    closing.setValue(1);
    translateX.setValue(0);
    setClosingFrom(null);
    setTicking(false);
  }, [closing, translateX]);
  const closeRow = useCallback(
    (apply: () => void) => {
      afterClose.current = apply;
      isDismissing.current = true;
      setClosingFrom(rowHeight.current);
      Animated.timing(closing, { toValue: 0, duration: CLOSE_MS, useNativeDriver: false }).start(({ finished }) => {
        if (!finished) return;
        finishClose();
        reopenTimer.current = setTimeout(reopen, REOPEN_MS);
      });
    },
    [closing, finishClose, reopen],
  );
  const closeRowRef = useRef(closeRow);
  closeRowRef.current = closeRow;
  const applyCheck = useCallback(() => {
    if (tickTimer.current) clearTimeout(tickTimer.current);
    tickTimer.current = null;
    // Always a check: someone else may have checked it during the hold, and
    // flipping it then would put it back on everyone's list.
    onToggleRef.current(itemRef.current.id, true);
  }, []);
  const handleCheckTap = useCallback(() => {
    if (tickTimer.current) {
      // Tapped again before it left: changed their mind.
      clearTimeout(tickTimer.current);
      tickTimer.current = null;
      setTicking(false);
      return;
    }
    if (itemRef.current.isChecked) {
      onToggleRef.current(itemRef.current.id, false);
      return;
    }
    setTicking(true);
    tickTimer.current = setTimeout(() => {
      tickTimer.current = null;
      closeRow(applyCheck);
    }, TICK_HOLD_MS);
  }, [applyCheck, closeRow]);
  useEffect(
    () => () => {
      if (tickTimer.current) applyCheck();
      if (reopenTimer.current) clearTimeout(reopenTimer.current);
      finishClose();
    },
    [applyCheck, finishClose],
  );
  const shownChecked = item.isChecked || ticking;

  // Reset the row when it shows another item or the item is checked/unchecked
  useEffect(() => {
    reopen();
  }, [item.id, item.isChecked, reopen]);

  const resetSwipe = useCallback(() => {
    Animated.spring(translateX, {
      toValue: 0,
      useNativeDriver: true,
      tension: 180,
      friction: 20,
    }).start();
  }, [translateX]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponder: (
        _: GestureResponderEvent,
        gesture: PanResponderGestureState,
      ) =>
        !isDismissing.current &&
        shouldClaimHorizontalSwipe(gesture.dx, gesture.dy, {
          canSwipeLeft: Boolean(onDeleteRef.current),
          canSwipeRight: true,
        }),
      onMoveShouldSetPanResponderCapture: (
        _: GestureResponderEvent,
        gesture: PanResponderGestureState,
      ) =>
        !isDismissing.current &&
        shouldClaimHorizontalSwipe(gesture.dx, gesture.dy, {
          canSwipeLeft: Boolean(onDeleteRef.current),
          canSwipeRight: true,
        }),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        isSwiping.current = true;
      },
      onPanResponderMove: (
        _: GestureResponderEvent,
        gesture: PanResponderGestureState,
      ) => {
        translateX.setValue(
          clampSwipeTranslation(gesture.dx, {
            canSwipeLeft: Boolean(onDeleteRef.current),
            canSwipeRight: true,
          }),
        );
      },
      onPanResponderRelease: (
        _: GestureResponderEvent,
        gesture: PanResponderGestureState,
      ) => {
        const caps = {
          canSwipeLeft: Boolean(onDeleteRef.current),
          canSwipeRight: true,
        };
        const outcome = resolveSwipeOutcome(gesture.dx, gesture.vx, caps);

        if (outcome === 'delete' && onDeleteRef.current) {
          isDismissing.current = true;
          const screenWidth = Math.max(Dimensions.get('window').width || 0, 320);
          Animated.timing(translateX, {
            toValue: -screenWidth,
            duration: 160,
            useNativeDriver: true,
          }).start(() => {
            closeRowRef.current(() => onDeleteRef.current?.(itemRef.current.id, itemRef.current.name));
          });
        } else if (outcome === 'toggle') {
          resetSwipe();
          onToggleRef.current(itemRef.current.id);
        } else {
          resetSwipe();
        }

        setTimeout(() => {
          isSwiping.current = false;
        }, 0);
      },
      onPanResponderTerminate: () => {
        resetSwipe();
        setTimeout(() => {
          isSwiping.current = false;
        }, 0);
      },
    }),
  ).current;

  const amount = quantityLabel(item.quantity, item.unit);
  // What the price covers, when that isn't plain from the row itself.
  const priceNote = line
    ? usefulBreakdown(line.purchase.breakdown) ?? biggerPackNote(item.quantity, item.unit, line.purchase)
    : null;

  return (
    <Animated.View
      style={[
        styles.swipeContainer,
        closingFrom !== null && {
          height: closing.interpolate({ inputRange: [0, 1], outputRange: [0, closingFrom] }),
          marginBottom: closing.interpolate({ inputRange: [0, 1], outputRange: [0, ROW_GAP] }),
          opacity: closing,
        },
      ]}
      onLayout={(e) => {
        if (closingFrom === null) rowHeight.current = e.nativeEvent.layout.height;
      }}
      accessibilityHint="Swipe right to check or uncheck, swipe left to delete"
    >
      {/* Left backdrop — revealed on swipe right (Check / Uncheck) */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.swipeBackdrop,
          styles.swipeBackdropLeft,
          {
            backgroundColor: item.isChecked ? theme.info : palette.action,
            opacity: translateX.interpolate({
              inputRange: [0, 8, 28],
              outputRange: [0, 0, 1],
              extrapolate: 'clamp',
            }),
          },
        ]}
      >
        <Animated.View
          style={[
            styles.swipeActionContent,
            {
              transform: [
                {
                  scale: translateX.interpolate({
                    inputRange: [
                      0,
                      SWIPE_ACTION_THRESHOLD * 0.75,
                      SWIPE_ACTION_THRESHOLD,
                    ],
                    outputRange: [0.85, 1, 1.12],
                    extrapolate: 'clamp',
                  }),
                },
              ],
            },
          ]}
        >
          <Ionicons
            name={item.isChecked ? 'arrow-undo' : 'checkmark-circle'}
            size={22}
            color="#FFFFFF"
          />
          <Text style={styles.swipeActionLabel}>
            {item.isChecked ? 'Uncheck' : 'Check'}
          </Text>
        </Animated.View>
      </Animated.View>

      {/* Right backdrop — revealed on swipe left (Delete) */}
      {onDelete ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.swipeBackdrop,
            styles.swipeBackdropRight,
            {
              backgroundColor: theme.dangerFill,
              opacity: translateX.interpolate({
                inputRange: [-28, -8, 0],
                outputRange: [1, 0, 0],
                extrapolate: 'clamp',
              }),
            },
          ]}
        >
          <Animated.View
            style={[
              styles.swipeActionContent,
              {
                transform: [
                  {
                    scale: translateX.interpolate({
                      inputRange: [
                        -SWIPE_ACTION_THRESHOLD,
                        -SWIPE_ACTION_THRESHOLD * 0.75,
                        0,
                      ],
                      outputRange: [1.12, 1, 0.85],
                      extrapolate: 'clamp',
                    }),
                  },
                ],
              },
            ]}
          >
            <Ionicons name="trash" size={22} color="#FFFFFF" />
            <Text style={styles.swipeActionLabel}>Delete</Text>
          </Animated.View>
        </Animated.View>
      ) : null}

      {/* Foreground opaque sliding card */}
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.itemRow,
          {
            backgroundColor: palette.cardBg,
            transform: [{ translateX }],
          },
        ]}
      >
        <View style={[styles.itemRowInner, item.isChecked && styles.itemRowChecked]}>
          {/* Checkbox touch target: 48px wide, full row height; 32px circle */}
          <TouchableOpacity
            style={styles.checkboxTouch}
            onPress={() => {
              if (isSwiping.current || isDismissing.current) return;
              handleCheckTap();
            }}
            activeOpacity={0.8}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: shownChecked }}
            accessibilityLabel={
              item.isChecked
                ? `${item.name}, checked off`
                : `${item.name}, not checked off`
            }
          >
            <CheckOffAnimation
              checked={shownChecked}
              color={palette.action}
              borderColor={palette.control}
              tickColor={palette.onAction}
            />
          </TouchableOpacity>

          {/* Row Content Touch Target */}
          <TouchableOpacity
            style={styles.rowContentTouch}
            onPress={() => {
              if (isSwiping.current || isDismissing.current) return;
              onPressRef.current(itemRef.current);
            }}
            onLongPress={() => {
              if (isSwiping.current || isDismissing.current) return;
              if (onLongPressRef.current) {
                onLongPressRef.current(itemRef.current.id, itemRef.current.name);
              } else {
                onDeleteRef.current?.(itemRef.current.id, itemRef.current.name);
              }
            }}
            activeOpacity={0.7}
          >
            <View>
              <ItemIcon name={item.name} tileColor={palette.tileBg} />
              {addedByName ? (
                <View
                  style={[
                    styles.memberDot,
                    { backgroundColor: memberColor(item.addedBy, Object.values(members)), borderColor: theme.cardBg },
                  ]}
                  accessible
                  accessibilityLabel={`Added by ${addedByName}`}
                >
                  <Text style={styles.memberInitial} maxFontSizeMultiplier={1}>
                    {addedByName.trim().charAt(0).toUpperCase()}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Item info */}
            <View style={styles.itemInfo}>
              <Text
                style={[
                  styles.itemName,
                  { color: palette.text },
                  shownChecked && styles.itemNameChecked,
                ]}
                numberOfLines={2}
              >
                {item.name}
                {amount ? (
                  <Text style={[styles.itemAmount, { color: palette.secondaryText }]}>
                    {' ·\u00a0'}{amount}
                  </Text>
                ) : null}
              </Text>
              {item.notes ? (
                <Text
                  style={[styles.itemNotes, { color: palette.secondaryText }]}
                  numberOfLines={2}
                >
                  {item.notes}
                </Text>
              ) : null}
              {cheaperSwap && onSwapBrand && !item.isChecked ? (
                <TouchableOpacity
                  style={[styles.swapChip, { borderColor: palette.accent }]}
                  onPress={() => onSwapBrand(item.id, cheaperSwap.brand)}
                  hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityHint="Sets this item's brand for the whole family"
                  accessibilityLabel={`Swap to ${cheaperSwap.brand} at ${cheaperSwap.storeName}, saves ${formatCents(Math.round(cheaperSwap.saving * 100))}`}
                >
                  <Ionicons name="swap-horizontal" size={12} color={palette.accent} />
                  <Text style={[styles.swapChipText, { color: palette.accent }]} numberOfLines={1}>
                    Swap: {cheaperSwap.brand} · save {formatCents(Math.round(cheaperSwap.saving * 100))}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Price and sale label */}
            <View style={styles.trailing}>
              {line && !priceLoading ? (
                <View style={styles.priceContainer}>
                  <Text style={[styles.priceText, { color: palette.accent }]}>
                    {formatCents(line.purchase.costCents)}
                  </Text>
                  {priceNote ? (
                    <Text
                      style={[styles.priceBreakdown, { color: palette.secondaryText }]}
                      numberOfLines={1}
                    >
                      {priceNote}
                    </Text>
                  ) : null}
                </View>
              ) : price && !priceLoading ? (
                <View style={styles.priceContainer}>
                  <Text style={[styles.priceText, { color: palette.accent }]}>
                    ${price.price.toFixed(2)}
                  </Text>
                </View>
              ) : null}
              {!priceLoading && (line?.offer ?? price)?.saleInfo ? (
                <View style={[styles.saleChip, { backgroundColor: palette.savings }]}>
                  <Ionicons name="pricetag" size={12} color="#2A0A05" />
                  <Text style={styles.saleChipText}>Sale</Text>
                </View>
              ) : null}
            </View>
          </TouchableOpacity>
        </View>
      </Animated.View>
    </Animated.View>
  );
});

export default ItemRow;

const ROW_GAP = 8;

const styles = StyleSheet.create({
  swipeContainer: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 20,
    marginHorizontal: 16,
    marginBottom: ROW_GAP,
  },
  swipeBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  swipeBackdropLeft: {
    justifyContent: 'flex-start',
  },
  swipeBackdropRight: {
    justifyContent: 'flex-end',
  },
  swipeActionContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  swipeActionLabel: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: fonts.bold,
  },
  itemRow: {
    borderRadius: 20,
    minHeight: 64,
  },
  itemRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 4,
    paddingRight: 12,
  },
  itemRowChecked: {
    opacity: 0.6,
  },
  checkboxTouch: {
    width: 48,
    minHeight: 64,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowContentTouch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    paddingVertical: 10,
    gap: 12,
  },
  itemInfo: {
    flex: 1,
    gap: 2,
  },
  itemName: {
    fontSize: 17,
    fontFamily: fonts.semibold,
  },
  itemAmount: {
    fontSize: 16,
    fontFamily: fonts.regular,
  },
  itemNameChecked: {
    textDecorationLine: 'line-through',
  },
  itemNotes: {
    fontFamily: fonts.regular,
    fontSize: 14,
  },
  trailing: {
    alignItems: 'flex-end',
    gap: 4,
    maxWidth: 120,
  },
  priceContainer: {
    alignItems: 'flex-end',
  },
  priceText: {
    fontSize: 17,
    fontFamily: fonts.bold,
  },
  priceBreakdown: {
    fontFamily: fonts.regular,
    fontSize: 12,
  },
  saleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  saleChipText: {
    color: '#2A0A05',
    fontSize: 12,
    fontFamily: fonts.bold,
  },
  swapChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginTop: 4,
  },
  swapChipText: {
    fontSize: 12,
    fontFamily: fonts.bold,
  },
  memberDot: {
    position: 'absolute',
    right: -7,
    bottom: -5,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  memberInitial: {
    color: '#FFFFFF',
    fontSize: 11,
    lineHeight: 14,
    fontFamily: fonts.bold,
  },
});
