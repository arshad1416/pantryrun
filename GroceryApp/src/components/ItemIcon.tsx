/**
 * ItemIcon — the picture for a grocery item on a soft rounded tile: the
 * bundled 3D render when one exists (src/data/itemIcons.ts), otherwise the
 * item's emoji, otherwise nothing but the tile.
 */

import React from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { iconSourceForItem } from '../data/itemIcons';
import { emojiForItem } from '../pricing/emoji-map';
import { fonts } from './typography';

export const ITEM_ICON_TILE_SIZE = 44;

interface ItemIconProps {
  name: string;
  tileColor: string;
}

export default function ItemIcon({ name, tileColor }: ItemIconProps) {
  const source = iconSourceForItem(name);
  return (
    <View
      style={[styles.tile, { backgroundColor: tileColor }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {source ? (
        <Image source={source} style={styles.image} resizeMode="contain" />
      ) : (
        <Text style={styles.emoji}>{emojiForItem(name)}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: ITEM_ICON_TILE_SIZE,
    height: ITEM_ICON_TILE_SIZE,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  image: { width: 34, height: 34 },
  emoji: { fontFamily: fonts.regular, fontSize: 24 },
});
