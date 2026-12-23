/**
 * SwipeableListCard — List card with swipe-to-delete (iOS Mail style).
 *
 * Uses React Native's built-in PanResponder + Animated for horizontal
 * swipe animations without additional dependencies.
 *
 * Features:
 * - Swiping left reveals a red "Delete" action panel.
 * - Releasing past threshold (80px) triggers onDelete callback.
 * - Releasing before threshold springs back to rest position.
 * - Long-press triggers onLongPress for context menu.
 * - The ⋯ button opens the list actions menu (Rename, Share, Delete).
 * - Fades out the ⋯ button during swipe to prevent overlap.
 *
 * Bug fix history:
 * - v1.26: Restructured to use flex row layout instead of absolute positioning
 *   so the delete panel is never visible behind the card at rest.
 */

import React, { useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Animated,
  PanResponder,
  StyleSheet,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MenuAnchor } from './ContextMenu';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import ItemIcon from './ItemIcon';
import { fonts } from './typography';

// ─── Constants ──────────────────────────────────────────────────────────────

const SWIPE_THRESHOLD = 80;
const DELETE_PANEL_WIDTH = 130;
const LONG_PRESS_MS = 500;

// ─── Props ──────────────────────────────────────────────────────────────────

export interface ListPreview {
  toGet: number;
  inCart: number;
  names: string[];
}

function previewLine({ toGet, inCart }: ListPreview): string {
  if (toGet + inCart === 0) return 'Nothing on it yet';
  if (toGet === 0) return 'Everything is in the cart';
  return inCart > 0 ? `${toGet} to get · ${inCart} in the cart` : `${toGet} to get`;
}

interface SwipeableListCardProps {
  list: { id: string; name: string; description?: string; storePreference?: string };
  /** What's on it: how many are still to get and in the cart, and the first few names. */
  items: ListPreview;
  onPress: () => void;
  onDelete: () => void;
  onMenuPress: (anchor: MenuAnchor) => void;
  onLongPress?: (event: GestureResponderEvent) => void;
  deleteLabel?: string;
}

// ─── Component ──────────────────────────────────────────────────────────────

