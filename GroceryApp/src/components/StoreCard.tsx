/**
 * StoreCard — Horizontal scroll card for store selection.
 * Shows store name, the total for the items this store can supply, and how
 * many of the basket's items that total covers. Selected card has green
 * glow/highlight. No logo: the strip stays compact.
 */

import React from 'react';
import { TouchableOpacity, Text, StyleSheet, View } from 'react-native';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';

interface StoreCardProps {
  storeName: string;
  /** Identifies the store for callers; not displayed. */
  storeId: string;
  total: number;
  /** Basket items this store has an eligible price for */
  coveredCount: number;
  /** Basket items in total */
  totalCount: number;
  isSelected: boolean;
  onPress: () => void;
}


export default function StoreCard({
  storeName,
  total,
  coveredCount,
  totalCount,
  isSelected,
  onPress,
}: StoreCardProps) {
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  return (
    <TouchableOpacity
      style={[
        styles.card,
        isSelected
          ? {
              backgroundColor: theme.bestValueBg,
              borderColor: theme.bestValueBorder,
              shadowColor: theme.primary,
              shadowOpacity: isDark ? 0.15 : 0.08,
            }
          : {
              backgroundColor: theme.cardBg,
              borderColor: theme.border,
              shadowOpacity: 0,
            },
      ]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <View style={styles.nameRow}>
        <Text
          style={[
            styles.storeName,
            { color: theme.text },
            isSelected && { fontWeight: '700' },
          ]}
          numberOfLines={1}
        >
          {storeName}
        </Text>
        {isSelected && (
          <View style={[styles.selectedDot, { backgroundColor: theme.primary }]} />
        )}
      </View>
      <Text style={[styles.total, { color: isSelected ? theme.primary : theme.secondaryText }]}>
        {coveredCount > 0 ? `$${total.toFixed(2)}` : 'No prices'}
      </Text>
      <Text style={[styles.itemCount, { color: theme.secondaryText }]}>
        {coveredCount === totalCount
          ? `${totalCount} item${totalCount !== 1 ? 's' : ''}`
          : `${coveredCount} of ${totalCount} items`}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    width: 116,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginRight: 10,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    elevation: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  selectedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  storeName: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '600',
  },
  total: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 2,
  },
  itemCount: {
    fontSize: 11,
  },
});
