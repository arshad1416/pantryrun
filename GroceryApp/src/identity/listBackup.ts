/**
 * List backup for people who haven't invited anyone.
 *
 * Lists come back on a new phone only when two things exist: an encrypted
 * copy on the server (this phone is signed in to it) and the family key
 * (in the phone's Apple / Google account, or as recovery words). Sharing sets
 * up the first by itself; this turns it on for someone shopping alone, only
 * when they ask for it.
 */

import { getSettings, updateSettings } from '../config/settings';
import { getRelayToken } from './enroll';
import { connectToServer, type ConnectOutcome } from './serverConnection';

/** True when lists are copied to the server (backup turned on, or sharing). */
export async function isListBackupOn(): Promise<boolean> {
  return (await getRelayToken()) !== null;
}

/** Asked for, but the server hasn't been reached yet. */
export function isListBackupPending(): boolean {
  try {
    return getSettings().listBackupRequested === true;
  } catch {
    return false;
  }
}

/** Turn backup on. When the phone is offline the wish is kept and retried at the next launch. */
export async function turnOnListBackup(): Promise<ConnectOutcome> {
  const outcome = await connectToServer();
  await updateSettings({ listBackupRequested: outcome === 'offline' ? true : undefined });
  const keyBackup = await import('./keyBackup');
  // Records the server address next to the key, and tells screens to refresh.
  await keyBackup.reconcileFamilyKeyBackup();
  return outcome;
}

let retriedThisRun = false;

/** Test hook. */
export function __resetListBackupForTests(): void {
  retriedThisRun = false;
}

/** At launch: finish a backup that was asked for while offline. Once per run. */
export async function retryListBackup(): Promise<void> {
  if (retriedThisRun || !isListBackupPending()) return;
  retriedThisRun = true;
  await turnOnListBackup();
}
