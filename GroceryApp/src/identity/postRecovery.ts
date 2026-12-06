/**
 * What happens after the family key has been restored from a recovery phrase
 * — shared by RecoveryScreen (typed words) and Welcome (automatic Apple /
 * Google account backup) so the two paths cannot drift apart.
 *
 * Kept free of React Native so it can be unit-tested.
 */

import type { RejoinOutcome } from './familyRejoin';

/**
 * Fire-and-forget: hydrate/connect sync with the restored key (also runs on
 * every app start) and back the restored family's phrase up to the phone's
 * account (respects the setting; never throws). Neither blocks the UI.
 */
export function afterFamilyKeyRecovered(): void {
  import('../sync/bootstrap')
    .then(({ bootstrapSync }) => bootstrapSync())
    .catch(() => {});
  import('./keyBackup')
    .then(({ backUpFamilyKey }) => backUpFamilyKey())
    .catch(() => {});
}

/**
 * Rejoin the restored family on the server, when this phone can know which
 * family that is: the Apple / Google account backup holds the familyId and
 * server for the same phrase. Must finish BEFORE afterFamilyKeyRecovered(), so
 * sync connects with the new enrollment and the backup refresh writes the
 * right family. Never throws.
 */
export async function rejoinAfterRecovery(phrase: string): Promise<RejoinOutcome> {
  try {
    let backup: { familyId: string; server?: string } | null = null;
    try {
      const { findBackupForPhrase } = await import('./keyBackup');
      backup = await findBackupForPhrase(phrase);
    } catch {
      backup = null;
    }
    const { rejoinRecoveredFamily } = await import('./familyRejoin');
    return await rejoinRecoveredFamily({
      phrase,
      familyId: backup?.familyId ?? null,
      server: backup?.server ?? null,
    });
  } catch {
    return 'family-unknown';
  }
}

const ASK_FOR_INVITE = 'ask a family member to invite you from their phone.';

/** What to tell the person after a restore. Plain words only — no "relay". */
export function restoreOutcomeCopy(
  outcome: RejoinOutcome,
  context: 'welcome' | 'recovery',
): { title: string; message: string } {
  const keyBack = 'Your family key is back';
  switch (outcome) {
    case 'rejoined':
      return {
        title: 'Your lists are back',
        message: "Your family's lists are downloading from the server now. They'll show up on Home in a moment.",
      };
    case 'already-connected':
      return context === 'welcome'
        ? {
            title: 'Welcome back',
            message: "Your family's key is back on this phone, so your family's lists can be opened here again.",
          }
        : {
            title: 'Recovery Successful',
            message: 'Your family key has been recovered. You can now access your shared lists.',
          };
    case 'not-synced':
      return {
        title: keyBack,
        message:
          "Your lists weren't being saved to a server, so there is nothing to download — they were only on your old phone. " +
          'New lists you make here are protected with your family key.',
      };
    case 'family-unknown':
      return {
        title: context === 'welcome' ? keyBack : 'Recovery Successful',
        message: `Your family key has been recovered. To get your family's lists on this phone, ${ASK_FOR_INVITE}`,
      };
    case 'pending-unreachable':
      return {
        title: keyBack,
        message:
          'Your lists will come back once this phone can reach the server. PantryRun will try again the next time you open it. ' +
          `If they still don't appear, ${ASK_FOR_INVITE}`,
      };
    case 'pending-refused':
      return {
        title: keyBack,
        message:
          "The server couldn't confirm this phone yet, so your lists haven't come back. PantryRun will try again the next time you open it. " +
          `To get them sooner, ${ASK_FOR_INVITE}`,
      };
  }
}
