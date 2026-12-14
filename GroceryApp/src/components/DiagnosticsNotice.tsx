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
import { fonts } from './typography';

export default function DiagnosticsNotice() {
  const [visible, setVisible] = useState(false);
  const insets = useSafeAreaInsets();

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
      <View style={styles.card} accessibilityRole="alert">
        <Text style={styles.title}>Tester build</Text>
        <Text style={styles.body}>
          PantryRun shares crash reports and usage diagnostics (screen names,
          button IDs, timings, app version) to help fix problems. Your list
          contents and item names are never sent. You can turn this off in
          Settings → Privacy.
        </Text>
        <TouchableOpacity
          style={styles.button}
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
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 8,
  },
  title: { fontSize: 16, fontFamily: fonts.bold, color: '#1A1A1A', marginBottom: 6 },
  body: { fontSize: 13, lineHeight: 19, color: '#4B5563' },
  button: {
    alignSelf: 'flex-end',
    marginTop: 12,
    backgroundColor: '#10B981',
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 12,
  },
  buttonText: { color: '#fff', fontSize: 14, fontFamily: fonts.bold },
});
