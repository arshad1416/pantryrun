/**
 * Automatic family-key backup (iCloud Keychain / Google Block Store).
 *
 * The native module (modules/key-backup) is replaced by the in-memory mock in
 * __mocks__/expo-modules-core.ts; everything above it — payload format, when
 * to save, when NOT to overwrite, clearing, restore — runs for real against
 * the real recovery/crypto code and the in-memory secure store.
 *
 * Run: npx jest __tests__/key-backup.test.ts
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import * as SecureStore from 'expo-secure-store';
import { keyBackupMock } from '../__mocks__/expo-modules-core';
import { initCrypto, getMasterKey, setMasterKeyType } from '../src/crypto';
import { initDeviceIdentity, getDeviceKeypair } from '../src/identity/device';
import { ensureFamilyMembership, clearFamilyMembership, getFamilyId } from '../src/identity/family';
import {
  generateRecoveryPhrase,
  recoverFromPhrase,
  getStoredRecoveryPhrase,
  RecoveryOverwriteError,
} from '../src/identity/recovery';
import {
  initSettings,
  getSettings,
  updateSettings,
  isFamilyKeyBackupEnabled,
} from '../src/config/settings';
import {
  __resetKeyBackupForTests,
  backUpFamilyKey,
  buildFamilyKeyBackupPayload,
  clearFamilyKeyBackup,
  getKeyBackupProvider,
  getKeyBackupStatus,
  isKeyBackupAvailable,
  parseFamilyKeyBackupPayload,
  providerAccountName,
  readBackedUpFamilyKey,
  reconcileFamilyKeyBackup,
  shouldOfferRestore,
} from '../src/identity/keyBackup';
import { isFamilyKeyBackedUp, shouldShowRecoveryBanner } from '../src/navigation/shouldShowWelcome';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

const VALID_PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

/** A fresh install: new device, new family of one, first-run key + phrase. */
async function freshInstall(): Promise<{ phrase: string; familyId: string }> {
  (SecureStore as any)._clearStore();
  await initCrypto();
  await clearFamilyMembership();
  await initDeviceIdentity();
  await ensureFamilyMembership(getDeviceKeypair());
  await initSettings();
  const phrase = await generateRecoveryPhrase();
  await setMasterKeyType('device');
  return { phrase, familyId: (await getFamilyId())! };
}

function storedPayload(): Record<string, unknown> {
  expect(keyBackupMock.value).not.toBeNull();
  return JSON.parse(keyBackupMock.value!);
}

beforeEach(() => {
  keyBackupMock.reset();
  __resetKeyBackupForTests();
});

// ─── Pure helpers ───────────────────────────────────────────────────────────

