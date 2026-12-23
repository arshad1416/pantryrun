/**
 * One-time notice shown to tester builds: diagnostics are on by default and
 * can be switched off in Settings → Privacy. Dismissal is persisted, so it
 * appears once per install.
 */

import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  hasSeenTesterNotice,
  isTesterBuild,
  markTesterNoticeSeen,
} from '../diagnostics/consent';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

export default function DiagnosticsNotice() {
  const [visible, setVisible] = useState(false);
  const insets = useSafeAreaInsets();
  const theme = themeColors[useActiveTheme()];

  useEffect(() => {
    setVisible(isTesterBuild() && !hasSeenTesterNotice());
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    void markTesterNoticeSeen();
  };

  return (
    <View style={[styles.overlay, { paddingBottom: insets.bottom + 16 }]} pointerEvents="box-none">
      <View style={[styles.card, { backgroundColor: theme.cardBg }]} accessibilityRole="alert">
        <Text style={[styles.title, { color: theme.title }]}>Tester build</Text>
        <Text style={[styles.body, { color: theme.secondaryText }]}>
          PantryRun shares crash reports and usage diagnostics (screen names,
          button IDs, timings, app version) to help fix problems. Your list
          contents and item names are never sent. You can turn this off in
          Settings → Privacy.
        </Text>
        <TouchableOpacity
          style={[styles.button, { backgroundColor: theme.primary }]}
          onPress={dismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss tester diagnostics notice"
        >
          <Text style={styles.buttonText}>Got it</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
  },
  card: {
    borderRadius: 18,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 8,
  },
  title: { fontSize: 17, fontFamily: fonts.bold, marginBottom: 6 },
  body: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  button: {
    alignSelf: 'flex-end',
    marginTop: 12,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 24,
    borderRadius: 22,
  },
  buttonText: { color: '#fff', fontSize: 16, fontFamily: fonts.bold },
});
