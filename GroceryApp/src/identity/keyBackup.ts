/**
 * Automatic family-key backup to the phone's own account.
 *
 *   iOS      → iCloud Keychain (a synchronizable keychain item)
 *   Android  → Google Block Store (end-to-end encrypted cloud backup when the
 *              phone has a screen lock; otherwise a local-only copy)
 *
 * Native side: modules/key-backup (Expo local module "KeyBackup").
 *
 * WHAT IS STORED: the 12-word recovery phrase (a rendering of the 16-byte
 * recovery seed) plus the familyId it belongs to. The phrase is the only thing
 * that can rederive the master key (crypto_generichash(32, seed)); it is
 * exactly what the user would otherwise write on paper. The derived master
 * key, device private keys, relay tokens and settings are NEVER stored here.
 * When the family syncs through a server, that server's address is stored
 * too (not secret), so a restored phone knows where to rejoin its family and
 * download its lists (identity/familyRejoin.ts).
 *
 * WHO CAN READ IT: anyone signed in to the same Apple / Google account on a
 * phone that passes that account's own protections. PantryRun's servers never
 * see it — nothing in this file talks to the network.
 *
 * FAILURE POLICY: nothing here throws to its caller except
 * clearFamilyKeyBackup (delete paths must be able to report a failure).
 * Failures are logged by error code/name only — never the payload, the
 * phrase, or a native message that might echo it — and retried on the next
 * launch by reconcileFamilyKeyBackup.
 *
 * OTA SAFETY: the native module is looked up lazily with
 * requireOptionalNativeModule, so a JS update landing on an older binary that
 * has no KeyBackup module simply reports the feature as unavailable.
 */

import { verifyRecoveryPhrase } from './recovery';
import { isValidServerUrl } from './familyRejoin';

// ─── Types ───────────────────────────────────────────────────────────────────

export type KeyBackupProvider = 'apple' | 'google';

/** What is written to the account backup. Version 1. */
export interface FamilyKeyBackupPayload {
  v: 1;
  /** The family's 12-word recovery phrase (encodes the 16-byte seed). */
  phrase: string;
  /** The familyId the phrase belonged to when saved (informational). */
  familyId: string;
  /** Epoch ms of the write. */
  savedAt: number;
  /**
   * The sync server's http(s) base URL this family syncs through. Absent when
   * the family never synced through a server (its lists were only local).
   */
  server?: string;
}

export interface KeyBackupStatus {
  /** The binary has the module AND the platform service is usable. */
  available: boolean;
  /** The user setting (unset counts as on). */
  enabled: boolean;
  provider: KeyBackupProvider | null;
  /** settings.familyKeyBackupSavedAt, or null when not confirmed backed up. */
  savedAt: number | null;
}

export type BackupOutcome =
  | 'saved' // stored and set to leave the device (iCloud Keychain / Block Store E2EE)
  | 'saved-local-only' // Android without screen lock / E2EE: stays on this phone only
  | 'disabled'
  | 'unavailable'
  | 'no-phrase'
  | 'foreign' // a different family's copy is there; launch reconcile leaves it alone
  | 'unchanged'
  | 'failed';

/** Shape of the native module (mirrors modules/key-backup/src/KeyBackup.types.ts). */
interface KeyBackupNative {
  readonly provider?: string;
  isAvailable(): Promise<boolean>;
  save(value: string): Promise<boolean>;
  load(): Promise<string | null>;
  clear(): Promise<void>;
  isCloudBacked(): Promise<boolean>;
}

// ─── Native module (lazy, optional) ─────────────────────────────────────────

let nativeResolved = false;
let nativeModule: KeyBackupNative | null = null;

function getNative(): KeyBackupNative | null {
  if (!nativeResolved) {
    nativeResolved = true;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const core = require('expo-modules-core') as {
        requireOptionalNativeModule?: <T>(name: string) => T | null;
      };
      nativeModule = core.requireOptionalNativeModule?.<KeyBackupNative>('KeyBackup') ?? null;
    } catch {
      nativeModule = null;
    }
  }
  return nativeModule;
}

/** Test hook: forget the cached native lookup. */
export function __resetKeyBackupForTests(): void {
  nativeResolved = false;
  nativeModule = null;
  queue = Promise.resolve();
  listeners.clear();
}