describe('pure helpers', () => {
  it('shouldShowRecoveryBanner: backed up → never; otherwise the old rules', () => {
    const base = { backupEnabled: true, savedAt: undefined, acknowledged: false, deferred: false, hasPhrase: true };
    expect(shouldShowRecoveryBanner(base)).toBe(true);
    expect(shouldShowRecoveryBanner({ ...base, savedAt: 1700000000000 })).toBe(false);
    // Saved earlier but the user turned it off → banner is back.
    expect(shouldShowRecoveryBanner({ ...base, backupEnabled: false, savedAt: 1700000000000 })).toBe(true);
    expect(shouldShowRecoveryBanner({ ...base, acknowledged: true })).toBe(false);
    expect(shouldShowRecoveryBanner({ ...base, deferred: true })).toBe(false);
    expect(shouldShowRecoveryBanner({ ...base, hasPhrase: false })).toBe(false);
    expect(shouldShowRecoveryBanner({ ...base, savedAt: null })).toBe(true);
  });

  it('isFamilyKeyBackedUp needs the setting on AND a saved timestamp', () => {
    expect(isFamilyKeyBackedUp({ backupEnabled: true, savedAt: 5 })).toBe(true);
    expect(isFamilyKeyBackedUp({ backupEnabled: false, savedAt: 5 })).toBe(false);
    expect(isFamilyKeyBackedUp({ backupEnabled: true, savedAt: undefined })).toBe(false);
    expect(isFamilyKeyBackedUp({ backupEnabled: true, savedAt: NaN })).toBe(false);
  });

  it('isFamilyKeyBackupEnabled: unset means on, only false turns it off', () => {
    expect(isFamilyKeyBackupEnabled({})).toBe(true);
    expect(isFamilyKeyBackupEnabled({ familyKeyBackupEnabled: true })).toBe(true);
    expect(isFamilyKeyBackupEnabled({ familyKeyBackupEnabled: false })).toBe(false);
  });

  it('payload round-trips and rejects anything malformed', () => {
    const raw = buildFamilyKeyBackupPayload(VALID_PHRASE, 'fam-1', 123);
    expect(JSON.parse(raw)).toEqual({ v: 1, phrase: VALID_PHRASE, familyId: 'fam-1', savedAt: 123 });
    expect(parseFamilyKeyBackupPayload(raw)).toEqual({ v: 1, phrase: VALID_PHRASE, familyId: 'fam-1', savedAt: 123 });

    const bad = (o: unknown) => parseFamilyKeyBackupPayload(JSON.stringify(o));
    expect(bad({ v: 2, phrase: VALID_PHRASE, familyId: 'f', savedAt: 1 })).toBeNull();
    expect(bad({ v: 1, phrase: 'not a phrase', familyId: 'f', savedAt: 1 })).toBeNull();
    // Valid words, bad checksum.
    expect(bad({ v: 1, phrase: VALID_PHRASE.replace(/about$/, 'abandon'), familyId: 'f', savedAt: 1 })).toBeNull();
    expect(bad({ v: 1, phrase: VALID_PHRASE, familyId: '', savedAt: 1 })).toBeNull();
    expect(bad({ v: 1, phrase: VALID_PHRASE, familyId: 'f' })).toBeNull();
    expect(bad([1, 2])).toBeNull();
    expect(parseFamilyKeyBackupPayload('{not json')).toBeNull();
    expect(parseFamilyKeyBackupPayload(null)).toBeNull();
    expect(parseFamilyKeyBackupPayload('')).toBeNull();
  });

  it('rejects control characters in the family id and normalises a bad savedAt', () => {
    const parse = (o: unknown) => parseFamilyKeyBackupPayload(JSON.stringify(o));
    expect(parse({ v: 1, phrase: VALID_PHRASE, familyId: 'a\u0000b', savedAt: 1 })).toBeNull();
    expect(parse({ v: 1, phrase: VALID_PHRASE, familyId: 'fam\u001b[31m', savedAt: 1 })).toBeNull();
    expect(parse({ v: 1, phrase: VALID_PHRASE, familyId: 'fam\u007f', savedAt: 1 })).toBeNull();
    // A bad timestamp never blocks restoring the key.
    expect(parse({ v: 1, phrase: VALID_PHRASE, familyId: 'f', savedAt: -1 })?.savedAt).toBe(0);
    expect(parse({ v: 1, phrase: VALID_PHRASE, familyId: 'f', savedAt: 1.5 })?.savedAt).toBe(0);
    expect(parse({ v: 1, phrase: VALID_PHRASE, familyId: 'f', savedAt: 1e300 })?.savedAt).toBe(0);
    expect(parse({ v: 1, phrase: VALID_PHRASE, familyId: 'f', savedAt: 1765000000000 })?.savedAt).toBe(1765000000000);
  });

  it('shouldOfferRestore: only a different family, only with no lists', () => {
    const payload = parseFamilyKeyBackupPayload(buildFamilyKeyBackupPayload(VALID_PHRASE, 'f', 1));
    expect(shouldOfferRestore({ payload, localPhrase: 'something else', listCount: 0 })).toBe(true);
    expect(shouldOfferRestore({ payload, localPhrase: null, listCount: 0 })).toBe(true);
    expect(shouldOfferRestore({ payload, localPhrase: VALID_PHRASE, listCount: 0 })).toBe(false);
    expect(shouldOfferRestore({ payload, localPhrase: 'x', listCount: 1 })).toBe(false);
    expect(shouldOfferRestore({ payload: null, localPhrase: 'x', listCount: 0 })).toBe(false);
  });

  it('names the account per platform', () => {
    expect(providerAccountName('apple')).toBe('Apple account');
    expect(providerAccountName('google')).toBe('Google account');
  });
});

// ─── Saving ─────────────────────────────────────────────────────────────────

