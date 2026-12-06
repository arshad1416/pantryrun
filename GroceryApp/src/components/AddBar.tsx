/**
 * AddBar — wide "Add an item…" bar with a mic, sitting directly above the
 * BottomTabBar in normal layout flow (nothing floats over the list).
 */

import React from 'react';
import { View, Text, TouchableOpacity, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

export const ADD_BAR_HEIGHT = 52;
/** Vertical gap above and below the bar. */
export const ADD_BAR_VERTICAL_MARGIN = 8;
/** Total vertical space the bar takes in the layout. */
export const ADD_BAR_TOTAL_HEIGHT = ADD_BAR_HEIGHT + ADD_BAR_VERTICAL_MARGIN * 2;

interface AddBarProps {
  onPress: () => void;
  onVoicePress: () => void;
}

export default function AddBar({ onPress, onVoicePress }: AddBarProps) {
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  return (
    <View
      style={[
        styles.bar,
        { backgroundColor: theme.cardBg, borderColor: theme.sectionBg },
      ]}
    >
      <Pressable
        style={styles.addArea}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel="Add an item"
      >
        <Ionicons name="add-circle" size={24} color={theme.primary} />
        <Text style={[styles.placeholder, { color: theme.secondaryText }]}>Add an item…</Text>
      </Pressable>
      <TouchableOpacity
        style={[styles.micBtn, { backgroundColor: theme.primary }]}
        onPress={onVoicePress}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="Add by voice"
      >
        <Ionicons name="mic" size={22} color={theme.onPrimary} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: ADD_BAR_HEIGHT,
    borderRadius: ADD_BAR_HEIGHT / 2,
    marginHorizontal: 16,
    marginVertical: ADD_BAR_VERTICAL_MARGIN,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 6,
  },
  addArea: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  placeholder: {
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  micBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
