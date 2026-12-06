/**
 * Rejoining the SAME family on the server after the family key is restored.
 *
 * Runs the real recovery / family / enroll / keyBackup code against the
 * in-memory secure store and key-backup mock; only the network (global fetch)
 * is mocked. The fake relay below enforces the deployed relay's /enroll rules
 * that matter here (registered signers, proof of possession) — the real relay
 * is exercised end to end in relay-server/recovery-rejoin.test.js.
 *
 * Run: npx jest __tests__/family-rejoin.test.ts
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import sodium from 'libsodium-wrappers';
import { keyBackupMock } from '../__mocks__/expo-modules-core';
import { initCrypto, getMasterKey, setMasterKeyType } from '../src/crypto';
import { initDeviceIdentity, getDeviceKeypair, getDeviceId, clearDeviceIdentity } from '../src/identity/device';
import {
  ensureFamilyMembership,
  clearFamilyMembership,
  getFamilyId,
  createFamilyInvite,
  enrollmentProofMessage,
} from '../src/identity/family';
import {
  generateRecoveryPhrase,
  recoverFromPhrase,
  getStoredRecoveryPhrase,
  adoptRecoveredFamily,
} from '../src/identity/recovery';
import {
  getRelayToken,
  getRelayUrl,
  getPendingRejoin,
  setPendingRejoin,
  getRecoveryAuthRecord,
  clearRelayCredentials,
} from '../src/identity/enroll';
import {
  __resetFamilyRejoinForTests,
  deriveRecoveryAuthKeypair,
  ensureRecoveryAuthRegistered,
  isValidServerUrl,
  rejoinRecoveredFamily,
  relaySettingsForServer,
  retryPendingRejoin,
  RECOVERY_AUTH_KDF_CONTEXT,
} from '../src/identity/familyRejoin';
import {
  __resetKeyBackupForTests,
  backUpFamilyKey,
  buildFamilyKeyBackupPayload,
  findBackupForPhrase,
  parseFamilyKeyBackupPayload,
  reconcileFamilyKeyBackup,
} from '../src/identity/keyBackup';
import { initSettings, getSettings } from '../src/config/settings';

const SERVER = 'https://relay.example.test:443';
const VALID_PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const b64 = (u: Uint8Array) => sodium.to_base64(u, sodium.base64_variants.ORIGINAL);
const unb64 = (s: string) => sodium.from_base64(s, sodium.base64_variants.ORIGINAL);

/** Minimal model of relay-server /enroll's membership rules. */
class FakeRelay {
  signers = new Map<string, Set<string>>();
  usedNonces = new Set<string>();
  bodies: any[] = [];
  offline = false;
  tokens = 0;

  fetch = jest.fn(async (url: string, init: any) => {
    if (this.offline) throw new TypeError('Network request failed');
    expect(url.endsWith('/enroll')).toBe(true);
    const body = JSON.parse(init.body);
    this.bodies.push(body);
    const invite = JSON.parse(body.familyInviteToken);
    const reply = (status: number, obj: unknown) => ({
      ok: status === 200,
      status,
      json: async () => obj,
      text: async () => JSON.stringify(obj),
    });
    const payload = JSON.stringify({
      familyId: invite.familyId,
      deviceId: invite.deviceId,
      expiresAt: invite.expiresAt,
      nonce: invite.nonce,
    });
    if (!sodium.crypto_sign_verify_detached(unb64(invite.signature), new TextEncoder().encode(payload), unb64(invite.deviceId))) {
      return reply(403, { error: 'Invalid invite signature' });
    }
    const registered = this.signers.get(invite.familyId);
    if (registered && !registered.has(invite.deviceId)) {
      return reply(403, { error: 'Invite signer is not a registered member of this family' });
    }
    if (body.signingKey !== undefined) {
      const msg = enrollmentProofMessage(invite.familyId, invite.nonce, body.deviceToken);
      if (!sodium.crypto_sign_verify_detached(unb64(body.signingProof), new TextEncoder().encode(msg), unb64(body.signingKey))) {
        return reply(403, { error: 'Invalid signing key proof' });
      }
    }
    const replayKey = `${invite.familyId}:${invite.nonce}`;
    if (this.usedNonces.has(replayKey)) return reply(403, { error: 'Invite token has already been used' });
    this.usedNonces.add(replayKey);
    if (!registered) this.signers.set(invite.familyId, new Set([invite.deviceId]));
    if (body.signingKey) this.signers.get(invite.familyId)!.add(body.signingKey);
    this.tokens++;
    return reply(200, { relayToken: `tok-${this.tokens}`, familyId: invite.familyId });
  });
}