describe('saving the family key', () => {
  it('is on by default for new installs', async () => {
    await freshInstall();
    expect(getSettings().familyKeyBackupEnabled).toBe(true);
  });

  it('launch reconcile saves when enabled and nothing is stored', async () => {
    const { phrase, familyId } = await freshInstall();
    expect(await reconcileFamilyKeyBackup()).toBe('saved');
    expect(keyBackupMock.saves).toHaveLength(1);
    const payload = storedPayload();
    expect(payload.phrase).toBe(phrase);
    expect(payload.familyId).toBe(familyId);
    expect(typeof getSettings().familyKeyBackupSavedAt).toBe('number');
  });

  it('the payload holds the phrase and familyId and NOT the master key', async () => {
    await freshInstall();
    await backUpFamilyKey();
    const raw = keyBackupMock.value!;
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['familyId', 'phrase', 'savedAt', 'v']);
    const key = (await getMasterKey())!;
    const forms = [
      Buffer.from(key).toString('hex'),
      Buffer.from(key).toString('base64'),
      Array.from(key).join(','),
    ];
    for (const f of forms) expect(raw).not.toContain(f);
    expect(raw).not.toMatch(/masterKey|secret_key|privateKey/i);
  });

  it('does not save when the setting is off', async () => {
    await freshInstall();
    await updateSettings({ familyKeyBackupEnabled: false });
    expect(await reconcileFamilyKeyBackup()).toBe('disabled');
    expect(await backUpFamilyKey()).toBe('disabled');
    expect(keyBackupMock.saves).toHaveLength(0);
  });

  it('a local-only copy (Android without E2EE) does not count as backed up', async () => {
    await freshInstall();
    keyBackupMock.provider = 'google';
    keyBackupMock.cloudBacked = false;
    expect(await backUpFamilyKey()).toBe('saved-local-only');
    expect(getSettings().familyKeyBackupSavedAt).toBeUndefined();
  });

  it('is idempotent at launch once confirmed, and refreshes an unconfirmed copy', async () => {
    await freshInstall();
    await reconcileFamilyKeyBackup();
    expect(await reconcileFamilyKeyBackup()).toBe('unchanged');
    expect(keyBackupMock.saves).toHaveLength(1);
    await updateSettings({ familyKeyBackupSavedAt: undefined });
    expect(await reconcileFamilyKeyBackup()).toBe('saved');
    expect(keyBackupMock.saves).toHaveLength(2);
  });

  it('launch reconcile NEVER overwrites a different family\'s copy; explicit backup does', async () => {
    const { phrase } = await freshInstall();
    const foreign = buildFamilyKeyBackupPayload(VALID_PHRASE, 'other-family', 1);
    keyBackupMock.value = foreign;
    await updateSettings({ familyKeyBackupSavedAt: 99 });

    expect(await reconcileFamilyKeyBackup()).toBe('foreign');
    expect(keyBackupMock.value).toBe(foreign);
    expect(getSettings().familyKeyBackupSavedAt).toBeUndefined();

    // "Start fresh instead" → "Start a family list", or a successful recovery.
    expect(await backUpFamilyKey()).toBe('saved');
    expect(storedPayload().phrase).toBe(phrase);
  });

  it('failures are swallowed, logged without the secret, and leave it unconfirmed', async () => {
    const { phrase } = await freshInstall();
    keyBackupMock.failSave = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await reconcileFamilyKeyBackup()).toBe('failed');
      const logged = warn.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
      expect(logged).toContain('ERR_KEY_BACKUP_STORE');
      expect(logged).not.toContain(phrase);
      // The fixed message holds English words ("save", "will", "retry"...)
      // that are also recovery words, so a random phrase can share one.
      // Check what is left once the known message is removed.
      const rest = logged.replace(/\[keyBackup\] save failed \([A-Z_]+\); will retry next launch/g, '');
      for (const word of phrase.split(' ')) expect(rest).not.toMatch(new RegExp(`\\b${word}\\b`));
    } finally {
      warn.mockRestore();
    }
    expect(getSettings().familyKeyBackupSavedAt).toBeUndefined();
    // Retried next launch.
    keyBackupMock.failSave = false;
    expect(await reconcileFamilyKeyBackup()).toBe('saved');
  });

  it('nothing to save without a phrase (e.g. no family)', async () => {
    await freshInstall();
    await clearFamilyMembership();
    expect(await reconcileFamilyKeyBackup()).toBe('no-phrase');
    expect(keyBackupMock.saves).toHaveLength(0);
  });

  it('a save queued before "turn off" cannot land after the delete', async () => {
    await freshInstall();
    const pending = backUpFamilyKey();
    await updateSettings({ familyKeyBackupEnabled: false });
    await clearFamilyKeyBackup();
    await pending;
    expect(keyBackupMock.value).toBeNull();
  });
});

// ─── Clearing ───────────────────────────────────────────────────────────────

