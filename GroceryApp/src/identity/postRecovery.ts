/**
 * What happens after the family key has been restored from a recovery phrase
 * — shared by RecoveryScreen (typed words) and Welcome (automatic Apple /
 * Google account backup) so the two paths cannot drift apart.
 *
 * Kept free of React Native so it can be unit-tested.
 */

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
