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

import { getSettings } from '../config/settings';
import { getDeviceId, getDeviceKeypair } from './device';
import {
  createFamilyInvite,
  acceptFamilyInvite,
  getFamilyId,
} from './family';
import { getRelayToken, enrollWithRelay } from './enroll';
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
 * Build the relay base URL with exactly one port. `settings.relayUrl` may
 * already contain a port (it's saved verbatim from scanned pairing codes), so
 * a naive `${url}:${port}` can produce `ws://host:8080:8080`.
 */
function relayBaseWithPort(relayUrl: string, relayPort: number): string {
  const withoutScheme = relayUrl.replace(/^[a-z]+:\/\//i, '');
  const hasPort = /:\d+(\/|$)/.test(withoutScheme);
  return hasPort ? relayUrl : `${relayUrl}:${relayPort}`;
}

/**
 * Create a shareable family invite for the current device's family.
 *
 * - Reuses this device's family, or founds one on the first invite.
 * - Ensures THIS device is enrolled with the relay (so the inviter also
 *   syncs), using a separate single-use invite.
 * - Returns the token to embed and whether self-enrollment succeeded.
 *
 * Requires a configured relay (`settings.relayUrl`). Throws otherwise.
 */
export async function createFamilyInviteLink(): Promise<InviteLinkResult> {
  const settings = getSettings();
  if (!settings.relayUrl) {
    throw new Error(
      'Family sharing needs a sync server (a small, free server you or a tech-savvy family member run at home). ' +
        'Set one up under Settings → Pair a device, then invite the rest of your family.',
    );
  }

  const deviceId = getDeviceId();
  const keypair = getDeviceKeypair();
  const relayBase = relayBaseWithPort(settings.relayUrl, settings.relayPort || 8080);

  const existingFamilyId = await getFamilyId();
  const invite = await createFamilyInvite(keypair, undefined, existingFamilyId ?? undefined);
  if (!existingFamilyId) {
    await acceptFamilyInvite(invite, keypair);
  }

  // Self-enroll so the inviter holds a relayToken too (invites are one-time,
  // so the inviter can't reuse the invitee's).
  let selfEnrollFailed = false;
  try {
    if (!(await getRelayToken())) {
      const selfInvite = await createFamilyInvite(keypair, undefined, invite.familyId);
      const httpBase = relayBase.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
      await enrollWithRelay(httpBase, deviceId, JSON.stringify(selfInvite), keypair);
      const { bootstrapSync } = await import('../sync/bootstrap');
      bootstrapSync().catch(() => {});
    }
  } catch (err) {
    console.warn('[invite-link] Self-enrollment failed (invite still generated):', err);
    selfEnrollFailed = true;
  }

  const pairingCode = await generatePairingCode(deviceId, invite.familyId, relayBase);
  const token = JSON.stringify({ pairingCode, invite });
  return { token, familyId: invite.familyId, selfEnrollFailed };
}

/** Build the deep-link URL that wraps an invite token. */
export function inviteTokenToUrl(token: string): string {
  return `groceryapp://invite?token=${encodeURIComponent(token)}`;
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
