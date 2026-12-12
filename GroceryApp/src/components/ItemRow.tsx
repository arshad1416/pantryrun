/**
 * ItemRow — Renders a single grocery item as a rounded card: check circle,
 * item picture, name, quantity stepper, brand/notes, price, who added it, and
 * bidirectional swipe gestures:
 *   - Swipe right → Check / Uncheck
 *   - Swipe left  → Delete
 */

import React, { memo, useCallback, useEffect, useRef } from 'react';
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
import { formatCents } from '../pricing/quantity';
import type { CheaperBrand } from '../pricing/smart-swap';
import { useActiveTheme } from '../state/useThemeStore';
import { useFamilyStore } from '../state/useFamilyStore';
import { themeColors } from './groceryTheme';
import { listRowPalette } from './listRowTheme';
import { Ionicons } from '@expo/vector-icons';
import QuantityStepper from './QuantityStepper';
import ItemIcon from './ItemIcon';
import CheckOffAnimation from './CheckOffAnimation';
import {
  clampSwipeTranslation,
  resolveSwipeOutcome,
  shouldClaimHorizontalSwipe,
  SWIPE_ACTION_THRESHOLD,
} from './swipeGesture';
import { fonts } from './typography';

export interface ItemRowProps {
  item: GroceryItem;
  onToggle: (id: string) => void;
  onPress: (item: GroceryItem) => void;
  onLongPress?: (id: string, name: string) => void;
  onDelete?: (id: string, name: string) => void;
  onMoveUp?: (id: string) => void;
  onMoveDown?: (id: string) => void;
  isFirst: boolean;
  isLast: boolean;
  price?: PriceResult | null;
  /**
   * The costed line: what buying this item's quantity costs at the chosen
   * store. Shown instead of the offer's bare price, which may be per lb or
   * per package and read as the cost of the whole line.
   */
  line?: LineOption | null;
  priceLoading?: boolean;
  onClaim?: (id: string) => void;
  onUnclaim?: (id: string) => void;
  claimerName?: string;
  claimExpired?: boolean;
  onQuantityChange?: (id: string, delta: number) => void;
  /** Smart Swap (Plus): a cheaper brand of the same product, if one is known. */
  cheaperSwap?: CheaperBrand | null;
  /** Apply the cheaper brand to the item. */
  onSwapBrand?: (id: string, brand: string) => void;
}

/** Deep enough that white initials pass 4.5:1 on each. */
const MEMBER_COLORS = ['#B45309', '#0369A1', '#7E22CE', '#BE185D', '#0F766E', '#4D7C0F'];

function memberColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return MEMBER_COLORS[h % MEMBER_COLORS.length];
}