describe('clearing the backup', () => {
  it('clearFamilyKeyBackup deletes the copy and forgets savedAt', async () => {
    await freshInstall();
    await backUpFamilyKey();
    await clearFamilyKeyBackup();
    expect(keyBackupMock.value).toBeNull();
    expect(getSettings().familyKeyBackupSavedAt).toBeUndefined();
  });

  it('throws when the platform refuses, so delete paths can report it', async () => {
    await freshInstall();
    await backUpFamilyKey();
    keyBackupMock.failClear = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(clearFamilyKeyBackup()).rejects.toThrow();
    } finally {
      warn.mockRestore();
    }
  });

  it('a turn-off whose delete failed is retried at launch', async () => {
    await freshInstall();
    await backUpFamilyKey();
    await updateSettings({ familyKeyBackupEnabled: false });
    expect(keyBackupMock.value).not.toBeNull();
    expect(await reconcileFamilyKeyBackup()).toBe('disabled');
    expect(keyBackupMock.value).toBeNull();
  });

  it('when off, a different family\'s copy is left alone at launch', async () => {
    await freshInstall();
    const foreign = buildFamilyKeyBackupPayload(VALID_PHRASE, 'other', 1);
    keyBackupMock.value = foreign;
    await updateSettings({ familyKeyBackupEnabled: false });
    await reconcileFamilyKeyBackup();
    expect(keyBackupMock.value).toBe(foreign);
  });

  it('Delete All Data clears the account backup', async () => {
    await freshInstall();
    await backUpFamilyKey();
    const { deleteAllLocalData } = await import('../src/services/dataWipe');
    const result = await deleteAllLocalData();
    expect(result.completed).toContain('account-key-backup');
    expect(result.errors['account-key-backup']).toBeUndefined();
    expect(keyBackupMock.value).toBeNull();
  });

  it('Delete All Data reports a refused backup delete as a failed stage', async () => {
    await freshInstall();
    await backUpFamilyKey();
    keyBackupMock.failClear = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { deleteAllLocalData } = await import('../src/services/dataWipe');
      const result = await deleteAllLocalData();
      expect(result.errors['account-key-backup']).toBeDefined();
    } finally {
      warn.mockRestore();
    }
  });

  it('Leave Family and Turn Off call clearFamilyKeyBackup (source scan)', () => {
    const src = read('src/screens/SettingsScreen.tsx');
    const leaveStart = src.indexOf("const { leaveFamily } = await import('../identity/family')");
    const leaveEnd = src.indexOf("console.error('[SettingsScreen:LeaveFamily]'");
    expect(leaveStart).toBeGreaterThan(-1);
    expect(src.slice(leaveStart, leaveEnd)).toContain('await clearFamilyKeyBackup()');

    const offStart = src.indexOf("'Turn off automatic backup?'");
    const offEnd = src.indexOf("console.error('[SettingsScreen:KeyBackupOff]'");
    expect(offStart).toBeGreaterThan(-1);
    const off = src.slice(offStart, offEnd);
    expect(off).toContain('familyKeyBackupEnabled: false');
    expect(off).toContain('await clearFamilyKeyBackup()');
    // The setting is written before the delete, so nothing re-saves it.
    expect(off.indexOf('familyKeyBackupEnabled: false')).toBeLessThan(off.indexOf('await clearFamilyKeyBackup()'));
  });
});

// ─── Restore ────────────────────────────────────────────────────────────────

describe('restoring on a new phone', () => {
  it('the backed-up phrase rederives the original master key via recoverFromPhrase', async () => {
    // Old phone.
    const { phrase: oldPhrase } = await freshInstall();
    const oldKey = Array.from((await getMasterKey())!);
    await backUpFamilyKey();
    const accountCopy = keyBackupMock.value;

    // New phone, same Apple/Google account: fresh install provisions its own
    // family of one, but launch reconcile must not overwrite the old copy.
    const { phrase: newPhrase } = await freshInstall();
    expect(newPhrase).not.toBe(oldPhrase);
    keyBackupMock.value = accountCopy;
    expect(await reconcileFamilyKeyBackup()).toBe('foreign');
    expect(keyBackupMock.value).toBe(accountCopy);

    const payload = await readBackedUpFamilyKey();
    expect(payload?.phrase).toBe(oldPhrase);
    expect(
      shouldOfferRestore({ payload, localPhrase: await getStoredRecoveryPhrase(), listCount: 0 }),
    ).toBe(true);

    // The first-run key differs, so the guard fires…
    await expect(recoverFromPhrase(payload!.phrase)).rejects.toBeInstanceOf(RecoveryOverwriteError);
    // …and Welcome waives it only for an empty first-run device.
    const key = await recoverFromPhrase(payload!.phrase, { allowOverwrite: true });
    expect(Array.from(key)).toEqual(oldKey);
    expect(await getStoredRecoveryPhrase()).toBe(oldPhrase);

    // Post-recovery backup refresh writes the same family back.
    expect(await backUpFamilyKey()).toBe('saved');
    expect(storedPayload().phrase).toBe(oldPhrase);
  });

  it('Welcome restores with recoverFromPhrase(payload.phrase) and the shared post-recovery flow (source scan)', () => {
    const helper = read('src/screens/accountBackupRestore.ts');
    expect(helper).toContain('await recoverFromPhrase(phrase)');
    expect(helper).toContain('await recoverFromPhrase(phrase, { allowOverwrite: true })');
    expect(helper).toContain('afterFamilyKeyRecovered()');
    // The overwrite waiver is gated on an empty first-run device; otherwise
    // the same confirmation RecoveryScreen uses.
    expect(helper).toMatch(/keyType === 'device' && listRows === 0 && itemRows === 0/);
    expect(helper).toContain('confirmKeyReplacement(err.message)');

    const src = read('src/screens/WelcomeScreen.tsx');
    expect(src).toContain('restoreFromAccountBackup(restoreOffer.phrase)');
    // Copy.
    expect(src).toContain('Welcome back');
    expect(src).toContain('Restore my lists');
    expect(src).toContain('Start fresh instead');
    expect(src).toContain("once your new family's key is backed up");
    expect(src).toContain('Join a family');
    // RecoveryScreen shares the same post-recovery helper.
    expect(read('src/screens/RecoveryScreen.tsx')).toContain('afterFamilyKeyRecovered()');
  });
});