// ─── Serialisation ──────────────────────────────────────────────────────────
//
// Launch reconcile, an explicit save after recovery, and "turn off" can all be
// in flight at once. Run them one at a time, each re-reading the setting when
// it actually starts, so a save queued before "turn off" cannot land after the
// delete and resurrect the copy.

let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(op: () => Promise<T>): Promise<T> {
  const run = queue.then(op, op);
  queue = run.catch(() => undefined);
  return run;
}

// ─── Status listeners (Home banner / Family card refresh) ───────────────────

const listeners = new Set<() => void>();

/** Subscribe to "backup status may have changed". Returns an unsubscribe. */
export function onKeyBackupStatusChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function notify(): void {
  for (const cb of Array.from(listeners)) {
    try {
      cb();
    } catch {
      // A listener's failure is its own.
    }
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Log without leaking: error code / name only. */
function logFailure(op: string, err: unknown): void {
  const code =
    (err && typeof err === 'object' && 'code' in err && typeof (err as any).code === 'string'
      ? (err as any).code
      : null) ?? (err instanceof Error ? err.name : typeof err);
  console.warn(`[keyBackup] ${op} failed (${code}); will retry next launch`);
}

async function loadSettingsModule() {
  return import('../config/settings');
}

async function isEnabledNow(): Promise<boolean> {
  try {
    const { getSettings, isFamilyKeyBackupEnabled } = await loadSettingsModule();
    return isFamilyKeyBackupEnabled(getSettings());
  } catch {
    // Settings not initialised: do nothing rather than guess.
    return false;
  }
}

async function setSavedAt(savedAt: number | undefined): Promise<void> {
  try {
    const { getSettings, updateSettings } = await loadSettingsModule();
    if (getSettings().familyKeyBackupSavedAt === savedAt) return;
    await updateSettings({ familyKeyBackupSavedAt: savedAt });
  } catch {
    // Best effort; recomputed next launch.
  }
}

/**
 * The server this family syncs through: the enrollment URL when enrolled, else
 * a pending rejoin's server for this family (so a restore that has not
 * reached the server yet does not drop the address from the backup).
 */
async function currentFamilyServer(familyId: string): Promise<string | undefined> {
  try {
    const { getRelayToken, getRelayUrl, getPendingRejoin } = await import('./enroll');
    if (await getRelayToken()) {
      const url = await getRelayUrl();
      return isValidServerUrl(url) ? url : undefined;
    }
    const pending = await getPendingRejoin();
    if (pending && pending.familyId === familyId && isValidServerUrl(pending.server)) return pending.server;
  } catch {
    // fall through
  }
  return undefined;
}

/** The current family's phrase and id, or null when there is no seed. */
async function currentFamilyPhrase(): Promise<{ phrase: string; familyId: string; server?: string } | null> {
  try {
    const [{ getStoredRecoveryPhrase }, { getFamilyId }] = await Promise.all([
      import('./recovery'),
      import('./family'),
    ]);
    const familyId = await getFamilyId();
    if (!familyId) return null;
    const phrase = await getStoredRecoveryPhrase();
    if (!phrase) return null;
    const server = await currentFamilyServer(familyId);
    return server ? { phrase, familyId, server } : { phrase, familyId };
  } catch {
    return null;
  }
}

const MAX_FAMILY_ID_LENGTH = 200;

/**
 * Strictly parse a stored payload. Anything malformed — wrong version, extra
 * nesting, an invalid phrase — is treated as "nothing stored": it is never
 * handed to recoverFromPhrase.
 */
export function parseFamilyKeyBackupPayload(raw: unknown): FamilyKeyBackupPayload | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  if (o.v !== 1) return null;
  if (typeof o.phrase !== 'string') return null;
  const phrase = o.phrase.trim().toLowerCase().split(/\s+/).join(' ');
  if (!verifyRecoveryPhrase(phrase)) return null;
  if (
    typeof o.familyId !== 'string' ||
    o.familyId.length === 0 ||
    o.familyId.length > MAX_FAMILY_ID_LENGTH ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/.test(o.familyId)
  ) {
    return null;
  }
  if (typeof o.savedAt !== 'number' || !Number.isFinite(o.savedAt)) return null;
  // savedAt is informational only: a bad one (negative, fractional) is
  // normalised rather than allowed to block restoring the key.
  const savedAt = Number.isSafeInteger(o.savedAt) && o.savedAt >= 0 ? o.savedAt : 0;
  const payload: FamilyKeyBackupPayload = { v: 1, phrase, familyId: o.familyId, savedAt };
  // An unusable server address is dropped, never allowed to block the key.
  if (isValidServerUrl(o.server)) payload.server = o.server;
  return payload;
}

/** Build the exact JSON written to the account backup. */
export function buildFamilyKeyBackupPayload(
  phrase: string,
  familyId: string,
  now: number,
  server?: string,
): string {
  const payload: FamilyKeyBackupPayload = { v: 1, phrase, familyId, savedAt: now };
  if (server) payload.server = server;
  return JSON.stringify(payload);
}

/**
 * Welcome's "Welcome back" offer: a valid backup exists, it is not this
 * device's own (freshly provisioned) family, and the device has no lists.
 */
export function shouldOfferRestore(input: {
  payload: FamilyKeyBackupPayload | null;
  localPhrase: string | null;
  listCount: number;
}): boolean {
  if (!input.payload) return false;
  if (input.listCount > 0) return false;
  return input.payload.phrase !== input.localPhrase;
}

/** "Apple account" / "Google account" for UI copy. */
export function providerAccountName(provider: KeyBackupProvider | null): string {
  if (provider === 'apple') return 'Apple account';
  if (provider === 'google') return 'Google account';
  return 'phone account';
}

// ─── Public API ─────────────────────────────────────────────────────────────

/** Which account the backup goes to on this phone, or null without the module. */
export function getKeyBackupProvider(): KeyBackupProvider | null {
  const p = getNative()?.provider;
  return p === 'apple' || p === 'google' ? p : null;
}

/** True when the module exists and the platform service is usable. Never throws. */
export async function isKeyBackupAvailable(): Promise<boolean> {
  const native = getNative();
  if (!native) return false;
  try {
    return (await native.isAvailable()) === true;
  } catch {
    return false;
  }
}

/**
 * The account backup, only if it holds exactly this phrase (so typed words
 * can learn their familyId and server). Null otherwise. Never throws.
 */
export async function findBackupForPhrase(phrase: string): Promise<FamilyKeyBackupPayload | null> {
  if (typeof phrase !== 'string') return null;
  const normalized = phrase.trim().toLowerCase().split(/\s+/).join(' ');
  const payload = await readBackedUpFamilyKey();
  return payload && payload.phrase === normalized ? payload : null;
}

/** Read and validate the account backup. Null when absent, invalid or unavailable. */
export async function readBackedUpFamilyKey(): Promise<FamilyKeyBackupPayload | null> {
  return serialize(readUnqueued);
}

async function readUnqueued(): Promise<FamilyKeyBackupPayload | null> {
  const native = getNative();
  if (!native) return null;
  try {
    if (!(await native.isAvailable())) return null;
    return parseFamilyKeyBackupPayload(await native.load());
  } catch (err) {
    logFailure('read', err);
    return null;
  }
}

async function writeUnqueued(): Promise<BackupOutcome> {
  if (!(await isEnabledNow())) return 'disabled';
  const native = getNative();
  if (!native) return 'unavailable';
  try {
    if (!(await native.isAvailable())) {
      await setSavedAt(undefined);
      return 'unavailable';
    }
    const current = await currentFamilyPhrase();
    if (!current) return 'no-phrase';
    const cloud = await native.save(
      buildFamilyKeyBackupPayload(current.phrase, current.familyId, Date.now(), current.server),
    );
    // Only a copy that can leave the phone protects against losing it. A
    // local-only copy keeps the recovery-words prompts exactly as before.
    await setSavedAt(cloud === true ? Date.now() : undefined);
    return cloud === true ? 'saved' : 'saved-local-only';
  } catch (err) {
    logFailure('save', err);
    await setSavedAt(undefined);
    return 'failed';
  }
}

/**
 * Save the CURRENT family's phrase, replacing whatever is in the account
 * backup. For explicit user actions only: a successful recovery, "Start a
 * family list" after declining a restore, turning the setting back on.
 * Respects the setting. Never throws.
 */
export async function backUpFamilyKey(): Promise<BackupOutcome> {
  const outcome = await serialize(writeUnqueued);
  notify();
  return outcome;
}

/**
 * App-start reconcile. Never blocks or throws; call fire-and-forget.
 *
 *  - Enabled, nothing stored          → save (covers first run and existing
 *                                        users on their first launch of this build).
 *  - Enabled, our phrase stored       → refresh only if the familyId changed or
 *                                        the copy was not yet confirmed off-device.
 *  - Enabled, a DIFFERENT phrase      → leave it. It may be the family this new
 *                                        phone is about to restore (Welcome offers
 *                                        that), or another device's family on the
 *                                        same account. Only explicit actions replace it.
 *  - Disabled, our phrase still there → delete it (a turn-off whose delete failed).
 */
export async function reconcileFamilyKeyBackup(): Promise<BackupOutcome> {
  const outcome = await serialize(async (): Promise<BackupOutcome> => {
    const native = getNative();
    if (!native) return 'unavailable';
    const enabled = await isEnabledNow();
    const current = await currentFamilyPhrase();

    let available = false;
    try {
      available = (await native.isAvailable()) === true;
    } catch {
      available = false;
    }
    if (!available) {
      if (enabled) await setSavedAt(undefined);
      return 'unavailable';
    }

    const stored = await readUnqueued();

    if (!enabled) {
      if (stored && current && stored.phrase === current.phrase) {
        try {
          await native.clear();
        } catch (err) {
          logFailure('clear', err);
          return 'failed';
        }
      }
      await setSavedAt(undefined);
      return 'disabled';
    }

    if (!current) return 'no-phrase';
    if (!stored) return writeUnqueued();
    if (stored.phrase !== current.phrase) {
      await setSavedAt(undefined);
      return 'foreign';
    }

    let savedAt: number | undefined;
    try {
      const { getSettings } = await loadSettingsModule();
      savedAt = getSettings().familyKeyBackupSavedAt;
    } catch {
      savedAt = undefined;
    }
    if (
      stored.familyId !== current.familyId ||
      stored.server !== current.server ||
      typeof savedAt !== 'number'
    ) {
      return writeUnqueued();
    }
    // Still confirm the copy can leave the phone (Android: screen lock removed).
    let cloud = false;
    try {
      cloud = (await native.isCloudBacked()) === true;
    } catch {
      cloud = false;
    }
    if (!cloud) await setSavedAt(undefined);
    return 'unchanged';
  });
  notify();
  return outcome;
}

/**
 * Delete the account backup, whichever family it holds, and forget the saved
 * timestamp. Used by "turn off", Leave Family and Delete All Data. Any other
 * device still in a family on the same account re-saves its own copy at its
 * next launch, so deleting unconditionally cannot strand anyone, while a
 * deleted family can no longer be restored onto a new phone.
 *
 * Resolves when nothing is stored (also when the module or service is
 * unavailable — nothing can have been stored through it). Throws when the
 * platform refused the delete, so callers can tell the user.
 */
export async function clearFamilyKeyBackup(): Promise<void> {
  try {
    await serialize(async () => {
      const native = getNative();
      if (native) {
        let available = false;
        try {
          available = (await native.isAvailable()) === true;
        } catch {
          available = false;
        }
        if (available) {
          try {
            await native.clear();
          } catch (err) {
            logFailure('clear', err);
            throw new Error('Could not delete the backup copy from your phone account.');
          }
        }
      }
      await setSavedAt(undefined);
    });
  } finally {
    notify();
  }
}

/** Snapshot for Settings / Family / Home. Never throws. */
export async function getKeyBackupStatus(): Promise<KeyBackupStatus> {
  const available = await isKeyBackupAvailable();
  let enabled = true;
  let savedAt: number | null = null;
  try {
    const { getSettings, isFamilyKeyBackupEnabled } = await loadSettingsModule();
    const s = getSettings();
    enabled = isFamilyKeyBackupEnabled(s);
    savedAt = typeof s.familyKeyBackupSavedAt === 'number' ? s.familyKeyBackupSavedAt : null;
  } catch {
    // keep defaults
  }
  return { available, enabled, provider: getKeyBackupProvider(), savedAt };
}
