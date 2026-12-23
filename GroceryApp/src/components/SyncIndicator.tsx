/**
 * SyncIndicator — Shows sync state (syncing/error/offline/synced) in the header.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import type { SyncState } from '../types';
import { LOCAL_ONLY_LABEL, useSyncStore, syncIndicatorStatus } from '../state/useSyncStore';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from './groceryTheme';
import RiveStateView from './RiveStateView';
import { SYNCED_RIVE, getRive, getSyncedSource, useReduceMotion } from './riveSupport';
import { fonts } from './typography';

const SYNCED_ICON_SIZE = 20;
const CONNECTED_GREEN = '#10B981';

interface SyncIndicatorProps {
  listId?: string;
  /** Render nothing on a phone that shares with nobody: there is nothing to report. */
  hideWhenLocal?: boolean;
}

export default function SyncIndicator({ listId, hideWhenLocal = false }: SyncIndicatorProps) {
  const connectionState = useSyncStore((s) => s.connectionState);
  const syncState: SyncState = useSyncStore((s) => s.syncState);
  const lastSyncedAt: number | null = useSyncStore((s) => s.lastSyncedAt);
  const errorMessage: string | null = useSyncStore((s) => s.error);
  const undecryptableLists = useSyncStore((s) => s.undecryptableLists);
  const recoveryPendingLists = useSyncStore((s) => s.recoveryPendingLists);
  const persistenceError = useSyncStore((s) => s.persistenceError);
  const storageRecoveryError = useSyncStore((s) => s.storageRecoveryError);
  const reduceMotion = useReduceMotion();
  const activeTheme = useActiveTheme();
  const theme = activeTheme === 'dark' ? themeColors.dark : themeColors.light;

  const { label, color } = syncIndicatorStatus({
    activeListId: listId,
    connectionState,
    syncState,
    error: errorMessage,
    undecryptableLists,
    recoveryPendingLists,
    persistenceError,
    storageRecoveryError,
  });

  if (hideWhenLocal && label === LOCAL_ONLY_LABEL) return null;

  // Don't show a "last synced" time when nothing has ever synced — nor when
  // the data cannot be read, where a fresh timestamp reads as reassurance.
  const timeLabel =
    lastSyncedAt && !persistenceError && !storageRecoveryError && syncState !== 'not_configured' && undecryptableLists.length === 0 && (!listId ? recoveryPendingLists.length === 0 : !recoveryPendingLists.includes(listId))
      ? new Date(lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : '';

  // The healthy state ("Connected"; the text stays as syncIndicatorStatus
  // words it) gets the Rive "Synced" artboard in place of the dot. Any other
  // state, reduce motion, or Rive being unavailable keeps the plain dot.
  const dot = <View style={[styles.syncDot, { backgroundColor: color }]} />;
  const rive = reduceMotion || color !== CONNECTED_GREEN || syncState === 'error' ? null : getRive();
  const source = rive ? getSyncedSource() : null;

  return (
    <View style={styles.syncIndicator}>
      {rive && source !== null ? (
        <RiveStateView
          rive={rive}
          source={source}
          artboardName={SYNCED_RIVE.artboardName}
          stateMachineName={SYNCED_RIVE.stateMachineName}
          size={SYNCED_ICON_SIZE}
          fallback={dot}
        />
      ) : (
        dot
      )}
      <Text style={[styles.syncText, { color: theme.secondaryText }]}>
        {label}
        {timeLabel ? ` · ${timeLabel}` : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  syncIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  syncDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  syncText: {
    fontFamily: fonts.regular,
    fontSize: 13,
  },
});
