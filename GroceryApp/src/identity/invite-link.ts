/**
 * Family invite link generation — the single source of truth for what a
 * shareable/scannable invite contains.
 *
 * An invite must let another device (a) find the relay and (b) join the
 * family. So the payload is always `{ pairingCode, invite }`:
 *   - pairingCode: signed relay address (src/setup/self-host.ts)
 *   - invite:      Ed25519-signed one-time FamilyInviteToken validated by the
 *                  relay's /enroll endpoint (src/identity/family.ts)
 *
 * Both the Settings "Generate QR" button and the per-list "Share" action use
 * this, so they can't drift into incompatible formats (an earlier bug: the
 * list share emitted a bare {listId,familyId} blob the join flow couldn't use).
 */

import { getDeviceId, getDeviceKeypair } from './device';
import { createFamilyInvite, ensureFamilyMembership } from './family';
import { configuredRelayBase, connectToServer } from './serverConnection';
import { generatePairingCode } from '../setup/self-host';

export interface InviteLinkResult {
  /** JSON string embedded in the invite URL / QR. */
  token: string;
  /** The familyId this invite joins. */
  familyId: string;
  /** True if this device could not enroll with the relay (edits won't sync). */
  selfEnrollFailed: boolean;
}

/**
 * Create a shareable family invite for the current device's family.
 *
 * - Reuses this device's family, or founds one on the first invite.
 * - Signs THIS phone in to the server first (so the inviter also syncs; an
 *   invite is one-time, so the inviter can't reuse the invitee's).
 * - Returns the token to embed and whether that sign-in worked.
 *
 * Requires a configured server (`settings.relayUrl`). Throws otherwise.
 */
export async function createFamilyInviteLink(): Promise<InviteLinkResult> {
  const relayBase = configuredRelayBase();
  if (!relayBase) {
    throw new Error('Sharing needs a server. Choose the PantryRun server in Settings → Advanced → Server, then try again.');
  }
  const keypair = getDeviceKeypair();
  const { familyId } = await ensureFamilyMembership(keypair);
  const invite = await createFamilyInvite(keypair, undefined, familyId);
  const selfEnrollFailed = (await connectToServer()) !== 'connected';
  const pairingCode = await generatePairingCode(getDeviceId(), familyId, relayBase);
  return { token: JSON.stringify({ pairingCode, invite }), familyId, selfEnrollFailed };
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triple >> 18) & 0x3f];
    out += B64_CHARS[(triple >> 12) & 0x3f];
    out += i + 1 < bytes.length ? B64_CHARS[(triple >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triple & 0x3f] : '=';
  }
  return out;
}

function decodeBase64(str: string): Uint8Array | null {
  if (typeof str !== 'string' || str.length === 0 || str.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(str)) return null;
  const pad = str.endsWith('==') ? 2 : str.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((str.length / 4) * 3 - pad);
  let p = 0;
  for (let i = 0; i < str.length; i += 4) {
    const c0 = B64_CHARS.indexOf(str[i]);
    const c1 = B64_CHARS.indexOf(str[i + 1]);
    const c2 = str[i + 2] === '=' ? 0 : B64_CHARS.indexOf(str[i + 2]);
    const c3 = str[i + 3] === '=' ? 0 : B64_CHARS.indexOf(str[i + 3]);
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[p++] = (triple >> 16) & 0xff;
    if (p < out.length) out[p++] = (triple >> 8) & 0xff;
    if (p < out.length) out[p++] = triple & 0xff;
  }
  return out;
}

/**
 * Attach the 32-byte family master key to an invite token for **in-person QR
 * scanning only** (ephemeral on-screen QR — never persisted to settings or
 * sent over SMS/WhatsApp). Allows a family member scanning the QR code in
 * person to join and start syncing immediately without manually typing a
 * 12-word recovery phrase.
 */
export function attachInPersonFamilyKey(token: string, masterKey: Uint8Array): string {
  if (!(masterKey instanceof Uint8Array) || masterKey.length !== 32) {
    return token;
  }
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return token;
    return JSON.stringify({ ...parsed, familyKey: encodeBase64(masterKey) });
  } catch {
    return token;
  }
}

/**
 * Extract and validate a 32-byte in-person `familyKey` from a parsed invite
 * payload, or return null if absent or malformed.
 */
export function extractInPersonFamilyKey(payload: unknown): Uint8Array | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const raw = (payload as Record<string, unknown>).familyKey;
  if (typeof raw !== 'string') return null;
  const decoded = decodeBase64(raw.trim());
  if (!decoded || decoded.length !== 32) return null;
  return decoded;
}
