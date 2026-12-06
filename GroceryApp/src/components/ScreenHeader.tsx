/**
 * ScreenHeader — the redesign's top-of-screen block: a small PantryRun logo
 * row, then a large deep-green title with plain icon buttons on the right.
 * Optional children render under the title (member avatars, a subtitle).
 */

import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import PantryRunLogo from './PantryRunLogo';
import { fonts } from './typography';

export interface HeaderAction {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  /** Highlights the icon, e.g. while search is open. */
  active?: boolean;
  expanded?: boolean;
}

interface ScreenHeaderProps {
  title: string;
  actions?: HeaderAction[];
  /** Shows a back chevron before the logo; the logo row becomes the back button. */
  onBack?: () => void;
  backLabel?: string;
  children?: React.ReactNode;
}

export default function ScreenHeader({ title, actions = [], onBack, backLabel = 'Go back', children }: ScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  const isDark = useActiveTheme() === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  const logo = <PantryRunLogo size={28} color={theme.title} background={theme.bg} />;

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      {onBack ? (
        <TouchableOpacity
          onPress={onBack}
          style={styles.logoRow}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={backLabel}
        >
          <Ionicons name="chevron-back" size={24} color={theme.title} />
          {logo}
        </TouchableOpacity>
      ) : (
        <View style={styles.logoRow}>{logo}</View>
      )}

      <View style={styles.titleRow}>
        <Text
          style={[styles.title, { color: theme.title }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          accessibilityRole="header"
        >
          {title}
        </Text>
        <View style={styles.actions}>
          {actions.map((a) => (
            <TouchableOpacity
              key={a.label}
              onPress={a.onPress}
              style={styles.iconBtn}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              accessibilityState={a.expanded === undefined ? undefined : { expanded: a.expanded }}
            >
              <Ionicons name={a.icon} size={28} color={a.active ? theme.primary : theme.title} />
            </TouchableOpacity>
          ))}
        </View>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: 48,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    flex: 1,
    fontFamily: fonts.extrabold,
    fontSize: 36,
    lineHeight: 44,
    letterSpacing: -0.5,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
