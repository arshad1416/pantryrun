/**
 * EmptyList — what a new list shows: one line on what to do, and the things
 * most people buy first, each added with one tap.
 */

import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { CatalogItem } from '../data/groceryCatalog';
import { useActiveTheme } from '../state/useThemeStore';
import { STARTER_ITEMS } from '../utils/quickAdd';
import { themeColors } from './groceryTheme';
import ItemIcon from './ItemIcon';
import { fonts } from './typography';

export default function EmptyList({ onAdd }: { onAdd: (item: CatalogItem) => void }) {
  const theme = themeColors[useActiveTheme()];
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={[styles.title, { color: theme.title }]}>What do you need?</Text>
      <Text style={[styles.body, { color: theme.secondaryText }]}>
        Tap to add one of these, or type anything in the bar below.
      </Text>
      <View style={styles.grid}>
        {STARTER_ITEMS.map((item) => (
          <TouchableOpacity
            key={item.name}
            style={[styles.tile, { backgroundColor: theme.cardBg }]}
            onPress={() => onAdd(item)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`Add ${item.name}`}
          >
            <ItemIcon name={item.name} tileColor="transparent" />
            <Text style={[styles.name, { color: theme.text }]} numberOfLines={1} adjustsFontSizeToFit>
              {item.name}
            </Text>
            <Ionicons name="add-circle" size={24} color={theme.primary} />
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 24 },
  title: { fontFamily: fonts.extrabold, fontSize: 24, marginBottom: 4 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 23, marginBottom: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    flexBasis: '46%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 60,
    borderRadius: 18,
    paddingLeft: 8,
    paddingRight: 12,
  },
  name: { flex: 1, fontFamily: fonts.semibold, fontSize: 16 },
});
