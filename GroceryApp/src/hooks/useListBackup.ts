/**
 * useListBackup — whether this phone's lists would survive losing it, and
 * turning that on. Shared by Home, the Family tab and Welcome.
 */

import { useCallback, useEffect, useState } from 'react';
import { Alert } from '../components/dialog/dialogStore';
import { backupResultCopy, type ListBackupStatus } from '../identity/listBackupStatus';

export function useListBackup() {
  /** null until read. */
  const [status, setStatus] = useState<ListBackupStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const { readListBackupStatus } = await import('../identity/listBackupStatus');
    setStatus(await readListBackupStatus());
  }, []);

  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    refresh().catch(() => {});
    import('../identity/keyBackup')
      .then(({ onKeyBackupStatusChange }) => {
        if (alive) unsubscribe = onKeyBackupStatusChange(() => refresh().catch(() => {}));
      })
      .catch(() => {});
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [refresh]);

  /** Turn backup on and say how it went; `showWords` opens the 12 words when they are the only way back. */
  const turnOn = useCallback(async (showWords?: () => void) => {
    setBusy(true);
    try {
      const { turnOnListBackup } = await import('../identity/listBackup');
      const outcome = await turnOnListBackup();
      const { readListBackupStatus } = await import('../identity/listBackupStatus');
      const next = await readListBackupStatus();
      setStatus(next);
      const { title, message } = backupResultCopy(outcome, next);
      const needsWords = outcome === 'connected' && !next.account;
      Alert.alert(
        title,
        needsWords && !showWords
          ? 'Next, save the 12 words that open them on a new phone. The Family tab has them whenever you are ready.'
          : message,
        needsWords && showWords ? [{ text: 'Later', style: 'cancel' }, { text: 'See my 12 words', onPress: showWords }] : undefined,
      );
    } finally {
      setBusy(false);
    }
  }, []);

  return { status, busy, refresh, turnOn };
}
