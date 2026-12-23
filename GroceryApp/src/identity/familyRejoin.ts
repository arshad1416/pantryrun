/**
 * Rejoin the SAME family on the sync server after the family key was restored
 * (Apple / Google account backup, or typed recovery words).
 *
 * WHY THIS EXISTS: restoring the phrase re-derives the master key, but the
 * relay only lets a device in with an invite signed by a key it has
 * registered for the family (relay-server/server.js /enroll,
 * familyFounderKeys). Those keys are device keys — derived from each device's
 * random box key — so they die with the phone. A solo user who lost their
 * only phone had the key back but no way onto the server, and empty lists.
 *
 * HOW (works with the relay as deployed — no server change):
 *
 *   recovery key  = Ed25519 keypair from
 *                   crypto_sign_seed_keypair(
 *                     crypto_kdf_derive_from_key(32, 1, 'rlyrecov', masterKey))
 *
 *   1. Every enrolled member device registers the family's recovery PUBLIC
 *      key with the relay once (ensureRecoveryAuthRegistered). /enroll
 *      already registers any signing key that comes with a valid proof of
 *      possession, on an enrollment that passed every invite check — so this
 *      needs an invite signed by the device's own, already-registered key.
 *   2. A restored phone derives the same keypair from the restored master
 *      key, signs a short-lived invite for the familyId with it, and enrolls
 *      (enrollRecoveredDevice), registering its own device key so it can
 *      invite others later. On connect the relay replays every stored
 *      encrypted update for the family, so the lists come back.
 *
 * SECURITY: the recovery key grants exactly what the master key already
 * implies — membership of the family. Anyone holding the master key can
 * already read and forge the family's encrypted updates; now they can also
 * reach the server copy. The relay only ever sees the public key and
 * signatures; the KDF is one-way, so neither reveals the master key, and the
 * 8-byte context keeps this subkey apart from the sync key ('yjs-sync',
 * crypto/index.ts). Nothing here logs keys, phrases, tokens or URLs.
 *
 * LIMITS:
 *  - The familyId is a random UUID, not derivable from the phrase. Typed
 *    words alone can rejoin only when the account backup on this phone holds
 *    the same phrase (it stores the familyId); otherwise nothing changes.
 *  - A family whose devices never ran this version has no recovery key on
 *    the server; the relay refuses (403) and the restore keeps the key and
 *    retries on later launches (another member's device may register it).
 *  - A user who never synced through a server has no server copy at all.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

import type { FamilyInviteToken } from '../types';

/** crypto_kdf context (exactly 8 bytes). Never reuse for anything else. */
export const RECOVERY_AUTH_KDF_CONTEXT = 'rlyrecov';
const RECOVERY_AUTH_SUBKEY_ID = 1;

/** Lifetime of the self-signed invites used here: one immediate enrollment. */
const REJOIN_INVITE_TTL_MS = 10 * 60 * 1000;
/** Don't retry a failed registration more than once a day. */
const REGISTRATION_RETRY_MS = 24 * 60 * 60 * 1000;

export type RejoinAttempt = 'rejoined' | 'unreachable' | 'refused';

export type RejoinOutcome =
  | 'rejoined' // back in the family on the server; lists are downloading
  | 'already-connected' // device was already enrolled in a family: nothing changed
  | 'not-synced' // family known, but it never synced through a server
  | 'family-unknown' // which family the words belong to is not known on this phone
  | 'pending-unreachable' // server not reachable now; retried on next launch
  | 'pending-refused'; // server refused (recovery key not registered yet); retried

// ─── Helpers ────────────────────────────────────────────────────────────────

function toBase64(bytes: Uint8Array): string {
  const sodium = require('react-native-libsodium');
  return sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL);
}

/**
 * The family recovery keypair, derived from the 32-byte master key. Same key
 * in → same keypair out, on every device holding the family key.
 */
export async function deriveRecoveryAuthKeypair(
  masterKey: Uint8Array,
): Promise<{ publicKey: Uint8Array; privateKey: Uint8Array }> {
  if (!(masterKey instanceof Uint8Array) || masterKey.length !== 32) {
    throw new Error('Recovery key derivation needs the 32-byte family key');
  }
  const { initCrypto } = await import('../crypto');
  await initCrypto();
  const sodium = require('react-native-libsodium');
  await sodium.ready;
  const seed: Uint8Array = sodium.crypto_kdf_derive_from_key(
    32,
    RECOVERY_AUTH_SUBKEY_ID,
    RECOVERY_AUTH_KDF_CONTEXT,
    masterKey,
  );
  const kp = sodium.crypto_sign_seed_keypair(seed);
  return { publicKey: kp.publicKey, privateKey: kp.privateKey };
}

