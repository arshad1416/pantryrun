/**
 * CategoryHeader — Renders a category name, item count, and optional subtotal.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors, getCategoryColor } from './groceryTheme';
import { listRowPalette } from './listRowTheme';

interface CategoryHeaderProps {
  category: string;
  count: number;
  subtotal?: number;
}

export default function CategoryHeader({ category, count, subtotal }: CategoryHeaderProps) {
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;
  const palette = listRowPalette(isDark);
  const color = getCategoryColor(category);
  const name = category.charAt(0).toUpperCase() + category.slice(1);

  return (
    <View
      style={styles.categoryHeader}
      accessibilityRole="header"
      accessibilityLabel={`${name}, ${count} ${count === 1 ? 'item' : 'items'}`}
    >
      <View style={[styles.categoryMark, { backgroundColor: color }]} />
      <Text style={[styles.categoryTitle, { color: palette.text }]}>{name}</Text>
      <View style={styles.trailing}>
        {subtotal !== undefined && (
          <Text style={[styles.subtotal, { color: palette.action }]}>
            Subtotal: ${subtotal.toFixed(2)}
          </Text>
        )}
        <Text style={[styles.categoryCount, { color: theme.secondaryText }]}>{count}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  categoryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 20,
    marginTop: 8,
    gap: 10,
  },
  categoryMark: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  categoryTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  subtotal: {
    fontSize: 14,
    fontWeight: '600',
  },
  categoryCount: {
    fontSize: 14,
    fontWeight: '600',
  },
});
