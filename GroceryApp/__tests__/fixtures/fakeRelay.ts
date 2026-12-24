import { expect, jest } from '@jest/globals';
import sodium from 'libsodium-wrappers';
import { enrollmentProofMessage } from '../../src/identity/family';

const unb64 = (s: string) => sodium.from_base64(s, sodium.base64_variants.ORIGINAL);

/** Minimal model of the relay: /enroll's membership rules, delete-copy, and any other route as a signed-in GET. */
export class FakeRelay {
  signers = new Map<string, Set<string>>();
  usedNonces = new Set<string>();
  bodies: any[] = [];
  offline = false;
  tokens = 0;
  /** A token the server no longer accepts. */
  refuse: string | null = null;
  /** Status for POST /family/delete-copy. */
  onDelete: () => Promise<number> = async () => 200;

  fetch = jest.fn(async (url: string, init: any) => {
    if (this.offline) throw new TypeError('Network request failed');
    if (!url.endsWith('/enroll')) {
      const refused = init.headers.Authorization === `Bearer ${this.refuse}`;
      const status = refused ? 403 : url.endsWith('/family/delete-copy') ? await this.onDelete() : 200;
      return { ok: status === 200, status, json: async (): Promise<unknown> => ({ ok: true }), text: async () => '' };
    }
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