/** A sync-server base URL we are willing to contact: plain http(s), no credentials. */
export function isValidServerUrl(s: unknown): s is string {
  if (typeof s !== 'string' || s.length === 0 || s.length > 512) return false;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  return !!url.hostname;
}

/**
 * Settings that point invites and sync at `server` (an http(s) base such as
 * 'https://relay.pantryrun.app:443' as stored by enroll.ts).
 */
export function relaySettingsForServer(server: string): { relayUrl: string; relayPort: number } {
  const url = new URL(server);
  const secure = url.protocol === 'https:';
  const relayPort = url.port ? parseInt(url.port, 10) : secure ? 443 : 8080;
  const path = url.pathname.replace(/\/+$/, '');
  const relayUrl = `${secure ? 'wss' : 'ws'}://${url.hostname}${path}`;
  return { relayUrl, relayPort };
}

async function applyRelaySettings(server: string): Promise<void> {
  try {
    const { updateSettings, HOSTED_RELAY_URL } = await import('../config/settings');
    const { relayUrl, relayPort } = relaySettingsForServer(server);
    await updateSettings({
      hostingTier: relayUrl === HOSTED_RELAY_URL ? 'managed' : 'self_hosted',
      relayUrl,
      relayPort,
    });
  } catch {
    // Best effort: sync itself uses the stored enrollment URL.
  }
}

// ─── Restored device: enroll with the recovery key ──────────────────────────

/**
 * Enroll THIS device in `familyId` on `server` with an invite signed by the
 * family recovery key. Never throws for network or server errors.
 */
export async function enrollRecoveredDevice(familyId: string, server: string): Promise<RejoinAttempt> {
  try {
    const { getMasterKey } = await import('../crypto');
    const masterKey = await getMasterKey();
    if (!masterKey) return 'refused';
    const recovery = await deriveRecoveryAuthKeypair(masterKey);

    const { createFamilyInviteSignedBy, createEnrollmentSigningProof } = await import('./family');
    const { getDeviceKeypair, getDeviceId } = await import('./device');
    const { enrollWithRelaySigned, RelayEnrollmentError, clearPendingRejoin, setRecoveryAuthRecord } =
      await import('./enroll');

    const invite: FamilyInviteToken = await createFamilyInviteSignedBy(
      recovery,
      familyId,
      Date.now() + REJOIN_INVITE_TTL_MS,
    );
    const deviceId = getDeviceId();
    // Register this device's own signing key, so it can invite others later.
    const signing = await createEnrollmentSigningProof(getDeviceKeypair(), invite, deviceId);

    try {
      await enrollWithRelaySigned(server, deviceId, JSON.stringify(invite), signing);
    } catch (err) {
      if (err instanceof RelayEnrollmentError && err.status !== null && err.status >= 400 && err.status < 500) {
        return 'refused';
      }
      return 'unreachable';
    }

    await clearPendingRejoin();
    // The relay accepted the recovery key, so it is registered for this family.
    await setRecoveryAuthRecord({
      familyId,
      server: server.replace(/\/+$/, ''),
      key: toBase64(recovery.publicKey),
    }).catch(() => {});
    await applyRelaySettings(server);
    return 'rejoined';
  } catch (err) {
    console.warn(`[familyRejoin] enroll failed (${err instanceof Error ? err.name : typeof err})`);
    return 'unreachable';
  }
}

/**
 * After a successful restore: rejoin the family the phrase belongs to.
 *
 * @param input.familyId - From the account backup; null when unknown.
 * @param input.server - The backup's sync-server address; null when the
 *   family never synced through one.
 */
export async function rejoinRecoveredFamily(input: {
  phrase: string;
  familyId: string | null;
  server: string | null;
}): Promise<RejoinOutcome> {
  const { clearRelayCredentials, getSyncToken, setPendingRejoin } = await import('./enroll');
  // Already enrolled (e.g. typed words right after joining by invite): the
  // device is in the family it chose; adopting another would undo that.
  if (await getSyncToken()) return 'already-connected';
  if (!input.familyId) return 'family-unknown';

  const { getFamilyId } = await import('./family');
  const previousFamilyId = await getFamilyId();
  const { adoptRecoveredFamily } = await import('./recovery');
  if (!(await adoptRecoveredFamily(input.phrase, input.familyId))) return 'family-unknown';
  // A sign-in for prices belongs to the family this phone had until now.
  if (previousFamilyId !== input.familyId) await clearRelayCredentials();

  if (!input.server || !isValidServerUrl(input.server)) return 'not-synced';

  const attempt = await enrollRecoveredDevice(input.familyId, input.server);
  if (attempt === 'rejoined') return 'rejoined';
  try {
    await setPendingRejoin({ familyId: input.familyId, server: input.server });
  } catch {
    // Without the flag the next launch cannot retry; the copy still says to
    // ask a family member for an invite.
  }
  return attempt === 'refused' ? 'pending-refused' : 'pending-unreachable';
}

