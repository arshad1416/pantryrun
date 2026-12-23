/**
 * ShoppingDone — takes the place of the rows once everything is in the cart,
 * and clears the list for next time.
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PageButton, PageCard, usePageTheme } from './PageKit';
import { fonts } from './typography';

export default function ShoppingDone({ count, onClear }: { count: number; onClear: () => void }) {
  const theme = usePageTheme();
  return (
    <PageCard>
      <Ionicons name="checkmark-circle" size={52} color={theme.link} style={styles.icon} />
      <Text style={[styles.title, { color: theme.title }]} accessibilityRole="header">
        That's everything
      </Text>
      <Text textBreakStrategy="simple" style={[styles.body, { color: theme.text }]}>
        {count === 1 ? 'Your one item is in the cart.' : `All ${count} items are in the cart.`} Clear them to start your
        next list.
      </Text>
      <PageButton label="Clear the cart" onPress={onClear} />
    </PageCard>
  );
}

const styles = StyleSheet.create({
  icon: { alignSelf: 'center' },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 23, textAlign: 'center', marginBottom: 14 },
  title: { fontFamily: fonts.extrabold, fontSize: 24, lineHeight: 32, textAlign: 'center', marginTop: 4, marginBottom: 4 },
});
