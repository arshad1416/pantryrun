/**
 * CategoryHeader — Renders a category name, item count, and optional subtotal.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface CategoryHeaderProps {
  category: string;
  count: number;
  subtotal?: number;
}

export default function CategoryHeader({ category, count, subtotal }: CategoryHeaderProps) {
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;
  const name = category.charAt(0).toUpperCase() + category.slice(1);

  return (
    <View
      style={[styles.categoryHeader, { backgroundColor: theme.sectionBg }]}
      accessibilityRole="header"
      accessibilityLabel={`${name}, ${count} ${count === 1 ? 'item' : 'items'}${subtotal === undefined ? '' : `, $${subtotal.toFixed(2)}`}`}
    >
      <Text style={[styles.categoryTitle, { color: theme.title }]}>{name}</Text>
      <View style={styles.trailing}>
        {subtotal !== undefined && (
          <Text style={[styles.subtotal, { color: theme.link }]}>
            ${subtotal.toFixed(2)}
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
    minHeight: 40,
    paddingHorizontal: 18,
    marginHorizontal: 12,
    marginTop: 12,
    marginBottom: 6,
    borderRadius: 16,
    gap: 10,
  },
  categoryTitle: {
    flex: 1,
    fontSize: 18,
    fontFamily: fonts.extrabold,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  subtotal: {
    fontSize: 16,
    fontFamily: fonts.bold,
  },
  categoryCount: {
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
});
