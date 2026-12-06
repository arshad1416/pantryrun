/**
 * MemberAvatars — a row of round initials for the family members sharing
 * this list, as in the "This week" mockup. Renders nothing for a solo user.
 */

import React, { useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useFamilyStore } from '../state/useFamilyStore';
import { getFamilyId } from '../identity/family';
import { fonts } from './typography';

const AVATAR_COLORS = ['#3F7D4E', '#F97362', '#8B3FD9', '#2563EB', '#D97706'];
const MAX_SHOWN = 5;

function initialFor(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}

export default function MemberAvatars() {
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

  const list = Object.values(members).filter((m) => !m.isDeleted);
  if (list.length < 2) return null;

  const shown = list.slice(0, MAX_SHOWN);
  const extra = list.length - shown.length;
  const names = list.map((m) => m.displayName).join(', ');

  return (
    <View style={styles.row} accessible accessibilityLabel={`Shared with ${names}`}>
      {shown.map((m, i) => (
        <View key={m.id} style={[styles.avatar, { backgroundColor: AVATAR_COLORS[i % AVATAR_COLORS.length] }]}>
          <Text style={styles.initial}>{initialFor(m.displayName)}</Text>
        </View>
      ))}
      {extra > 0 && (
        <View style={[styles.avatar, styles.extra]}>
          <Text style={styles.initial}>+{extra}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  extra: { backgroundColor: '#5F6F66' },
  initial: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 16 },
});
