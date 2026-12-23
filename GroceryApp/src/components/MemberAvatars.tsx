/**
 * MemberAvatars — a row of round initials for the family members sharing
 * this list, as in the "This week" mockup. Renders nothing for a solo user.
 */

import React, { useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useFamilyStore } from '../state/useFamilyStore';
import { getFamilyId } from '../identity/family';
import { byJoinOrder, memberColor } from '../utils/memberColor';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';

const MAX_SHOWN = 3;

function initialFor(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}

export default function MemberAvatars() {
  const theme = themeColors[useActiveTheme()];
  const members = useFamilyStore((s) => s.members);
  const loadMembers = useFamilyStore((s) => s.loadMembers);

  useEffect(() => {
    let active = true;
    void getFamilyId()
      .then((familyId) => {
        if (active && familyId) return loadMembers(familyId);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [loadMembers]);

  const list = byJoinOrder(Object.values(members).filter((m) => !m.isDeleted));
  if (list.length < 2) return null;

  const shown = list.slice(0, MAX_SHOWN);
  const extra = list.length - shown.length;
  const names = list.map((m) => m.displayName).join(', ');

  return (
    <View style={styles.row} accessible accessibilityLabel={`Shared with ${names}`}>
      {shown.map((m) => (
        <View key={m.id} style={[styles.avatar, { backgroundColor: memberColor(m.id, list), borderColor: theme.bg }]}>
          <Text style={styles.initial} maxFontSizeMultiplier={1}>{initialFor(m.displayName)}</Text>
        </View>
      ))}
      {extra > 0 && (
        <View style={[styles.avatar, styles.extra, { borderColor: theme.bg }]}>
          <Text style={styles.initial} maxFontSizeMultiplier={1}>+{extra}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingLeft: 8 },
  avatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    marginLeft: -8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  extra: { backgroundColor: '#5F6F66' },
  initial: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 13, lineHeight: 17 },
});
