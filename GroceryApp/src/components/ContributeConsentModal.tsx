/**
 * ContributeConsentModal — asks before prices from scanned flyers are shared:
 * what is sent, what is not, and whether to name the exact store. Nothing is
 * shared until one of the two sharing buttons is pressed.
 */

import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { dialogStyles } from './dialog/dialogStyles';
import { themeColors } from './groceryTheme';
import { PageButton, PageText } from './PageKit';
import { fonts } from './typography';

export interface ContributeConsentModalProps {
  visible: boolean;
  /** Share, naming either the chain and area or the exact store. */
  onConfirm: (granularity: 'region' | 'branch') => void;
  onCancel: () => void;
}

function Point({ sent, children }: { sent: boolean; children: string }) {
  const theme = themeColors[useActiveTheme()];
  return (
    <View style={styles.point}>
      <Ionicons
        name={sent ? 'checkmark-circle' : 'close-circle'}
        size={22}
        color={sent ? theme.link : theme.secondaryText}
      />
      <View style={styles.pointText}>
        <Text style={[styles.pointTitle, { color: theme.text }]}>{sent ? 'Shared' : 'Never attached'}</Text>
        <Text style={[styles.pointBody, { color: theme.secondaryText }]}>{children}</Text>
      </View>
    </View>
  );
}

export default function ContributeConsentModal({ visible, onConfirm, onCancel }: ContributeConsentModalProps) {
  const theme = themeColors[useActiveTheme()];
  const s = dialogStyles(theme);
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <Pressable style={s.overlay} onPress={onCancel} accessible={false}>
        <Pressable style={[s.card, styles.card]} accessible={false}>
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={s.title} accessibilityRole="header">
              Share the prices you scan?
            </Text>
            <PageText tone="quiet">When you scan a flyer, its prices can help other shoppers find a better deal too.</PageText>
            <Point sent>The item, brand, size and price, the week, and the store.</Point>
            <Point sent={false}>Your name, your family, your phone's ID, where you are, or your lists.</Point>
            <View style={styles.buttons}>
              <PageButton label="Share with the chain and area" onPress={() => onConfirm('region')} />
              <PageText tone="quiet">Like “Walmart, Toronto”.</PageText>
              <PageButton label="Share with the exact store" kind="secondary" onPress={() => onConfirm('branch')} />
              <PageText tone="quiet">Like “Walmart, 123 Main St”. More useful, but shows where you shop.</PageText>
              <PageButton label="Don't share" kind="link" onPress={onCancel} />
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { maxHeight: '88%' },
  point: { flexDirection: 'row', gap: 10, paddingVertical: 7 },
  pointText: { flex: 1 },
  pointTitle: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 22 },
  pointBody: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21 },
  buttons: { marginTop: 14 },
});
