/**
 * Backing up lists without inviting anyone (listBackup.ts), and a phone
 * signing itself back in after its server sign-in lapsed (serverConnection.ts).
 * Real identity / enroll / settings code; only fetch and sync start are faked.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import sodium from 'libsodium-wrappers';
import { keyBackupMock } from '../__mocks__/expo-modules-core';
import { initSettings, getSettings, updateSettings } from '../src/config/settings';
import { initCrypto } from '../src/crypto';
import { clearDeviceIdentity, getDeviceKeypair, initDeviceIdentity } from '../src/identity/device';
import { clearRelayCredentials, getRelayToken } from '../src/identity/enroll';
import { clearFamilyMembership, ensureFamilyMembership, getFamilyId } from '../src/identity/family';
import { __resetKeyBackupForTests, readBackedUpFamilyKey } from '../src/identity/keyBackup';
import {
  __resetListBackupForTests,
  isListBackupOn,
  isListBackupPending,
  retryListBackup,
  turnOnListBackup,
} from '../src/identity/listBackup';
import { createFamilyInviteLink } from '../src/identity/invite-link';
import { generateRecoveryPhrase } from '../src/identity/recovery';
import {
  __resetServerConnectionForTests,
  connectToServer,
  renewServerConnection,
} from '../src/identity/serverConnection';
import { FakeRelay } from './fixtures/fakeRelay';

const mockBootstrap = jest.fn(async () => 'connected');
jest.mock('../src/sync/bootstrap', () => ({ bootstrapSync: () => mockBootstrap() }));

let relay: FakeRelay;

beforeEach(async () => {
  await sodium.ready;
  await initCrypto();
  (SecureStore as any)._clearStore();
  await clearFamilyMembership();
  await clearDeviceIdentity().catch(() => {});
  await initDeviceIdentity();
  await ensureFamilyMembership(getDeviceKeypair());
  await initSettings();
  await updateSettings({ listBackupRequested: undefined });
  await generateRecoveryPhrase();
  relay = new FakeRelay();
  (globalThis as any).fetch = relay.fetch;
  keyBackupMock.reset();
  __resetKeyBackupForTests();
  __resetListBackupForTests();
  __resetServerConnectionForTests();
  mockBootstrap.mockClear();
});

afterEach(() => {
  delete (globalThis as any).fetch;
});

describe('turning on list backup', () => {
  it('signs this phone in, starts syncing and saves the server next to the family key', async () => {
    expect(await isListBackupOn()).toBe(false);
    expect(await turnOnListBackup()).toBe('connected');
    expect(await isListBackupOn()).toBe(true);
    expect(isListBackupPending()).toBe(false);
    expect(mockBootstrap).toHaveBeenCalledTimes(1);
    const saved = await readBackedUpFamilyKey();
    expect(saved?.familyId).toBe(await getFamilyId());
    expect(saved?.server).toBe('https://relay.pantryrun.app:443');
  });

  it('keeps the family when someone is invited later', async () => {
    await turnOnListBackup();
    const familyId = await getFamilyId();
    const invite = await createFamilyInviteLink();
    expect(invite).toMatchObject({ familyId, selfEnrollFailed: false });
    expect(relay.tokens).toBe(1);
  });

  it('remembers the wish while offline and finishes it at the next launch', async () => {
    relay.offline = true;
    expect(await turnOnListBackup()).toBe('offline');
    expect(isListBackupPending()).toBe(true);
    relay.offline = false;
    await retryListBackup();
    expect(await isListBackupOn()).toBe(true);
    expect(getSettings().listBackupRequested).toBeUndefined();
  });

  it('does nothing at launch for someone who never asked', async () => {
    await retryListBackup();
    expect(relay.bodies).toHaveLength(0);
    expect(await isListBackupOn()).toBe(false);
  });

  it('two taps make one sign-in', async () => {
    await Promise.all([connectToServer(), connectToServer()]);
    expect(relay.tokens).toBe(1);
  });
});

describe('a lapsed sign-in', () => {
  it('is renewed in the same family, once per run', async () => {
    await connectToServer();
    const familyId = await getFamilyId();
    const before = await getRelayToken();
    expect(await renewServerConnection()).toBe(true);
    expect(await getRelayToken()).not.toBe(before);
    expect(await getFamilyId()).toBe(familyId);
    expect(await renewServerConnection()).toBe(false);
  });

  it('reports failure when the server does not know this phone', async () => {
    relay.signers.set((await getFamilyId())!, new Set(['someone-else']));
    expect(await renewServerConnection()).toBe(false);
    await clearRelayCredentials();
    expect(await connectToServer()).toBe('failed');
  });
});
