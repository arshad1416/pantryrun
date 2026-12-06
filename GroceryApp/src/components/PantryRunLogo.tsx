/**
 * PantryRun logo: a green basket with three slots and three coral sparkle
 * lines above it, followed by the "PantryRun" wordmark. Also exports the small
 * Sparkle used after Welcome titles.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import { fonts } from './typography';

const GREEN = '#15803D';
const DEEP_GREEN = '#14532D';
const CORAL = '#F97362';

export function BasketMark({ size = 32, slotColor = '#FAF3EA' }: { size?: number; slotColor?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40">
      <Line x1="20" y1="2" x2="20" y2="9" stroke={CORAL} strokeWidth="3" strokeLinecap="round" />
      <Line x1="10.5" y1="5" x2="13.5" y2="11" stroke={CORAL} strokeWidth="3" strokeLinecap="round" />
      <Line x1="29.5" y1="5" x2="26.5" y2="11" stroke={CORAL} strokeWidth="3" strokeLinecap="round" />
      <Rect x="3" y="14" width="34" height="6" rx="3" fill={GREEN} />
      <Path d="M6 20 H34 L31 34 Q30.5 37 27.5 37 H12.5 Q9.5 37 9 34 Z" fill={GREEN} />
      <Rect x="12.5" y="23" width="3.5" height="10" rx="1.75" fill={slotColor} />
      <Rect x="18.25" y="23" width="3.5" height="10" rx="1.75" fill={slotColor} />
      <Rect x="24" y="23" width="3.5" height="10" rx="1.75" fill={slotColor} />
    </Svg>
  );
}

export function Sparkle({ size = 28 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28">
      <Line x1="6" y1="6" x2="11" y2="10" stroke={CORAL} strokeWidth="3" strokeLinecap="round" />
      <Line x1="14" y1="3" x2="15" y2="9" stroke={CORAL} strokeWidth="3" strokeLinecap="round" />
      <Line x1="21" y1="9" x2="26" y2="8" stroke={CORAL} strokeWidth="3" strokeLinecap="round" />
    </Svg>
  );
}

interface LogoProps {
  size?: number;
  /** Wordmark colour; defaults to the light-theme deep green. */
  color?: string;
  /** Page colour behind the basket, shown through its slots. */
  background?: string;
}

export default function PantryRunLogo({ size = 32, color = DEEP_GREEN, background = '#FAF3EA' }: LogoProps) {
  return (
    <View style={styles.row} accessible accessibilityRole="image" accessibilityLabel="PantryRun">
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <BasketMark size={size} slotColor={background} />
      </View>
      <Text style={[styles.word, { color, fontSize: Math.round(size * 0.8) }]} importantForAccessibility="no" accessibilityElementsHidden>
        PantryRun
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  word: { fontFamily: fonts.extrabold },
});