// ─── Module missing (OTA onto an older binary) ──────────────────────────────

describe('without the native module', () => {
  beforeEach(() => {
    keyBackupMock.installed = false;
    __resetKeyBackupForTests();
  });

  afterEach(() => {
    keyBackupMock.installed = true;
    __resetKeyBackupForTests();
  });

  it('everything degrades to "unavailable" without throwing', async () => {
    await freshInstall();
    expect(getKeyBackupProvider()).toBeNull();
    expect(await isKeyBackupAvailable()).toBe(false);
    expect(await readBackedUpFamilyKey()).toBeNull();
    expect(await reconcileFamilyKeyBackup()).toBe('unavailable');
    expect(await backUpFamilyKey()).toBe('unavailable');
    await expect(clearFamilyKeyBackup()).resolves.toBeUndefined();
    const status = await getKeyBackupStatus();
    expect(status.available).toBe(false);
    expect(status.savedAt).toBeNull();
  });

  it('a service that is present but unusable (no Play services) also degrades', async () => {
    keyBackupMock.installed = true;
    keyBackupMock.available = false;
    __resetKeyBackupForTests();
    await freshInstall();
    expect(await isKeyBackupAvailable()).toBe(false);
    expect(await readBackedUpFamilyKey()).toBeNull();
    expect(await reconcileFamilyKeyBackup()).toBe('unavailable');
  });
});

// ─── Native module shape (static) ───────────────────────────────────────────

describe('native module configuration', () => {
  it('iOS stores a synchronizable, AfterFirstUnlock (not ThisDeviceOnly) item', () => {
    const swift = read('modules/key-backup/ios/KeyBackupModule.swift');
    expect(swift).toContain('Name("KeyBackup")');
    expect(swift).toContain('"app.pantryrun.familykey-backup"');
    expect(swift).toContain('"v1"');
    expect(swift).toContain('kSecAttrAccessibleAfterFirstUnlock');
    expect(swift).not.toMatch(/kSecAttrAccessible\w*ThisDeviceOnly/);
    expect(swift).toContain('kSecAttrSynchronizableAny');
  });

  it('Android uses Block Store, cloud backup only with E2EE, dependency in the module', () => {
    const kt = read('modules/key-backup/android/src/main/java/expo/modules/keybackup/KeyBackupModule.kt');
    expect(kt).toContain('Name("KeyBackup")');
    expect(kt).toContain('"pantryrun.familykey.v1"');
    expect(kt).toContain('.setShouldBackupToCloud(e2ee)');
    expect(kt).toContain('isEndToEndEncryptionAvailable');
    expect(kt).toContain('RetrieveBytesRequest');
    expect(kt).toContain('DeleteBytesRequest');
    expect(read('modules/key-backup/android/build.gradle')).toContain(
      'com.google.android.gms:play-services-auth-blockstore:16.4.0',
    );
    expect(read('android/app/build.gradle')).not.toContain('play-services-auth-blockstore');
  });

  it('Android Auto Backup stays disabled', () => {
    const app = JSON.parse(read('app.json'));
    expect(app.expo.android.allowBackup).toBe(false);
  });
});
