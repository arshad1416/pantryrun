/**
 * NoticeCard — one thing worth knowing, with one thing to do about it. Used
 * on Home for backup prompts; optionally dismissible.
 */

import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

interface NoticeCardProps {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  body: string;
  action: string;
  onPress: () => void;
  onDismiss?: () => void;
}

export default function NoticeCard({ icon, title, body, action, onPress, onDismiss }: NoticeCardProps) {
  const theme = themeColors[useActiveTheme()];
  return (
    <View style={[styles.card, { backgroundColor: theme.sectionBg }]}>
      <Ionicons name={icon} size={24} color={theme.title} style={styles.icon} />
      <View style={styles.text}>
        <Text style={[styles.title, { color: theme.title }]}>{title}</Text>
        <Text style={[styles.body, { color: theme.text }]}>{body}</Text>
        <TouchableOpacity style={styles.action} onPress={onPress} accessibilityRole="button">
          <Text style={[styles.actionText, { color: theme.title }]}>{action}</Text>
        </TouchableOpacity>
      </View>
      {onDismiss ? (
        <TouchableOpacity
          style={styles.close}
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel={`Dismiss: ${title}`}
        >
          <Ionicons name="close" size={20} color={theme.secondaryText} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    marginHorizontal: 20,
    marginBottom: 12,
    paddingLeft: 16,
    paddingTop: 14,
    paddingBottom: 4,
    borderRadius: 18,
  },
  icon: { marginRight: 12 },
  text: { flex: 1, paddingRight: 12 },
  title: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 22 },
  body: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginTop: 2 },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingRight: 16 },
  actionText: { fontFamily: fonts.bold, fontSize: 15, textDecorationLine: 'underline' },
  close: { width: 44, height: 44, marginTop: -10, alignItems: 'center', justifyContent: 'center' },
});
