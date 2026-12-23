/** The QR code carries a short form of the invite that opens to the same one. */

import { describe, it, expect, beforeAll } from '@jest/globals';
import { initCrypto } from '../src/crypto';
import { getDeviceId, getDeviceKeypair, initDeviceIdentity } from '../src/identity/device';
import { createFamilyInvite } from '../src/identity/family';
import { attachInPersonFamilyKey } from '../src/identity/invite-link';
import { generatePairingCode } from '../src/setup/self-host';
import { expandInvite, findInvite, inviteUrl } from '../src/setup/invite-url';

const longUrl = (token: string) => `pantryrun://invite?token=${encodeURIComponent(token)}`;
let shared: string;
let inPerson: string;

beforeAll(async () => {
  await initCrypto();
  await initDeviceIdentity();
  const invite = await createFamilyInvite(getDeviceKeypair());
  const pairingCode = await generatePairingCode(getDeviceId(), invite.familyId, 'wss://relay.pantryrun.app');
  shared = JSON.stringify({ pairingCode, invite });
  inPerson = attachInPersonFamilyKey(shared, new Uint8Array(32).fill(251));
});

describe('short invites', () => {
  it('open to exactly the same signed invite, with and without the family key', () => {
    for (const token of [shared, inPerson]) {
      expect(inviteUrl(token)).toContain('token=1~');
      expect(findInvite(inviteUrl(token))).toBe(token);
    }
  });

  it('are about half as long', () => {
    expect(inviteUrl(inPerson).length).toBeLessThan(longUrl(inPerson).length * 0.55);
  });

  it('do not replace links made by earlier versions', () => {
    expect(findInvite(longUrl(inPerson))).toBe(inPerson);
  });

  it('are skipped for an invite that would not survive the trip', () => {
    const odd = JSON.stringify({ ...JSON.parse(shared), extra: true });
    expect(findInvite(inviteUrl(odd))).toBe(odd);
    expect(expandInvite('1~broken')).toBe('1~broken');
  });
});
