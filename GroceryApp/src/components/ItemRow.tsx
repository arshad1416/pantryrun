/**
 * ItemRow — Renders a single grocery item with check, emoji, name, quantity stepper,
 * price, and bidirectional swipe gestures:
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
import { emojiForItem } from '../pricing/emoji-map';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { Ionicons } from '@expo/vector-icons';
import QuantityStepper from './QuantityStepper';
import {
  clampSwipeTranslation,
  resolveSwipeOutcome,
  shouldClaimHorizontalSwipe,
  SWIPE_ACTION_THRESHOLD,
} from './swipeGesture';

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
}: ItemRowProps) {
  const activeTheme = useActiveTheme();
  const theme = activeTheme === 'dark' ? themeColors.dark : themeColors.light;
  const isDark = activeTheme === 'dark';

  // Animation values
  const scaleAnim = useRef(new Animated.Value(1)).current;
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
    Animated.sequence([
      Animated.spring(scaleAnim, {
        toValue: 1.2,
        useNativeDriver: true,
        damping: 8,
        stiffness: 200,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        useNativeDriver: true,
        damping: 8,
        stiffness: 200,
      }),
    ]).start();

    const targetValue = itemRef.current.isChecked ? 0 : 1;
    Animated.timing(strikeAnim, {
      toValue: targetValue,
      duration: 200,
      useNativeDriver: false,
    }).start();

    onToggleRef.current(itemRef.current.id);
  }, [scaleAnim, strikeAnim]);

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
            backgroundColor: item.isChecked ? theme.info : theme.primary,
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
            backgroundColor: isDark ? theme.cardBg : '#FFFFFF',
            borderBottomColor: isDark
              ? 'rgba(255, 255, 255, 0.05)'
              : 'rgba(0, 0, 0, 0.04)',
            transform: [{ translateX }],
          },
        ]}
      >
        <View style={[styles.itemRowInner, item.isChecked && styles.itemRowChecked]}>
          {/* Checkbox Touch Target */}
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
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <View
              style={[
                styles.checkbox,
                {
                  borderColor: item.isChecked ? theme.primary : theme.border,
                  backgroundColor: item.isChecked ? theme.primary : 'transparent',
                },
                item.isChecked &&
                  isDark && [styles.checkboxGlow, { shadowColor: theme.primary }],
              ]}
            >
              <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>
                {item.isChecked && (
                  <Ionicons
                    name="checkmark"
                    size={14}
                    color={isDark ? theme.bg : '#FFFFFF'}
                  />
                )}
              </Animated.View>
            </View>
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
            {/* Emoji icon */}
            <View style={styles.emojiContainer}>
              <Text style={styles.emojiText}>{emojiForItem(item.name)}</Text>
            </View>

            {/* Item info */}
            <View style={styles.itemInfo}>
              <View style={styles.itemNameContainer}>
                <Text
                  style={[
                    styles.itemName,
                    item.isChecked && styles.itemNameChecked,
                    { color: theme.text },
                  ]}
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
                {item.isChecked && (
                  <Animated.View
                    style={[
                      styles.strikethrough,
                      { width: strikeWidth, backgroundColor: theme.secondaryText },
                    ]}
                    pointerEvents="none"
                  />
                )}
              </View>
              {item.notes ? (
                <Text
                  style={[styles.itemNotes, { color: theme.secondaryText }]}
                  numberOfLines={1}
                >
                  {item.notes}
                </Text>
              ) : null}
            </View>

            {/* Quantity stepper or badge */}
            {onQuantityChange ? (
              <QuantityStepper
                quantity={item.quantity}
                unit={item.unit}
                onIncrement={() => onQuantityChange(item.id, 1)}
                onDecrement={() => onQuantityChange(item.id, -1)}
              />
            ) : (
              <View
                style={[
                  styles.quantityBadge,
                  {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.08)'
                      : '#F5F0E8',
                  },
                ]}
              >
                <Text style={[styles.quantityText, { color: theme.secondaryText }]}>
                  {item.quantity} {item.unit}
                </Text>
              </View>
            )}

            {/* Price */}
            {line && !priceLoading ? (
              <View style={styles.priceContainer}>
                <Text style={[styles.priceText, { color: theme.primary }]}>
                  {formatCents(line.purchase.costCents)}
                </Text>
                <Text style={[styles.priceBreakdown, { color: theme.secondaryText }]} numberOfLines={1}>
                  {line.purchase.breakdown}
                </Text>
              </View>
            ) : price && !priceLoading ? (
              <View style={styles.priceContainer}>
                <Text style={[styles.priceText, { color: theme.primary }]}>
                  ${price.price.toFixed(2)}
                </Text>
              </View>
            ) : null}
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
    fontWeight: '700',
  },
  itemRow: {
    borderBottomWidth: 1,
  },
  itemRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  itemRowChecked: {
    opacity: 0.5,
  },
  checkboxTouch: {
    width: 40,
    paddingVertical: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowContentTouch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxGlow: {
    shadowColor: '#00E676',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 8,
  },
  emojiContainer: {
    width: 36,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  emojiText: {
    fontSize: 24,
  },
  itemInfo: {
    flex: 1,
    marginRight: 8,
  },
  itemNameContainer: {
    position: 'relative',
    alignSelf: 'flex-start',
  },
  itemName: {
    fontSize: 15,
    fontWeight: '500',
  },
  itemNameChecked: {
    opacity: 0.6,
  },
  strikethrough: {
    position: 'absolute',
    left: 0,
    top: '50%',
    height: 1.5,
    borderRadius: 1,
  },
  itemNotes: {
    fontSize: 12,
    marginTop: 2,
  },
  quantityBadge: {
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginRight: 8,
  },
  quantityText: {
    fontSize: 12,
    fontWeight: '600',
  },
  priceContainer: {
    alignItems: 'flex-end',
    minWidth: 50,
  },
  priceText: {
    fontSize: 14,
    fontWeight: '700',
  },
  priceBreakdown: {
    fontSize: 10,
    maxWidth: 110,
  },
});
