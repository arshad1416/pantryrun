/**
 * InfoButton — small "i" button that explains a Settings option in plain words.
 */

import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { Alert } from './dialog/dialogStore';

import { SETTINGS_HELP, type SettingsHelpKey } from '../content/settingsHelp';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface InfoButtonProps {
  helpKey: SettingsHelpKey;
}

export default function InfoButton({ helpKey }: InfoButtonProps) {
  const activeTheme = useActiveTheme();
  const theme = activeTheme === 'dark' ? themeColors.dark : themeColors.light;
  const entry = SETTINGS_HELP[helpKey];
  if (!entry) return null;

  return (
    <TouchableOpacity
      onPress={() => Alert.alert(entry.title, entry.body, [{ text: 'Got it' }])}
      hitSlop={{ top: 11, bottom: 11, left: 11, right: 11 }}
      style={[styles.button, { borderColor: theme.primary }]}
      accessibilityRole="button"
      accessibilityLabel={`About ${entry.title}`}
      accessibilityHint="Shows an explanation"
      testID={`info-${helpKey}`}
    >
      <Text style={[styles.glyph, { color: theme.primary }]}>i</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  glyph: {
    fontSize: 13,
    fontFamily: fonts.bold,
    fontStyle: 'italic',
    lineHeight: 16,
  },
});
