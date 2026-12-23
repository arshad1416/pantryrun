/**
 * PlusFreeSheet — what tapping Plus shows while it is free for everyone
 * (config/earlyAccess.ts): what is included and the promise about charging
 * later. Nothing here sells anything or talks to the store.
 */

import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { PLUS_EARLY_ACCESS_FEATURES, PLUS_EARLY_ACCESS_PROMISE } from '../config/earlyAccess';
import { themeColors } from './groceryTheme';
import { buttonColors, dialogStyles } from './dialog/dialogStyles';
import { fonts } from './typography';

interface PlusFreeSheetProps {
  visible: boolean;
  onClose: () => void;
}

export default function PlusFreeSheet({ visible, onClose }: PlusFreeSheetProps) {
  const theme = useActiveTheme() === 'dark' ? themeColors.dark : themeColors.light;
  const s = dialogStyles(theme);
  const cta = buttonColors(theme, 'primary');

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={s.overlay} onPress={onClose} accessible={false}>
        <Pressable style={[s.card, styles.card]} accessible={false}>
          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={styles.titleRow}>
              <MaterialCommunityIcons name="crown-outline" size={28} color={theme.coral} />
              <Text style={[s.title, styles.title]} accessibilityRole="header">
                Plus is on, and free
              </Text>
            </View>
            {PLUS_EARLY_ACCESS_FEATURES.map((feature) => (
              <View key={feature.title} style={styles.feature}>
                <Ionicons name="checkmark-circle" size={22} color={theme.primary} />
                <View style={styles.featureText}>
                  <Text style={[styles.featureTitle, { color: theme.text }]}>{feature.title}</Text>
                  <Text style={[styles.featureBody, { color: theme.secondaryText }]}>{feature.body}</Text>
                </View>
              </View>
            ))}
            <Text style={[styles.promise, { color: theme.text, backgroundColor: theme.inputBg }]}>
              {PLUS_EARLY_ACCESS_PROMISE}
            </Text>
            <TouchableOpacity
              style={[s.button, { backgroundColor: cta.backgroundColor }]}
              onPress={onClose}
              accessibilityRole="button"
            >
              <Text style={[s.buttonText, { color: cta.color }]}>Got it</Text>
            </TouchableOpacity>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { maxHeight: '86%' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  title: { flex: 1 },
  feature: { flexDirection: 'row', gap: 10, paddingVertical: 7 },
  featureText: { flex: 1 },
  featureTitle: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 22 },
  featureBody: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  promise: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    lineHeight: 20,
    borderRadius: 14,
    padding: 14,
    marginTop: 12,
    marginBottom: 16,
    overflow: 'hidden',
  },
});
