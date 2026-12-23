/**
 * Deleting the locked copy of the family's lists from the server.
 *
 * This phone stops syncing first, so it can't put the copy straight back, and
 * stays signed in for prices alone. The lists on the phone are not touched.
 */

import { updateSettings } from '../config/settings';
import { RelayRequestError, relayPostJson } from '../pricing/relay-client';
import { getRelayToken, getSyncToken, setPricesOnly } from './enroll';

/**
 * 'shared': another phone still syncs with this family, so ask before going on.
 * 'unsupported': the server is older than this feature.
 */
export type DeleteCopyOutcome = 'deleted' | 'shared' | 'unsupported' | 'offline' | 'failed';

/** True when this phone is signed in to a server that may hold a copy. */
export async function canDeleteServerCopy(): Promise<boolean> {
  return (await getRelayToken()) !== null;
}

/** Stop or resume sending lists. Lists are loaded again either way, so edits keep saving on this phone. */
async function setSyncing(on: boolean): Promise<void> {
  const [{ syncManager }, { bootstrapSync }] = await Promise.all([
    import('../sync/sync-manager'),
    import('../sync/bootstrap'),
  ]);
  await setPricesOnly(!on);
  await syncManager.disconnect();
  await bootstrapSync();
}

/** Delete the server's copy. Never throws; anything but 'deleted' leaves backup and sharing as they were. */
export async function deleteServerCopy({ evenIfShared = false } = {}): Promise<DeleteCopyOutcome> {
  let wasSyncing = false;
  try {
    wasSyncing = (await getSyncToken()) !== null;
    if (wasSyncing) await setSyncing(false);
    await relayPostJson('/family/delete-copy', { evenIfShared });
  } catch (err) {
    if (wasSyncing) await setSyncing(true).catch(() => {});
    if (!(err instanceof RelayRequestError)) return 'failed';
    if (err.status === 409) return 'shared';
    if (err.status === 404) return 'unsupported';
    return err.status === undefined ? 'offline' : 'failed';
  }
  // They chose to keep lists off the server: Home shouldn't offer a backup again.
  await updateSettings({ listBackupRequested: undefined, listBackupDeclined: true }).catch(() => {});
  // The spare key no longer points to a server that has the lists.
  const { reconcileFamilyKeyBackup } = await import('./keyBackup');
  await reconcileFamilyKeyBackup().catch(() => {});
  return 'deleted';
}