let relay: FakeRelay;

/** A fresh install: new device, new family of one, first-run key + phrase. */
async function freshInstall(): Promise<{ phrase: string; familyId: string }> {
  (SecureStore as any)._clearStore();
  await initCrypto();
  await clearFamilyMembership();
  await clearDeviceIdentity().catch(() => {});
  await initDeviceIdentity();
  await ensureFamilyMembership(getDeviceKeypair());
  await initSettings();
  const phrase = await generateRecoveryPhrase();
  await setMasterKeyType('device');
  return { phrase, familyId: (await getFamilyId())! };
}

/** The old phone founds its family on the server, as createFamilyInviteLink does. */
async function enrollOldPhone(familyId: string): Promise<void> {
  const { enrollWithRelay } = await import('../src/identity/enroll');
  const self = await createFamilyInvite(getDeviceKeypair(), undefined, familyId);
  await enrollWithRelay(SERVER, getDeviceId(), JSON.stringify(self), getDeviceKeypair());
}

beforeEach(async () => {
  await sodium.ready;
  relay = new FakeRelay();
  (globalThis as any).fetch = relay.fetch;
  keyBackupMock.reset();
  __resetKeyBackupForTests();
  __resetFamilyRejoinForTests();
});

afterEach(() => {
  delete (globalThis as any).fetch;
});

// ─── Pure helpers ───────────────────────────────────────────────────────────

describe('recovery key derivation', () => {
  it('is deterministic per family key, distinct across keys, and distinct from the device key', async () => {
    await initCrypto();
    expect(RECOVERY_AUTH_KDF_CONTEXT).toHaveLength(8);
    expect(RECOVERY_AUTH_KDF_CONTEXT).not.toBe('yjs-sync');
    const k1 = new Uint8Array(32).fill(7);
    const k2 = new Uint8Array(32).fill(8);
    const a = await deriveRecoveryAuthKeypair(k1);
    const b = await deriveRecoveryAuthKeypair(new Uint8Array(k1));
    const c = await deriveRecoveryAuthKeypair(k2);
    expect(b64(a.publicKey)).toBe(b64(b.publicKey));
    expect(b64(a.publicKey)).not.toBe(b64(c.publicKey));
    // The public key does not equal (or contain) the master key.
    expect(b64(a.publicKey)).not.toBe(b64(k1));
    await expect(deriveRecoveryAuthKeypair(new Uint8Array(16))).rejects.toThrow();

    await freshInstall();
    const deviceInvite = await createFamilyInvite(getDeviceKeypair(), undefined, 'fam');
    const mine = await deriveRecoveryAuthKeypair((await getMasterKey())!);
    expect(deviceInvite.deviceId).not.toBe(b64(mine.publicKey));
  });

  it('server URL validation and settings mapping', () => {
    expect(isValidServerUrl('https://relay.pantryrun.app:443')).toBe(true);
    expect(isValidServerUrl('http://192.168.0.10:8080')).toBe(true);
    expect(isValidServerUrl('javascript:alert(1)')).toBe(false);
    expect(isValidServerUrl('ftp://x.test')).toBe(false);
    expect(isValidServerUrl('https://user:pw@x.test')).toBe(false);
    expect(isValidServerUrl('https://x.test/' + 'a'.repeat(520))).toBe(false);
    expect(isValidServerUrl(42)).toBe(false);
    expect(relaySettingsForServer('https://relay.pantryrun.app:443')).toEqual({
      relayUrl: 'wss://relay.pantryrun.app',
      relayPort: 443,
    });
    expect(relaySettingsForServer('http://192.168.0.10:8080')).toEqual({ relayUrl: 'ws://192.168.0.10', relayPort: 8080 });
    expect(relaySettingsForServer('https://home.test')).toEqual({ relayUrl: 'wss://home.test', relayPort: 443 });
  });
});

