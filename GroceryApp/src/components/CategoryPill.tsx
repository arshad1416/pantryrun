/**
 * CategoryPill — Horizontal scrolling category filter pill.
 * Active: primary filled. Inactive: glass/tinted background.
 */

import React from 'react';
import { TouchableOpacity, Text, StyleSheet } from 'react-native';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts, fontFor } from './typography';

interface CategoryPillProps {
  label: string;
  isActive: boolean;
  onPress: () => void;
}

export default function CategoryPill({ label, isActive, onPress }: CategoryPillProps) {
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  return (
    <TouchableOpacity
      style={[
        styles.pill,
        isActive
          ? {
              backgroundColor: theme.primary,
            }
          : {
              backgroundColor: theme.chipBg,
            },
      ]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <Text
        style={[
          styles.label,
          {
            color: isActive ? theme.onPrimary : theme.text,
            fontFamily: fontFor(isActive ? '600' : '400'),
          },
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  pill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 8,
  },
  label: {
    fontSize: 13,
    fontFamily: fonts.semibold,
  },
});
