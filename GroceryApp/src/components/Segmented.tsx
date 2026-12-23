/** Segmented — pick one of a few short options (stops, distance, shopping day). */

import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface SegmentedProps<T extends string | number> {
  options: readonly { value: T; label: string; accessibilityLabel?: string }[];
  value: T;
  onChange: (value: T) => void;
}

export default function Segmented<T extends string | number>({ options, value, onChange }: SegmentedProps<T>) {
  const theme = themeColors[useActiveTheme()];
  return (
    <View style={[styles.track, { backgroundColor: theme.segmentedBg }]} accessibilityRole="radiogroup">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <TouchableOpacity
            key={o.value}
            style={[styles.segment, active && { backgroundColor: theme.segmentActiveBg }]}
            onPress={() => onChange(o.value)}
            activeOpacity={0.8}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            accessibilityLabel={o.accessibilityLabel ?? o.label}
          >
            <Text
              style={[styles.label, { color: active ? theme.onPrimary : theme.text }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {o.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: 24, padding: 3 },
  segment: { flex: 1, minHeight: 44, borderRadius: 22, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: fonts.bold, fontSize: 16 },
});