export default function SwipeableListCard({
  list,
  items,
  onPress,
  onDelete,
  onMenuPress,
  onLongPress,
  deleteLabel = 'Delete',
}: SwipeableListCardProps) {
  const theme = themeColors[useActiveTheme()];
  const menuBtnRef = useRef<View>(null);

  const translateX = useRef(new Animated.Value(0)).current;
  const isSwiping = useRef(false);
  const isLongPress = useRef(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stable refs for callbacks to avoid stale closures in PanResponder
  const onDeleteRef = useRef(onDelete);
  const onPressRef = useRef(onPress);
  const onLongPressRef = useRef(onLongPress);
  onDeleteRef.current = onDelete;
  onPressRef.current = onPress;
  onLongPressRef.current = onLongPress;

  // Reset card to rest position
  const resetPosition = useCallback(() => {
    Animated.spring(translateX, {
      toValue: 0,
      useNativeDriver: true,
      tension: 200,
      friction: 20,
    }).start();
  }, [translateX]);

  // PanResponder for horizontal swipe — uses refs to avoid stale closures
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (
        _: GestureResponderEvent,
        gesture: PanResponderGestureState,
      ) => {
        return Math.abs(gesture.dx) > Math.abs(gesture.dy) && Math.abs(gesture.dx) > 10;
      },
      onPanResponderGrant: () => {
        isSwiping.current = false;
        if (longPressTimer.current) {
          clearTimeout(longPressTimer.current);
          longPressTimer.current = null;
        }
      },
      onPanResponderMove: (
        _: GestureResponderEvent,
        gesture: PanResponderGestureState,
      ) => {
        if (gesture.dx < 0) {
          isSwiping.current = true;
          const value = Math.max(gesture.dx, -DELETE_PANEL_WIDTH - 20);
          translateX.setValue(value);
        }
      },
      onPanResponderRelease: (
        _: GestureResponderEvent,
        gesture: PanResponderGestureState,
      ) => {
        if (gesture.dx < -SWIPE_THRESHOLD) {
          Animated.spring(translateX, {
            toValue: -DELETE_PANEL_WIDTH,
            useNativeDriver: true,
            tension: 100,
            friction: 15,
          }).start();
        } else {
          resetPosition();
        }
      },
    }),
  ).current;

  const handlePressIn = useCallback((event: GestureResponderEvent) => {
    event.persist?.();
    longPressTimer.current = setTimeout(() => {
      isLongPress.current = true;
      onLongPressRef.current?.(event);
    }, LONG_PRESS_MS);
  }, []);

  const handlePressOut = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const handlePress = useCallback(() => {
    if (!isLongPress.current && !isSwiping.current) {
      onPressRef.current();
    }
    isLongPress.current = false;
  }, []);

  return (
    <View style={[styles.swipeContainer, { backgroundColor: theme.cardBg }]}>
      <Animated.View
        style={[
          styles.swipeRow,
          { transform: [{ translateX }] },
        ]}
        {...panResponder.panHandlers}
      >
        {/* Card content */}
        <TouchableOpacity
          style={[styles.cardTouchable, { backgroundColor: theme.cardBg }]}
          onPress={handlePress}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          activeOpacity={0.8}
        >
          <View style={styles.cardInfo}>
            <Text style={[styles.cardName, { color: theme.text }]} numberOfLines={2}>{list.name}</Text>
            <Text style={[styles.cardDesc, { color: theme.secondaryText }]}>{previewLine(items)}</Text>
            {list.description ? (
              <Text style={[styles.cardDesc, { color: theme.secondaryText }]} numberOfLines={1}>
                {list.description}
              </Text>
            ) : null}
            {list.storePreference ? (
              <Text style={[styles.cardStore, { color: theme.secondaryText }]}>
                {list.storePreference}
              </Text>
            ) : null}
            {items.names.length > 0 ? (
              <View style={styles.pictures}>
                {items.names.map((name) => (
                  <ItemIcon key={name} name={name} tileColor={theme.inputBg} size={36} />
                ))}
                {items.toGet > items.names.length ? (
                  <Text style={[styles.more, { color: theme.secondaryText }]}>+{items.toGet - items.names.length}</Text>
                ) : null}
              </View>
            ) : null}
          </View>
          <Animated.View
            style={[
              styles.cardActions,
              {
                opacity: translateX.interpolate({
                  inputRange: [-80, 0],
                  outputRange: [0, 1],
                  extrapolate: 'clamp',
                }),
              },
            ]}
          >
            <TouchableOpacity
              ref={menuBtnRef}
              style={styles.menuBtn}
              onPress={() => {
                menuBtnRef.current?.measureInWindow((x, y, width, height) =>
                  onMenuPress({ x, y, width, height }),
                );
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={`More options for ${list.name}`}
              testID="list-card-menu"
            >
              <Ionicons name="ellipsis-vertical" size={20} color={theme.secondaryText} />
            </TouchableOpacity>
          </Animated.View>
        </TouchableOpacity>

        {/* Delete action panel */}
        <TouchableOpacity
          style={[styles.deletePanel, { width: DELETE_PANEL_WIDTH }]}
          onPress={() => {
            onDeleteRef.current();
            resetPosition();
          }}
          activeOpacity={0.7}
        >
          <Text style={styles.deletePanelText}>{deleteLabel}</Text>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  swipeContainer: {
    position: 'relative',
    borderRadius: 20,
    overflow: 'hidden',
  },
  swipeRow: {
    flexDirection: 'row',
    width: '100%',
  },
  deletePanel: {
    backgroundColor: '#DC2626',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 20,
  },
  deletePanelText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: fonts.bold,
  },
  cardTouchable: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 16,
    paddingLeft: 18,
    paddingRight: 8,
  },
  cardInfo: {
    flex: 1,
  },
  cardName: {
    fontSize: 19,
    lineHeight: 25,
    fontFamily: fonts.bold,
  },
  cardDesc: {
    fontFamily: fonts.regular,
    fontSize: 15,
    marginTop: 2,
  },
  cardStore: {
    fontFamily: fonts.regular,
    fontSize: 15,
    marginTop: 2,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  menuBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pictures: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  more: { fontFamily: fonts.bold, fontSize: 14 },
});