// ─── Account backup carries the server ──────────────────────────────────────

describe('account backup payload', () => {
  it('stores the server address when given; an invalid one is dropped without losing the key', () => {
    const raw = buildFamilyKeyBackupPayload(VALID_PHRASE, 'fam-1', 1, SERVER);
    expect(JSON.parse(raw)).toEqual({ v: 1, phrase: VALID_PHRASE, familyId: 'fam-1', savedAt: 1, server: SERVER });
    expect(parseFamilyKeyBackupPayload(raw)?.server).toBe(SERVER);
    expect(parseFamilyKeyBackupPayload(buildFamilyKeyBackupPayload(VALID_PHRASE, 'fam-1', 1))).toEqual({
      v: 1,
      phrase: VALID_PHRASE,
      familyId: 'fam-1',
      savedAt: 1,
    });
    const bad = parseFamilyKeyBackupPayload(
      JSON.stringify({ v: 1, phrase: VALID_PHRASE, familyId: 'fam-1', savedAt: 1, server: 'javascript:x' }),
    );
    expect(bad).toEqual({ v: 1, phrase: VALID_PHRASE, familyId: 'fam-1', savedAt: 1 });
  });

  it('an enrolled phone backs up its server; reconcile rewrites when the server changes', async () => {
    const { familyId, phrase } = await freshInstall();
    expect(await backUpFamilyKey()).toBe('saved');
    expect(JSON.parse(keyBackupMock.value!).server).toBeUndefined();

    await enrollOldPhone(familyId);
    expect(await reconcileFamilyKeyBackup()).toBe('saved');
    expect(JSON.parse(keyBackupMock.value!)).toMatchObject({ familyId, phrase, server: SERVER });
  });

  it('findBackupForPhrase matches only the same (normalized) phrase', async () => {
    const { phrase } = await freshInstall();
    await backUpFamilyKey();
    expect((await findBackupForPhrase(`  ${phrase.toUpperCase().split(' ').join('   ')} `))?.phrase).toBe(phrase);
    expect(await findBackupForPhrase(VALID_PHRASE)).toBeNull();
  });
});

// ─── Member device registers the recovery key ───────────────────────────────

describe('ensureRecoveryAuthRegistered', () => {
  it('registers the recovery public key with a valid proof, without touching this device’s enrollment', async () => {
    const { familyId } = await freshInstall();
    await enrollOldPhone(familyId);
    const tokenBefore = await getRelayToken();

    expect(await ensureRecoveryAuthRegistered()).toBe('registered');
    const body = relay.bodies[relay.bodies.length - 1];
    const recovery = await deriveRecoveryAuthKeypair((await getMasterKey())!);
    const invite = JSON.parse(body.familyInviteToken);
    // Invite signed by this device's own (registered) key; registers the recovery key.
    expect(invite.deviceId).toBe((await createFamilyInvite(getDeviceKeypair(), undefined, familyId)).deviceId);
    expect(body.signingKey).toBe(b64(recovery.publicKey));
    expect(body.deviceToken).toBe(getDeviceId());
    expect(
      sodium.crypto_sign_verify_detached(
        unb64(body.signingProof),
        new TextEncoder().encode(enrollmentProofMessage(familyId, invite.nonce, getDeviceId())),
        recovery.publicKey,
      ),
    ).toBe(true);
    expect(relay.signers.get(familyId)!.has(b64(recovery.publicKey))).toBe(true);
    expect(await getRelayToken()).toBe(tokenBefore);
    expect((await getRecoveryAuthRecord())?.key).toBe(b64(recovery.publicKey));

    // Once per run, and remembered across runs.
    expect(await ensureRecoveryAuthRegistered()).toBe('skipped');
    __resetFamilyRejoinForTests();
    expect(await ensureRecoveryAuthRegistered()).toBe('already');
  });

  it('skips when not enrolled and backs off a day after a failure', async () => {
    await freshInstall();
    expect(await ensureRecoveryAuthRegistered()).toBe('skipped');
    expect(relay.fetch).not.toHaveBeenCalled();

    const { familyId } = await freshInstall();
    await enrollOldPhone(familyId);
    relay.offline = true;
    __resetFamilyRejoinForTests();
    expect(await ensureRecoveryAuthRegistered()).toBe('failed');
    relay.offline = false;
    __resetFamilyRejoinForTests();
    expect(await ensureRecoveryAuthRegistered()).toBe('skipped');
  });
});

