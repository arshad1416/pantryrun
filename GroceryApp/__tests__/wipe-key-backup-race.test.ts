/**
 * Delete All Data must not leave the family's recovery words in the phone's
 * Apple / Google account, even when a backup save arrives mid-wipe.
 *
 * Backups are serialized. If the wipe cleared the account copy while the
 * recovery words were still on the phone, a save queued behind that clear
 * (from the Settings toggle, or the save that follows a restore) re-uploaded
 * the family that was being deleted.
 *
 * Run: npx jest __tests__/wipe-key-backup-race.test.ts
 */

import { describe, it, expect, beforeEach } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { keyBackupMock } from '../__mocks__/expo-modules-core';
import { initCrypto, setMasterKeyType } from '../src/crypto';
import { initDeviceIdentity, getDeviceKeypair } from '../src/identity/device';
import { ensureFamilyMembership, clearFamilyMembership } from '../src/identity/family';
import { generateRecoveryPhrase } from '../src/identity/recovery';
import { initSettings } from '../src/config/settings';
import { __resetKeyBackupForTests, backUpFamilyKey } from '../src/identity/keyBackup';
import { deleteAllLocalData } from '../src/services/dataWipe';

async function freshInstall(): Promise<void> {
  (SecureStore as any)._clearStore();
  await initCrypto();
  await clearFamilyMembership();
  await initDeviceIdentity();
  await ensureFamilyMembership(getDeviceKeypair());
  await initSettings();
  await generateRecoveryPhrase();
  await setMasterKeyType('device');
}

beforeEach(() => {
  keyBackupMock.reset();
  __resetKeyBackupForTests();
});

describe('Delete All Data vs. a queued backup', () => {
  it('a save that arrives while the account copy is being cleared does not re-upload the family', async () => {
    await freshInstall();
    expect(await backUpFamilyKey()).toMatch(/saved/);
    expect(keyBackupMock.value).not.toBeNull();

    // At the moment the wipe deletes the account copy, another save is queued.
    // On a real phone the native calls are slow enough for that save to run
    // before the wipe reaches the recovery words; force that ordering here by
    // letting any pending save finish before a recovery-word key is deleted.
    const native = requireOptionalNativeModule<any>('KeyBackup');
    const realClear = native.clear;
    const store = SecureStore as any;
    const realDelete = store.deleteItemAsync;
    let lateSave: Promise<unknown> | undefined;
    native.clear = async () => {
      lateSave = backUpFamilyKey();
      return realClear.call(native);
    };
    store.deleteItemAsync = async (key: string, ...rest: unknown[]) => {
      if (key.startsWith('groceryapp.recovery.') && lateSave) await lateSave;
      return realDelete.call(store, key, ...rest);
    };
    try {
      const result = await deleteAllLocalData();
      expect(result.completed).toContain('account-key-backup');
      expect(lateSave).toBeDefined();
      await lateSave;
    } finally {
      native.clear = realClear;
      store.deleteItemAsync = realDelete;
    }

    expect(keyBackupMock.value).toBeNull();
  });

  it('a save already waiting when the wipe starts is removed by the wipe', async () => {
    await freshInstall();
    const pending = backUpFamilyKey();
    const result = await deleteAllLocalData();
    await pending;
    expect(result.completed).toContain('account-key-backup');
    expect(keyBackupMock.value).toBeNull();
  });
});
