/**
 * Would these lists come back on a new phone? That takes two things, and the
 * app must never call lists "backed up" with only one of them:
 *  - the encrypted copy on the server (`lists`), and
 *  - a way to open it: the key in the phone's Google / Apple account
 *    (`account`), or the 12 recovery words.
 */

import type { ConnectOutcome } from './serverConnection';

export interface ListBackupStatus {
  /** 'pending': asked for while offline. */
  lists: 'on' | 'off' | 'pending';
  /** The account that brings the lists back, or null when only recovery words will. */
  account: 'Google account' | 'Apple account' | null;
}

export async function readListBackupStatus(): Promise<ListBackupStatus> {
  const [{ isListBackupOn, isListBackupPending }, { getKeyBackupStatus }] = await Promise.all([
    import('./listBackup'),
    import('./keyBackup'),
  ]);
  const key = await getKeyBackupStatus();
  return {
    lists: (await isListBackupOn()) ? 'on' : isListBackupPending() ? 'pending' : 'off',
    account:
      key.available && key.enabled && key.savedAt !== null
        ? key.provider === 'apple'
          ? 'Apple account'
          : 'Google account'
        : null,
  };
}

/** How the lists come back on a new phone. */
export function howToGetListsBack(account: ListBackupStatus['account']): string {
  return account
    ? `On a new phone, sign in to the same ${account} and PantryRun will offer to bring your lists back.`
    : 'You need your 12 recovery words to open them on a new phone. Write them down and keep them somewhere safe.';
}

export function backupResultCopy(
  outcome: ConnectOutcome,
  status: ListBackupStatus,
): { title: string; message: string } {
  switch (outcome) {
    case 'connected':
      return { title: 'Your lists are backed up', message: howToGetListsBack(status.account) };
    case 'offline':
      return {
        title: "We'll back up when you're online",
        message: "PantryRun couldn't reach its server. It will try again the next time you open the app.",
      };
    default:
      return {
        title: "Couldn't turn on backup",
        message: 'Your lists are still safe on this phone. Try again later from the Family tab.',
      };
  }
}
