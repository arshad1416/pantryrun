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

  /** Turn backup on and say how it went. */
  const turnOn = useCallback(async () => {
    setBusy(true);
    try {
      const { turnOnListBackup } = await import('../identity/listBackup');
      const outcome = await turnOnListBackup();
      const { readListBackupStatus } = await import('../identity/listBackupStatus');
      const next = await readListBackupStatus();
      setStatus(next);
      const { title, message } = backupResultCopy(outcome, next);
      Alert.alert(title, message);
    } finally {
      setBusy(false);
    }
  }, []);

  return { status, busy, refresh, turnOn };
}
