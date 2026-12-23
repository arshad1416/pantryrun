/**
 * ItemIcon — the picture for a grocery item on a soft rounded tile: its emoji,
 * or a plain basket when the item isn't one we know.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { emojiForItem } from '../pricing/emoji-map';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface ItemIconProps {
  name: string;
  tileColor: string;
  size?: number;
}

export default function ItemIcon({ name, tileColor, size = 44 }: ItemIconProps) {
  const theme = themeColors[useActiveTheme()];
  const emoji = emojiForItem(name);
  return (
    <View
      style={[styles.tile, { width: size, height: size, borderRadius: size * 0.32, backgroundColor: tileColor }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {emoji ? (
        <Text style={[styles.emoji, { fontSize: size * 0.55 }]} allowFontScaling={false}>
          {emoji}
        </Text>
      ) : (
        <Ionicons name="basket-outline" size={size * 0.52} color={theme.secondaryText} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { justifyContent: 'center', alignItems: 'center' },
  emoji: { fontFamily: fonts.regular },
});
