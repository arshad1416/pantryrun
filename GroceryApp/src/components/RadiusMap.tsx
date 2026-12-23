/**
 * RadiusMap — a small drawn map whose circle grows with the driving radius.
 * Decorative: it shows no real streets or stores, so it is hidden from
 * screen readers.
 */

import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Path, Rect } from 'react-native-svg';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';

const SIZE = 120;
const MID = SIZE / 2;

const STREETS = [
  'M-5 34 L125 18', 'M-5 78 L125 62', 'M-5 112 L125 98',
  'M22 -5 L34 125', 'M62 -5 L70 125', 'M98 -5 L108 125',
  'M-5 5 L60 60 L125 120',
];

export default function RadiusMap({ fraction }: { /** 0 to 1: how much of the map the circle covers. */ fraction: number }) {
  const isDark = useActiveTheme() === 'dark';
  const theme = themeColors[isDark ? 'dark' : 'light'];
  const land = isDark ? '#2A2722' : '#F0EBE1';
  const street = isDark ? '#3A352E' : '#FFFFFF';
  const park = isDark ? '#24302A' : '#D6E8CD';
  const water = isDark ? '#22333B' : '#C4E1EF';
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <Defs>
          <ClipPath id="radius-map">
            <Rect width={SIZE} height={SIZE} rx={16} />
          </ClipPath>
        </Defs>
        <G clipPath="url(#radius-map)">
          <Rect width={SIZE} height={SIZE} fill={land} />
          <Path d="M70 22 L98 18 L102 58 L74 62 Z" fill={park} />
          <Path d="M-5 82 L28 78 L32 108 L-5 112 Z" fill={park} />
          <Path d="M-5 60 C30 48 50 100 125 82" stroke={water} strokeWidth={8} fill="none" />
          {STREETS.map((d) => (
            <Path key={d} d={d} stroke={street} strokeWidth={3} fill="none" />
          ))}
          <Circle cx={MID} cy={MID} r={14 + fraction * 40} fill={theme.primary} fillOpacity={0.2} stroke={theme.primary} strokeWidth={1.5} />
          <Circle cx={MID} cy={MID} r={11} fill={theme.primary} />
          <Path d="M60 53.5 L53.5 59.5 H55.5 V65.5 H64.5 V59.5 H66.5 Z" fill="#FFFFFF" />
        </G>
      </Svg>
    </View>
  );
}
