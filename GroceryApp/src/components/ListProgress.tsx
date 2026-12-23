/**
 * ListProgress — how far through the shop this list is: a thin bar and
 * "3 of 8 in the cart", which opens what's in the cart. Renders nothing for
 * an empty list.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface ListProgressProps {
  checked: number;
  total: number;
  /** Shows the items in the cart. */
  onPress?: () => void;
}

export default function ListProgress({ checked, total, onPress }: ListProgressProps) {
  const theme = themeColors[useActiveTheme()];
  // Large text needs the room more than the bar does.
  const showBar = useWindowDimensions().fontScale < 1.3;
  if (total === 0) return null;
  const label =
    checked === 0
      ? `${total} ${total === 1 ? 'item' : 'items'}`
      : checked === total
        ? 'All in the cart'
        : `${checked} of ${total} in the cart`;

  return (
    <Pressable
      style={styles.row}
      onPress={onPress}
      disabled={!onPress}
      hitSlop={{ top: 8, bottom: 8 }}
      accessibilityRole={onPress ? 'button' : 'progressbar'}
      accessibilityHint={onPress ? "Shows what's in the cart" : undefined}
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: total, now: checked }}
    >
      {showBar ? (
        <View style={[styles.track, { backgroundColor: theme.sectionBg }]}>
          <View
            style={[styles.fill, { width: `${(checked / total) * 100}%`, backgroundColor: theme.primary }]}
          />
        </View>
      ) : null}
      <Text style={[styles.label, { color: onPress ? theme.link : theme.secondaryText }]}>{label}</Text>
      {onPress ? <Ionicons name="chevron-forward" size={14} color={theme.link} style={styles.chevron} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 24 },
  track: { flex: 1, maxWidth: 160, height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  chevron: { marginLeft: -8 },
  label: { fontFamily: fonts.semibold, fontSize: 14 },
});
