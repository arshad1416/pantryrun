/**
 * Welcome's "Welcome back" restore from the automatic Apple / Google account
 * backup (identity/keyBackup). Lives outside WelcomeScreen so the Welcome
 * screen itself stays free of key and recovery-words jargon.
 */

import { updateSettings } from '../config/settings';
import { getMasterKeyType } from '../crypto';
import { recoverFromPhrase, RecoveryOverwriteError, getStoredRecoveryPhrase } from '../identity/recovery';
import {
  getKeyBackupProvider,
  readBackedUpFamilyKey,
  shouldOfferRestore,
  type FamilyKeyBackupPayload,
  type KeyBackupProvider,
} from '../identity/keyBackup';
import { afterFamilyKeyRecovered, rejoinAfterRecovery, restoreOutcomeCopy } from '../identity/postRecovery';

// Re-exported so the Welcome screen imports nothing recovery-named.
export { restoreOutcomeCopy };
import type { RejoinOutcome } from '../identity/familyRejoin';
import { confirmKeyReplacement } from './confirmKeyReplacement';

/** A backup worth offering, or null (none, invalid, ours, or lists exist). */
export async function findAccountBackupOffer(
  listCount: number,
): Promise<{ payload: FamilyKeyBackupPayload; provider: KeyBackupProvider | null } | null> {
  const payload = await readBackedUpFamilyKey();
  if (!payload) return null;
  const localPhrase = await getStoredRecoveryPhrase();
  if (!shouldOfferRestore({ payload, localPhrase, listCount })) return null;
  return { payload, provider: getKeyBackupProvider() };
}

/**
 * Restore the family key from the account backup's phrase.
 *
 * The device reaching Welcome already holds a key: bootstrapSync minted one
 * for a fresh family of one moments ago. recoverFromPhrase refuses to replace
 * a key without explicit consent (RecoveryOverwriteError), because replacing
 * it orphans whatever was encrypted under it. Here that refusal is waived
 * only when there is provably nothing to orphan: the key is the first-run
 * 'device' key AND the local database holds no lists and no items at all
 * (deleted ones included). In every other case the same confirmation
 * RecoveryScreen shows is asked. The phrase came from the account backup and
 * already passed verifyRecoveryPhrase (checksum) in parseFamilyKeyBackupPayload;
 * recoverFromPhrase validates it again.
 *
 * @returns false when the user declined the replacement.
 */
export async function restoreFamilyKeyFromBackup(phrase: string): Promise<boolean> {
  try {
    await recoverFromPhrase(phrase);
    return true;
  } catch (err) {
    if (!(err instanceof RecoveryOverwriteError)) throw err;
    let nothingToOrphan = false;
    try {
      const keyType = await getMasterKeyType();
      const { getDatabase } = await import('../storage/database');
      const db = getDatabase();
      const [listRows, itemRows] = await Promise.all([
        db.get('grocery_lists').query().fetchCount(),
        db.get('grocery_items').query().fetchCount(),
      ]);
      nothingToOrphan = keyType === 'device' && listRows === 0 && itemRows === 0;
    } catch {
      nothingToOrphan = false;
    }
    if (!nothingToOrphan && !(await confirmKeyReplacement(err.message))) return false;
    await recoverFromPhrase(phrase, { allowOverwrite: true });
    return true;
  }
}

/**
 * "Restore my lists": restore the key, finish Welcome, rejoin the same family
 * on the server (so the lists come back), then run the same after-restore
 * steps RecoveryScreen runs.
 *
 * recoveryPhraseAcknowledged is set only AFTER a successful restore: the
 * words are already safe in the phone's account, so the Home banner has
 * nothing to ask for.
 *
 * @returns null when the user declined the key replacement; otherwise what
 *   happened with the lists (restoreOutcomeCopy turns it into words).
 */
export async function restoreFromAccountBackup(phrase: string): Promise<RejoinOutcome | null> {
  const restored = await restoreFamilyKeyFromBackup(phrase);
  if (!restored) return null;
  await updateSettings({
    hasCompletedWelcome: true,
    welcomeCompletedAt: Date.now(),
    recoveryPhraseAcknowledged: true,
  });
  // Before afterFamilyKeyRecovered: sync must connect with the new enrollment
  // and the backup refresh must write the rejoined family.
  const outcome = await rejoinAfterRecovery(phrase);
  afterFamilyKeyRecovered();
  return outcome;
}
