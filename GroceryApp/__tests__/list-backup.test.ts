/**
 * Backing up lists without inviting anyone (listBackup.ts), prices without a
 * backup, deleting the server's copy (serverCopy.ts), and a phone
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
import { clearRelayCredentials, getRelayToken, getSyncToken } from '../src/identity/enroll';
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
  connectForPrices,
  connectToServer,
  renewServerConnection,
} from '../src/identity/serverConnection';
import { deleteServerCopy } from '../src/identity/serverCopy';
import { relayGetJson } from '../src/pricing/relay-client';
import { FakeRelay } from './fixtures/fakeRelay';

const mockBootstrap = jest.fn(async () => 'connected');
jest.mock('../src/sync/bootstrap', () => ({ bootstrapSync: () => mockBootstrap() }));

const mockDisconnect = jest.fn(async () => {});
jest.mock('../src/sync/sync-manager', () => ({ syncManager: { disconnect: () => mockDisconnect() } }));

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
  await updateSettings({ listBackupRequested: undefined, listBackupDeclined: undefined });
  await generateRecoveryPhrase();
  relay = new FakeRelay();
  (globalThis as any).fetch = relay.fetch;
  keyBackupMock.reset();
  __resetKeyBackupForTests();
  __resetListBackupForTests();
  __resetServerConnectionForTests();
  mockBootstrap.mockClear();
  mockDisconnect.mockClear();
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

describe('prices without a backup', () => {
  it('signs in but never starts syncing or calls the lists backed up', async () => {
    expect(await connectForPrices()).toBe('connected');
    expect(await getRelayToken()).toBeTruthy();
    expect(await getSyncToken()).toBeNull();
    expect(await isListBackupOn()).toBe(false);
    expect(mockBootstrap).not.toHaveBeenCalled();
    expect((await readBackedUpFamilyKey())?.server).toBeUndefined();
  });

  it('turning on backup or inviting someone later starts syncing', async () => {
    await connectForPrices();
    expect(await turnOnListBackup()).toBe('connected');
    expect(await isListBackupOn()).toBe(true);
    expect(mockBootstrap).toHaveBeenCalledTimes(1);
    // The same sign-in: a second one would use up a place in the family.
    expect(relay.tokens).toBe(1);
  });

  it('signs in again for backup when the server no longer accepts the prices sign-in', async () => {
    await connectForPrices();
    relay.refuse = 'tok-1';
    expect(await turnOnListBackup()).toBe('connected');
    expect(await isListBackupOn()).toBe(true);
    expect(await getRelayToken()).toBe('tok-2');
  });

  it('does not claim a backup that could not reach the server', async () => {
    await connectForPrices();
    relay.offline = true;
    expect(await turnOnListBackup()).toBe('offline');
    expect(await isListBackupOn()).toBe(false);
  });

  it('leaves a phone that already syncs as it is', async () => {
    await connectToServer();
    expect(await connectForPrices()).toBe('connected');
    expect(await isListBackupOn()).toBe(true);
    expect(relay.tokens).toBe(1);
  });

  it('syncs when backup and prices are asked for at the same moment', async () => {
    await Promise.all([connectForPrices(), connectToServer()]);
    expect(await isListBackupOn()).toBe(true);
  });

  it('renews a lapsed sign-in when prices are refused, and still keeps the lists here', async () => {
    await connectForPrices();
    relay.refuse = 'tok-1';
    expect(await relayGetJson('/api/prices/deals')).toEqual({ ok: true });
    expect(await getRelayToken()).toBe('tok-2');
    expect(await isListBackupOn()).toBe(false);
    expect(mockBootstrap).not.toHaveBeenCalled();
  });
});

describe("deleting the server's copy", () => {
  it('stops syncing first, keeps prices and does not offer a backup again', async () => {
    await turnOnListBackup();
    mockBootstrap.mockClear();
    relay.onDelete = async () => {
      // By the time the server is asked, this phone can no longer upload.
      expect(await getSyncToken()).toBeNull();
      expect(mockDisconnect).toHaveBeenCalled();
      return 200;
    };
    expect(await deleteServerCopy()).toBe('deleted');
    expect(await isListBackupOn()).toBe(false);
    expect(await getRelayToken()).toBeTruthy();
    expect(getSettings().listBackupDeclined).toBe(true);
    expect((await readBackedUpFamilyKey())?.server).toBeUndefined();
    expect(mockBootstrap).toHaveBeenCalledTimes(1);
  });

  it.each([
    [409, 'shared'],
    [404, 'unsupported'],
    [503, 'failed'],
  ])('a %i answer changes nothing on this phone', async (status, outcome) => {
    await turnOnListBackup();
    relay.onDelete = async () => status;
    expect(await deleteServerCopy()).toBe(outcome);
    expect(await isListBackupOn()).toBe(true);
    expect(getSettings().listBackupDeclined).toBeUndefined();
  });

  it('says so when offline', async () => {
    await turnOnListBackup();
    relay.offline = true;
    expect(await deleteServerCopy()).toBe('offline');
    expect(await isListBackupOn()).toBe(true);
  });
});

describe('a server reply that stalls halfway', () => {
  it('times out instead of waiting forever', async () => {
    await turnOnListBackup();
    (globalThis as any).fetch = async (_url: string, init: RequestInit) => ({
      ok: true,
      status: 200,
      json: () =>
        new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
    });
    await expect(relayGetJson('/api/prices', 20)).rejects.toThrow('Relay unreachable');
  });
});
