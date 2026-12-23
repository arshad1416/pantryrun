/** SortChip — the small button beside a list's progress that changes its order. */

import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface SortChipProps {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  hint: string;
  onPress: () => void;
}

export default function SortChip({ label, icon, hint, onPress }: SortChipProps) {
  const theme = themeColors[useActiveTheme()];
  return (
    <TouchableOpacity
      style={[styles.chip, { backgroundColor: theme.chipBg }]}
      onPress={onPress}
      activeOpacity={0.75}
      hitSlop={{ top: 8, bottom: 8 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
    >
      <Ionicons name={icon} size={16} color={theme.link} />
      <Text style={[styles.label, { color: theme.link }]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, maxWidth: 160, paddingHorizontal: 12, borderRadius: 16 },
  label: { flexShrink: 1, fontFamily: fonts.bold, fontSize: 14 },
});