// ─── Restored phone rejoins ─────────────────────────────────────────────────

describe('rejoinRecoveredFamily', () => {
  /** Old phone: founded on the server, registered the recovery key, backed up. */
  async function oldPhone(): Promise<{ phrase: string; familyId: string; backup: string }> {
    const { phrase, familyId } = await freshInstall();
    await enrollOldPhone(familyId);
    expect(await ensureRecoveryAuthRegistered()).toBe('registered');
    expect(await backUpFamilyKey()).toBe('saved');
    return { phrase, familyId, backup: keyBackupMock.value! };
  }

  /** New phone: fresh install, then the phrase restored (Welcome waiver). */
  async function newPhoneRestored(phrase: string, backup: string | null): Promise<string> {
    const { familyId: throwaway } = await freshInstall();
    keyBackupMock.value = backup;
    await recoverFromPhrase(phrase, { allowOverwrite: true });
    __resetFamilyRejoinForTests();
    return throwaway;
  }

  it('rejoins the SAME family: membership, enrollment, seed and settings follow', async () => {
    const { phrase, familyId, backup } = await oldPhone();
    const throwaway = await newPhoneRestored(phrase, backup);
    expect(await getFamilyId()).toBe(throwaway);

    const payload = await findBackupForPhrase(phrase);
    expect(payload?.server).toBe(SERVER);
    const outcome = await rejoinRecoveredFamily({ phrase, familyId: payload!.familyId, server: payload!.server! });
    expect(outcome).toBe('rejoined');

    expect(await getFamilyId()).toBe(familyId);
    expect(await getRelayToken()).toBeTruthy();
    expect(await getRelayUrl()).toBe(SERVER);
    expect(await getStoredRecoveryPhrase()).toBe(phrase);
    expect(await getPendingRejoin()).toBeNull();
    expect(getSettings()).toMatchObject({ relayUrl: 'wss://relay.example.test', relayPort: 443, hostingTier: 'self_hosted' });

    const body = relay.bodies[relay.bodies.length - 1];
    const invite = JSON.parse(body.familyInviteToken);
    const recovery = await deriveRecoveryAuthKeypair((await getMasterKey())!);
    expect(invite.familyId).toBe(familyId);
    expect(invite.deviceId).toBe(b64(recovery.publicKey));
    expect(invite.expiresAt - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
    // The new phone registered its own signing key, so it can invite next.
    const ownKey = (await createFamilyInvite(getDeviceKeypair(), undefined, familyId)).deviceId;
    expect(body.signingKey).toBe(ownKey);
    expect(relay.signers.get(familyId)!.has(ownKey)).toBe(true);

    // The account backup now names the rejoined family and server.
    expect(await backUpFamilyKey()).toBe('saved');
    expect(JSON.parse(keyBackupMock.value!)).toMatchObject({ familyId, phrase, server: SERVER });
  });

  it('server refuses when no device ever registered the recovery key → pending, retried next launch', async () => {
    const { phrase, familyId } = await freshInstall();
    await enrollOldPhone(familyId); // old build: never registered the recovery key
    await backUpFamilyKey();
    const backup = keyBackupMock.value!;

    await newPhoneRestored(phrase, backup);
    expect(await rejoinRecoveredFamily({ phrase, familyId, server: SERVER })).toBe('pending-refused');
    expect(await getFamilyId()).toBe(familyId);
    expect(await getRelayToken()).toBeNull();
    expect(await getPendingRejoin()).toEqual({ familyId, server: SERVER });
    // The pending server stays in the account backup.
    await backUpFamilyKey();
    expect(JSON.parse(keyBackupMock.value!).server).toBe(SERVER);

    // Another member's device registers it later; the next launch succeeds.
    const recovery = await deriveRecoveryAuthKeypair((await getMasterKey())!);
    relay.signers.get(familyId)!.add(b64(recovery.publicKey));
    expect(await retryPendingRejoin()).toBe(true);
    expect(await getRelayToken()).toBeTruthy();
    expect(await getPendingRejoin()).toBeNull();
    expect(await retryPendingRejoin()).toBe(false); // once per run
  });

  it('offline → pending-unreachable; retry once per run', async () => {
    const { phrase, familyId, backup } = await oldPhone();
    await newPhoneRestored(phrase, backup);
    relay.offline = true;
    expect(await rejoinRecoveredFamily({ phrase, familyId, server: SERVER })).toBe('pending-unreachable');
    expect(await getPendingRejoin()).toEqual({ familyId, server: SERVER });
    expect(await retryPendingRejoin()).toBe(false);
    relay.offline = false;
    expect(await retryPendingRejoin()).toBe(false); // already tried this run
    __resetFamilyRejoinForTests();
    expect(await retryPendingRejoin()).toBe(true);
  });

  it('a pending rejoin for a family this device no longer belongs to is dropped', async () => {
    await freshInstall();
    await setPendingRejoin({ familyId: 'some-other-family', server: SERVER });
    expect(await retryPendingRejoin()).toBe(false);
    expect(await getPendingRejoin()).toBeNull();
    expect(relay.fetch).not.toHaveBeenCalled();
  });

  it('already enrolled (typed words after an invite) → nothing changes', async () => {
    const { familyId } = await freshInstall();
    await enrollOldPhone(familyId);
    const calls = relay.fetch.mock.calls.length;
    const phrase = (await getStoredRecoveryPhrase())!;
    expect(await rejoinRecoveredFamily({ phrase, familyId: 'other-family', server: SERVER })).toBe('already-connected');
    expect(await getFamilyId()).toBe(familyId);
    expect(relay.fetch.mock.calls.length).toBe(calls);
  });

  it('family unknown, or phrase not matching the key on this phone → membership untouched', async () => {
    const { familyId, phrase } = await freshInstall();
    expect(await rejoinRecoveredFamily({ phrase, familyId: null, server: SERVER })).toBe('family-unknown');
    expect(await rejoinRecoveredFamily({ phrase: VALID_PHRASE, familyId: 'x', server: SERVER })).toBe('family-unknown');
    expect(await adoptRecoveredFamily(VALID_PHRASE, 'x')).toBe(false);
    expect(await getFamilyId()).toBe(familyId);
    expect(relay.fetch).not.toHaveBeenCalled();
  });

  it('no server in the backup → not-synced; family adopted, nothing sent', async () => {
    const { phrase, familyId } = await freshInstall();
    await backUpFamilyKey();
    const backup = keyBackupMock.value!;
    await newPhoneRestored(phrase, backup);
    expect(await rejoinRecoveredFamily({ phrase, familyId, server: null })).toBe('not-synced');
    expect(await getFamilyId()).toBe(familyId);
    expect(await getStoredRecoveryPhrase()).toBe(phrase);
    expect(relay.fetch).not.toHaveBeenCalled();
  });

  it('Leave Family / Delete All Data (clearRelayCredentials) forget the pending rejoin and registration', async () => {
    const { familyId } = await freshInstall();
    await enrollOldPhone(familyId);
    await ensureRecoveryAuthRegistered();
    await setPendingRejoin({ familyId, server: SERVER });
    await clearRelayCredentials();
    expect(await getRelayToken()).toBeNull();
    expect(await getPendingRejoin()).toBeNull();
    expect(await getRecoveryAuthRecord()).toBeNull();
  });
});