// ─── Next launch: retry a pending rejoin ────────────────────────────────────

let retriedThisProcess = false;
let registrationTriedThisProcess = false;

/** Test hook. */
export function __resetFamilyRejoinForTests(): void {
  retriedThisProcess = false;
  registrationTriedThisProcess = false;
}

/**
 * Retry a rejoin that could not finish at restore time. At most once per app
 * run. @returns true when this device is now enrolled. Never throws.
 */
export async function retryPendingRejoin(): Promise<boolean> {
  if (retriedThisProcess) return false;
  retriedThisProcess = true;
  try {
    const { getPendingRejoin, clearPendingRejoin, getSyncToken } = await import('./enroll');
    const pending = await getPendingRejoin();
    if (!pending) return false;
    const { getFamilyId } = await import('./family');
    if (
      (await getSyncToken()) ||
      pending.familyId !== (await getFamilyId()) ||
      !isValidServerUrl(pending.server)
    ) {
      // Enrolled another way, or the family changed since: nothing to retry.
      await clearPendingRejoin();
      return false;
    }
    return (await enrollRecoveredDevice(pending.familyId, pending.server)) === 'rejoined';
  } catch {
    return false;
  }
}

// ─── Member devices: register the recovery key ──────────────────────────────

/**
 * Register this family's recovery public key with the server this device
 * syncs through, so a phone restored from the family key can rejoin. Once per
 * family/server/key; failures retried at most daily. Never touches this
 * device's own stored enrollment. Never throws.
 */
export async function ensureRecoveryAuthRegistered(): Promise<'registered' | 'already' | 'skipped' | 'failed'> {
  if (registrationTriedThisProcess) return 'skipped';
  registrationTriedThisProcess = true;
  try {
    const {
      getSyncToken,
      getRelayUrl,
      getRecoveryAuthRecord,
      setRecoveryAuthRecord,
      enrollWithRelaySigned,
    } = await import('./enroll');
    const { getFamilyId, createFamilyInvite, enrollmentProofMessage } = await import('./family');
    const { getMasterKey } = await import('../crypto');
    const { getDeviceKeypair, getDeviceId } = await import('./device');

    const [token, storedUrl, familyId, masterKey] = await Promise.all([
      getSyncToken(),
      getRelayUrl(),
      getFamilyId(),
      getMasterKey(),
    ]);
    if (!token || !storedUrl || !familyId || !masterKey || !isValidServerUrl(storedUrl)) return 'skipped';
    const server = storedUrl.replace(/\/+$/, '');

    const recovery = await deriveRecoveryAuthKeypair(masterKey);
    const key = toBase64(recovery.publicKey);
    const record = await getRecoveryAuthRecord();
    const sameTarget = !!record && record.familyId === familyId && record.server === server && record.key === key;
    if (sameTarget && record!.lastFailedAt === undefined) return 'already';
    if (sameTarget && Date.now() - record!.lastFailedAt! < REGISTRATION_RETRY_MS) return 'skipped';

    const sodium = require('react-native-libsodium');
    await sodium.ready;
    const deviceId = getDeviceId();
    // Signed by this device's own key, which the relay registered when it enrolled.
    const invite = await createFamilyInvite(getDeviceKeypair(), Date.now() + REJOIN_INVITE_TTL_MS, familyId);
    const proof: Uint8Array = sodium.crypto_sign_detached(
      new TextEncoder().encode(enrollmentProofMessage(familyId, invite.nonce as string, deviceId)),
      recovery.privateKey,
    );
    try {
      await enrollWithRelaySigned(
        server,
        deviceId,
        JSON.stringify(invite),
        { signingKey: key, signingProof: toBase64(proof) },
        // The extra enrollment's token is discarded (it expires on the relay);
        // this device's working token and URL are never touched.
        { persist: false },
      );
    } catch {
      await setRecoveryAuthRecord({ familyId, server, key, lastFailedAt: Date.now() }).catch(() => {});
      return 'failed';
    }
    await setRecoveryAuthRecord({ familyId, server, key }).catch(() => {});
    return 'registered';
  } catch (err) {
    console.warn(`[familyRejoin] registration skipped (${err instanceof Error ? err.name : typeof err})`);
    return 'failed';
  }
}
