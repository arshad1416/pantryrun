/**
 * GotItHeader — Collapsible header for the checked items ("In the cart").
 */

import React from 'react';
import { Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface GotItHeaderProps {
  count: number;
  isExpanded: boolean;
  onToggle: () => void;
}

export default function GotItHeader({ count, isExpanded, onToggle }: GotItHeaderProps) {
  const theme = themeColors[useActiveTheme()];

  return (
    <TouchableOpacity
      style={styles.header}
      onPress={onToggle}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityState={{ expanded: isExpanded }}
      accessibilityLabel={`In the cart, ${count} ${count === 1 ? 'item' : 'items'}`}
    >
      <Ionicons name="cart" size={20} color={theme.primary} />
      <Text style={[styles.title, { color: theme.title }]}>In the cart</Text>
      <Text style={[styles.count, { color: theme.secondaryText }]}>{count}</Text>
      <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={20} color={theme.secondaryText} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    marginTop: 12,
    marginBottom: 6,
    marginHorizontal: 12,
    paddingHorizontal: 18,
  },
  title: { flex: 1, fontSize: 17, fontFamily: fonts.bold },
  count: { fontSize: 14, fontFamily: fonts.semibold },
});
