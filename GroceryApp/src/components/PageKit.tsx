/**
 * PageKit — the shared look of screens opened from a tab (Join a family,
 * Recovery words, Help): a back header, rounded cards, a text field and
 * buttons, all on the theme so they follow light and dark mode.
 */

import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type TextInputProps,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

export const usePageTheme = () => themeColors[useActiveTheme()];

export function PageHeader({ title, onBack }: { title: string; onBack: () => void }) {
  const theme = usePageTheme();
  return (
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={onBack} accessibilityRole="button" accessibilityLabel="Go back">
        <Ionicons name="chevron-back" size={28} color={theme.title} />
      </TouchableOpacity>
      <Text style={[styles.headerTitle, { color: theme.title }]} accessibilityRole="header">
        {title}
      </Text>
    </View>
  );
}

export function PageCard({ title, children }: { title?: string; children: React.ReactNode }) {
  const theme = usePageTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.cardBg }]}>
      {title ? <Text style={[styles.cardTitle, { color: theme.title }]}>{title}</Text> : null}
      {children}
    </View>
  );
}

export function PageText({ children, tone = 'text' }: { children: React.ReactNode; tone?: 'text' | 'quiet' | 'danger' }) {
  const theme = usePageTheme();
  const color = tone === 'quiet' ? theme.secondaryText : tone === 'danger' ? theme.danger : theme.text;
  return (
    <Text textBreakStrategy="simple" style={[styles.text, { color }]} accessibilityLiveRegion={tone === 'danger' ? 'polite' : 'none'}>
      {children}
    </Text>
  );
}

export function PageInput(props: TextInputProps & { invalid?: boolean }) {
  const theme = usePageTheme();
  const { invalid, style, ...rest } = props;
  return (
    <TextInput
      placeholderTextColor={theme.secondaryText}
      autoCapitalize="none"
      autoCorrect={false}
      {...rest}
      style={[
        styles.input,
        { color: theme.text, backgroundColor: theme.inputBg, borderColor: invalid ? theme.danger : theme.border },
        style,
      ]}
    />
  );
}

interface FoldRowProps {
  label: string;
  /** The current choice, shown while folded. */
  value: string;
  open: boolean;
  onToggle: () => void;
  /** First in its card: no line above. */
  first?: boolean;
  children: React.ReactNode;
}

/** A row that shows a setting's current value and opens to change it. */
export function FoldRow({ label, value, open, onToggle, first, children }: FoldRowProps) {
  const theme = usePageTheme();
  return (
    <View style={first ? undefined : [styles.foldLine, { borderTopColor: theme.border }]}>
      <TouchableOpacity
        style={styles.fold}
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
        accessibilityState={{ expanded: open }}
      >
        <Text style={[styles.foldLabel, { color: theme.text }]}>{label}</Text>
        <Text style={[styles.foldValue, { color: theme.secondaryText }]} numberOfLines={1}>
          {value}
        </Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={20} color={theme.secondaryText} />
      </TouchableOpacity>
      {open ? <View style={styles.foldBody}>{children}</View> : null}
    </View>
  );
}

interface PageButtonProps {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'link';
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  disabled?: boolean;
  busy?: boolean;
  expanded?: boolean;
}

export function PageButton({ label, onPress, kind = 'primary', icon, disabled, busy, expanded }: PageButtonProps) {
  const theme = usePageTheme();
  const off = disabled && !busy;
  const color = off ? theme.secondaryText : kind === 'primary' ? '#FFFFFF' : theme.title;
  return (
    <TouchableOpacity
      style={[
        styles.button,
        kind === 'primary' && { backgroundColor: theme.primary },
        kind === 'secondary' && { borderWidth: 1.5, borderColor: theme.border },
        kind === 'link' && styles.link,
        off && kind !== 'link' && { backgroundColor: theme.disabledBg, borderWidth: 0 },
      ]}
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy, expanded }}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : icon ? <Ionicons name={icon} size={20} color={color} /> : null}
      <Text style={[styles.buttonText, { color }, kind === 'link' && styles.linkText]}>{label}</Text>
    </TouchableOpacity>
  );
}

/** A small choice in a row or grid of choices. */
export function Chip({ label, active, onPress, hint }: { label: string; active: boolean; onPress: () => void; hint?: string }) {
  const theme = usePageTheme();
  return (
    <TouchableOpacity
      style={[styles.chip, { backgroundColor: active ? theme.primary : theme.inputBg }]}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityHint={hint}
    >
      <Text style={[styles.chipText, { color: active ? theme.onPrimary : theme.text }, active && { fontFamily: fonts.bold }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 20, paddingTop: 8, paddingBottom: 8 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, fontFamily: fonts.extrabold, fontSize: 28, lineHeight: 36, letterSpacing: -0.3 },
  card: { marginHorizontal: 16, marginBottom: 14, borderRadius: 22, padding: 18 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 26, marginBottom: 6 },
  text: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 23, marginBottom: 12 },
  input: {
    minHeight: 52,
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: fonts.regular,
    fontSize: 16,
    marginBottom: 12,
  },
  button: {
    minHeight: 52,
    borderRadius: 26,
    paddingHorizontal: 20,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 6,
  },
  buttonText: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 23, textAlign: 'center', flexShrink: 1 },
  link: { minHeight: 48, paddingHorizontal: 0, marginBottom: 0 },
  fold: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10 },
  foldLine: { borderTopWidth: StyleSheet.hairlineWidth },
  foldLabel: { fontFamily: fonts.semibold, fontSize: 17 },
  foldValue: { flex: 1, fontFamily: fonts.regular, fontSize: 16, textAlign: 'right' },
  foldBody: { paddingTop: 4, paddingBottom: 14 },
  chip: { minHeight: 40, borderRadius: 20, paddingHorizontal: 16, justifyContent: 'center' },
  chipText: { fontFamily: fonts.semibold, fontSize: 15 },
  linkText: { fontSize: 16, textDecorationLine: 'underline' },
});