const ItemRow = memo(function ItemRow({
  item,
  onToggle,
  onPress,
  onLongPress,
  onDelete,
  onMoveUp: _onMoveUp,
  onMoveDown: _onMoveDown,
  isFirst: _isFirst,
  isLast: _isLast,
  price,
  line,
  priceLoading,
  onQuantityChange,
  cheaperSwap,
  onSwapBrand,
}: ItemRowProps) {
  const activeTheme = useActiveTheme();
  const theme = activeTheme === 'dark' ? themeColors.dark : themeColors.light;
  const isDark = activeTheme === 'dark';
  const palette = listRowPalette(isDark);

  // Who added it: shown only when the family has other members to tell apart.
  const adder = useFamilyStore((st) => st.members[item.addedBy]);
  const memberCount = useFamilyStore((st) => Object.keys(st.members).length);
  const addedByName = adder && memberCount > 1 ? adder.displayName : null;

  // Animation values
  const strikeAnim = useRef(new Animated.Value(item.isChecked ? 1 : 0)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const isSwiping = useRef(false);
  const isDismissing = useRef(false);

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

  const handleCheckToggle = useCallback(() => {
    const targetValue = itemRef.current.isChecked ? 0 : 1;
    Animated.timing(strikeAnim, {
      toValue: targetValue,
      duration: 200,
      useNativeDriver: false,
    }).start();

    onToggleRef.current(itemRef.current.id);
  }, [strikeAnim]);

  const handleCheckToggleRef = useRef(handleCheckToggle);
  handleCheckToggleRef.current = handleCheckToggle;

  // Reset swipe position & strikethrough when item identity or checked state changes
  useEffect(() => {
    isDismissing.current = false;
    isSwiping.current = false;
    translateX.setValue(0);
    strikeAnim.setValue(item.isChecked ? 1 : 0);
  }, [item.id, item.isChecked, translateX, strikeAnim]);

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
            onDeleteRef.current?.(itemRef.current.id, itemRef.current.name);
          });
        } else if (outcome === 'toggle') {
          resetSwipe();
          handleCheckToggleRef.current();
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

  const strikeWidth = strikeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
    extrapolate: 'clamp',
  });

  return (
    <View
      style={styles.swipeContainer}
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
              backgroundColor: theme.danger,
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
              handleCheckToggle();
            }}
            activeOpacity={0.8}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: item.isChecked }}
            accessibilityLabel={
              item.isChecked
                ? `${item.name}, checked off`
                : `${item.name}, not checked off`
            }
          >
            <CheckOffAnimation
              checked={item.isChecked}
              color={palette.action}
              borderColor={isDark ? theme.border : '#B8AE9E'}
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
            <ItemIcon name={item.name} tileColor={palette.tileBg} />

            {/* Item info */}
            <View style={styles.itemInfo}>
              <View style={styles.itemNameContainer}>
                <Text
                  style={[
                    styles.itemName,
                    item.isChecked && styles.itemNameChecked,
                    { color: palette.text },
                  ]}
                  numberOfLines={2}
                >
                  {item.name}
                </Text>
                {item.isChecked && (
                  <Animated.View
                    style={[
                      styles.strikethrough,
                      { width: strikeWidth, backgroundColor: palette.secondaryText },
                    ]}
                    pointerEvents="none"
                  />
                )}
              </View>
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
                  style={[styles.swapChip, { borderColor: palette.action }]}
                  onPress={() => onSwapBrand(item.id, cheaperSwap.brand)}
                  hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityHint="Sets this item's brand for the whole family"
                  accessibilityLabel={`Swap to ${cheaperSwap.brand} at ${cheaperSwap.storeName}, saves ${formatCents(Math.round(cheaperSwap.saving * 100))}`}
                >
                  <Ionicons name="swap-horizontal" size={12} color={palette.action} />
                  <Text style={[styles.swapChipText, { color: palette.action }]} numberOfLines={1}>
                    Swap: {cheaperSwap.brand} · save {formatCents(Math.round(cheaperSwap.saving * 100))}
                  </Text>
                </TouchableOpacity>
              ) : null}

              {/* Quantity in real units: stepper, or plain text without one */}
              {onQuantityChange ? (
                <View style={styles.quantityRow}>
                  <QuantityStepper
                    quantity={item.quantity}
                    unit={item.unit}
                    onIncrement={() => onQuantityChange(item.id, 1)}
                    onDecrement={() => onQuantityChange(item.id, -1)}
                  />
                </View>
              ) : (
                <Text style={[styles.quantityText, { color: palette.secondaryText }]}>
                  {item.quantity} {item.unit}
                </Text>
              )}
            </View>

            {/* Price, sale label, and who added it */}
            <View style={styles.trailing}>
              {line && !priceLoading ? (
                <View style={styles.priceContainer}>
                  <Text style={[styles.priceText, { color: palette.action }]}>
                    {formatCents(line.purchase.costCents)}
                  </Text>
                  <Text
                    style={[styles.priceBreakdown, { color: palette.secondaryText }]}
                    numberOfLines={1}
                  >
                    {line.purchase.breakdown}
                  </Text>
                </View>
              ) : price && !priceLoading ? (
                <View style={styles.priceContainer}>
                  <Text style={[styles.priceText, { color: palette.action }]}>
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
              {addedByName ? (
                <View
                  style={[styles.memberDot, { backgroundColor: memberColor(item.addedBy) }]}
                  accessible
                  accessibilityLabel={`Added by ${addedByName}`}
                >
                  <Text style={styles.memberInitial}>
                    {addedByName.trim().charAt(0).toUpperCase()}
                  </Text>
                </View>
              ) : null}
            </View>
          </TouchableOpacity>
        </View>
      </Animated.View>
    </View>
  );
});

export default ItemRow;

const styles = StyleSheet.create({
  swipeContainer: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 20,
    marginHorizontal: 16,
    marginBottom: 10,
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
  itemNameContainer: {
    position: 'relative',
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  itemName: {
    fontSize: 17,
    fontFamily: fonts.semibold,
  },
  itemNameChecked: {
    opacity: 0.7,
  },
  strikethrough: {
    position: 'absolute',
    left: 0,
    top: '50%',
    height: 1.5,
    borderRadius: 1,
  },
  itemNotes: {
    fontFamily: fonts.regular,
    fontSize: 14,
  },
  quantityRow: {
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  quantityText: {
    fontSize: 15,
    fontFamily: fonts.semibold,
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
    width: 20,
    height: 20,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  memberInitial: {
    color: '#FFFFFF',
    fontSize: 11,
    fontFamily: fonts.bold,
  },
});
