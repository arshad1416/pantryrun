/**
 * QuantityStepper — Inline [−] [qty] [+] buttons for item quantity.
 */

import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

/** 32px buttons + 8px slop each side = 48px touch targets. */
const STEPPER_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 };

interface QuantityStepperProps {
  quantity: number;
  unit: string;
  onIncrement: () => void;
  onDecrement: () => void;
}

export default function QuantityStepper({
  quantity,
  unit,
  onIncrement,
  onDecrement,
}: QuantityStepperProps) {
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={[
          styles.btn,
          {
            backgroundColor: theme.btnBg,
            borderColor: theme.border,
          },
        ]}
        onPress={onDecrement}
        hitSlop={STEPPER_HIT_SLOP}
        accessibilityRole="button"
        accessibilityLabel="Decrease quantity"
        activeOpacity={0.6}
      >
        <Ionicons name="remove" size={18} color={theme.btnText} />
      </TouchableOpacity>
      <Text style={[styles.qtyText, { color: theme.text }]}>
        {quantity} {unit}
      </Text>
      <TouchableOpacity
        style={[
          styles.btn,
          {
            backgroundColor: theme.btnBg,
            borderColor: theme.border,
          },
        ]}
        onPress={onIncrement}
        hitSlop={STEPPER_HIT_SLOP}
        accessibilityRole="button"
        accessibilityLabel="Increase quantity"
        activeOpacity={0.6}
      >
        <Ionicons name="add" size={18} color={theme.btnText} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  btn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
  },
  qtyText: {
    fontSize: 15,
    fontFamily: fonts.semibold,
    minWidth: 40,
    textAlign: 'center',
  },
});
