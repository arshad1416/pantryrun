/**
 * StoreCard — a slim store chip for the list screen's store row, as in the
 * "This week" mockup: "Walmart $66.85", with "Cheapest:" on the lowest full
 * total. A store missing some items shows how many it covers. The selected
 * chip turns deep green.
 */

import React from 'react';
import { TouchableOpacity, Text, StyleSheet } from 'react-native';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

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
  /** Lowest total among stores that cover the whole basket. */
  isCheapest?: boolean;
  onPress: () => void;
}

export default function StoreCard({
  storeName,
  total,
  coveredCount,
  totalCount,
  isSelected,
  isCheapest = false,
  onPress,
}: StoreCardProps) {
  const isDark = useActiveTheme() === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  const price = coveredCount > 0 ? `$${total.toFixed(2)}` : 'No prices';
  const partial = coveredCount > 0 && coveredCount < totalCount ? ` · ${coveredCount} of ${totalCount}` : '';
  const fg = isSelected ? theme.onPrimary : theme.text;

  return (
    <TouchableOpacity
      style={[styles.chip, { backgroundColor: isSelected ? theme.primary : theme.chipBg }]}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={`${isCheapest ? 'Cheapest: ' : ''}${storeName}, ${price}${
        partial ? `, ${coveredCount} of ${totalCount} items` : ''
      }`}
    >
      <Text style={[styles.text, { color: fg }]} numberOfLines={1}>
        {isCheapest && <Text style={styles.cheapest}>Cheapest: </Text>}
        {storeName} {price}
        {partial ? <Text style={[styles.partial, { color: isSelected ? fg : theme.secondaryText }]}>{partial}</Text> : null}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 16,
    marginRight: 8,
    justifyContent: 'center',
  },
  text: {
    fontFamily: fonts.semibold,
    fontSize: 16,
  },
  cheapest: {
    fontFamily: fonts.extrabold,
  },
  partial: {
    fontFamily: fonts.regular,
    fontSize: 14,
  },
});
