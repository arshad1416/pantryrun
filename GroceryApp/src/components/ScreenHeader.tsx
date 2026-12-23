/**
 * ScreenHeader — the top of a screen: a deep-green title with plain icon
 * buttons on the right. Home adds the logo above it; a screen opened from
 * another one gets a single row with a back chevron, so its content starts
 * higher. Optional children render under the title.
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
  /** Shows the PantryRun logo above the title. */
  logo?: boolean;
  /** Shows a back chevron before a smaller title. */
  onBack?: () => void;
  backLabel?: string;
  children?: React.ReactNode;
}

export default function ScreenHeader({ title, actions = [], logo = false, onBack, backLabel = 'Go back', children }: ScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  const isDark = useActiveTheme() === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      {logo ? (
        <View style={styles.logoRow}>
          <PantryRunLogo size={28} color={theme.title} background={theme.bg} />
        </View>
      ) : null}

      <View style={styles.titleRow}>
        {onBack ? (
          <TouchableOpacity
            onPress={onBack}
            style={[styles.iconBtn, styles.back]}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
          >
            <Ionicons name="chevron-back" size={28} color={theme.title} />
          </TouchableOpacity>
        ) : null}
        <Text
          style={[styles.title, onBack && styles.titleSmall, { color: theme.title }]}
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
              <Ionicons name={a.icon} size={28} color={a.active ? theme.link : theme.title} />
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
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
  },
  title: {
    flex: 1,
    fontFamily: fonts.extrabold,
    fontSize: 36,
    lineHeight: 44,
    letterSpacing: -0.5,
  },
  titleSmall: { fontSize: 28, lineHeight: 36, letterSpacing: -0.3 },
  back: { marginLeft: -14 },
  actions: {
    marginLeft: 8,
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
