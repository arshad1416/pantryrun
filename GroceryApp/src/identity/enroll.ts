/**
 * Relay Enrollment — obtains and stores a relay token.
 *
 * Flow:
 *  1. During invite-accept/pairing, call enrollWithRelay() with the
 *     device token and the family invite token obtained from QR/deep link.
 *  2. The relay returns a relayToken (opaque, 32-byte hex string).
 *  3. relayToken is stored in SecureStore and loaded on subsequent app starts.
 *  4. relayToken is passed to YjsWebSocketClient for auth on connect.
 *
 * If the relay token expires (default 30-day TTL with sliding window),
 * re-enrollment requires a fresh family invite from an existing member.
 */

import type { DeviceKeypair, RelayEnrollmentResponse } from '../types';
// expo-secure-store loaded lazily to avoid Hermes crash (chains to expo-asset at eval time)
let SecureStore: any = null;
async function getSecureStore(): Promise<any> {
  if (!SecureStore) {
    const mod = await import('expo-secure-store');
    SecureStore = mod;
  }
  return SecureStore;
}

const RELAY_TOKEN_ALIAS = 'groceryapp.relay_token';
const RELAY_URL_ALIAS = 'groceryapp.relay_url';
/** Set when this phone signed in only to look up prices: its lists are never sent. */
const PRICES_ONLY_ALIAS = 'groceryapp.relay_prices_only';
/** A restore that could not rejoin its family yet: { familyId, server }. */
const PENDING_REJOIN_ALIAS = 'groceryapp.relay_pending_rejoin';
/** Whether this family's recovery key is registered on the server (familyRejoin.ts). */
const RECOVERY_AUTH_ALIAS = 'groceryapp.relay_recovery_auth';

export interface EnrollOptions {
  /**
   * Store the returned relay token + URL (default true). false returns the
   * token without touching this device's stored credentials, so a working
   * enrollment can never be lost to this call.
   */
  persist?: boolean;
  /** Sign in for prices alone: the lists stay on this phone (see getSyncToken). */
  pricesOnly?: boolean;
}

/**
 * Enroll this device with the relay server.
 * Must be called during the invite-accept/pairing flow.
 *
 * @param relayBaseUrl - Relay base URL (e.g. 'http://192.168.0.102:8080')
 * @param deviceToken - This device's opaque device token (base64 public key)
 * @param familyInviteToken - The invite token JSON string from QR/deep link
 * @param deviceKeypair - This device's keypair. When given, its Ed25519
 *   signing key is registered with the relay (with a proof of possession) so
 *   this device can issue invites the relay accepts.
 * @param opts - See EnrollOptions.
 * @returns The relay token string.
 * @throws If enrollment fails (bad invite, server error, network).
 */
export async function enrollWithRelay(
  relayBaseUrl: string,
  deviceToken: string,
  familyInviteToken: string,
  deviceKeypair?: DeviceKeypair,
  opts?: EnrollOptions,
): Promise<string> {
  let signing: { signingKey: string; signingProof: string } | undefined;
  if (deviceKeypair) {
    const { createEnrollmentSigningProof } = await import('./family');
    signing = await createEnrollmentSigningProof(deviceKeypair, JSON.parse(familyInviteToken), deviceToken);
  }
  return enrollWithRelaySigned(relayBaseUrl, deviceToken, familyInviteToken, signing, opts);
}

/**
 * A failed POST /enroll. `status` is the HTTP status, or null when the relay
 * could not be reached at all (offline, DNS, timeout).
 */
export class RelayEnrollmentError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null) {
    super(message);
    this.name = 'RelayEnrollmentError';
    this.status = status;
  }
}

/**
 * The enrollment request itself, with an already-computed signing key and
 * proof of possession (see createEnrollmentSigningProof). enrollWithRelay is
 * the normal entry point; this one exists for callers that register a key
 * other than this device's own (the family recovery key, familyRejoin.ts).
 */
export async function enrollWithRelaySigned(
  relayBaseUrl: string,
  deviceToken: string,
  familyInviteToken: string,
  signing?: { signingKey: string; signingProof: string },
  { persist = true, pricesOnly = false }: EnrollOptions = {},
): Promise<string> {
  // Strip trailing slashes
  const baseUrl = relayBaseUrl.replace(/\/+$/, '');
  const url = `${baseUrl}/enroll`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        deviceToken,
        familyInviteToken,
        ...(signing ?? {}),
      }),
    });
  } catch (err) {
    // Same message the raw fetch error carried before, now with a status.
    throw new RelayEnrollmentError(err instanceof Error ? err.message : String(err), null);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new RelayEnrollmentError(`Enrollment failed (${res.status}): ${body}`, res.status);
  }

  const { relayToken } = (await res.json()) as RelayEnrollmentResponse;
  if (!relayToken) {
    throw new Error('Enrollment response missing relayToken');
  }

  if (!persist) return relayToken;

  // Persist atomically — write both, or clean up if either fails
  try {
    // Before the token, so a prices-only token is never on its own.
    await setPricesOnly(pricesOnly);
    await (await getSecureStore()).setItemAsync(RELAY_TOKEN_ALIAS, relayToken);
    await (await getSecureStore()).setItemAsync(RELAY_URL_ALIAS, baseUrl);
  } catch (err) {
    // Partial write: clean up anything that was saved
    await (await getSecureStore()).deleteItemAsync(RELAY_TOKEN_ALIAS).catch(() => {});
    await (await getSecureStore()).deleteItemAsync(RELAY_URL_ALIAS).catch(() => {});
    throw new Error(
      `Failed to persist enrollment credentials: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return relayToken;
}

/**
 * Get the stored relay token (if any).
 * Returns null if not enrolled yet.
 */
export async function getRelayToken(): Promise<string | null> {
  try {
    return await (await getSecureStore()).getItemAsync(RELAY_TOKEN_ALIAS);
  } catch {
    return null;
  }
}

/** Whether this phone's sign-in is for prices alone. Throws when that can't be read. */
async function readPricesOnly(): Promise<boolean> {
  return (await (await getSecureStore()).getItemAsync(PRICES_ONLY_ALIAS)) !== null;
}

/** Mark the stored sign-in as prices only, or as allowed to send lists. */
export async function setPricesOnly(pricesOnly: boolean): Promise<void> {
  const store = await getSecureStore();
  if (pricesOnly) await store.setItemAsync(PRICES_ONLY_ALIAS, '1');
  else await store.deleteItemAsync(PRICES_ONLY_ALIAS);
}

/**
 * The relay token, only when this phone may send its lists (backup or
 * sharing). Null for a prices-only sign-in, and when in doubt.
 */
export async function getSyncToken(): Promise<string | null> {
  const token = await getRelayToken();
  if (!token) return null;
  try {
    return (await readPricesOnly()) ? null : token;
  } catch {
    return null;
  }
}

/**
 * Get the stored relay URL (if any).
 */
export async function getRelayUrl(): Promise<string | null> {
  try {
    return await (await getSecureStore()).getItemAsync(RELAY_URL_ALIAS);
  } catch {
    return null;
  }
}

/**
 * Clear stored relay credentials (e.g. on family leave or key rotation).
 * Also forgets a pending rejoin and the recovery-key registration record, so
 * Leave Family and Delete All Data leave nothing that could rejoin later.
 */
export async function clearRelayCredentials(): Promise<void> {
  try {
    await (await getSecureStore()).deleteItemAsync(RELAY_TOKEN_ALIAS);
    await (await getSecureStore()).deleteItemAsync(RELAY_URL_ALIAS);
    await setPricesOnly(false);
  } catch {
    // Best-effort cleanup — swallow errors since this is called during family leave
    // and the device may already be in a degraded state.
  }
  await clearPendingRejoin();
  await clearRecoveryAuthRecord();
}

// ─── Rejoin bookkeeping (see familyRejoin.ts) ───────────────────────────────

export interface PendingRejoin {
  familyId: string;
  server: string;
}

export interface RecoveryAuthRecord {
  familyId: string;
  server: string;
  /** base64 recovery public key (not secret). */
  key: string;
  /** Set when the last registration attempt failed. */
  lastFailedAt?: number;
}

async function readJson(alias: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await (await getSecureStore()).getItemAsync(alias);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function getPendingRejoin(): Promise<PendingRejoin | null> {
  const o = await readJson(PENDING_REJOIN_ALIAS);
  if (!o || typeof o.familyId !== 'string' || typeof o.server !== 'string') return null;
  return { familyId: o.familyId, server: o.server };
}

export async function setPendingRejoin(pending: PendingRejoin): Promise<void> {
  await (await getSecureStore()).setItemAsync(
    PENDING_REJOIN_ALIAS,
    JSON.stringify({ familyId: pending.familyId, server: pending.server }),
  );
}

export async function clearPendingRejoin(): Promise<void> {
  try {
    await (await getSecureStore()).deleteItemAsync(PENDING_REJOIN_ALIAS);
  } catch {
    // best effort
  }
}

export async function getRecoveryAuthRecord(): Promise<RecoveryAuthRecord | null> {
  const o = await readJson(RECOVERY_AUTH_ALIAS);
  if (!o || typeof o.familyId !== 'string' || typeof o.server !== 'string' || typeof o.key !== 'string') {
    return null;
  }
  return {
    familyId: o.familyId,
    server: o.server,
    key: o.key,
    ...(typeof o.lastFailedAt === 'number' ? { lastFailedAt: o.lastFailedAt } : {}),
  };
}

export async function setRecoveryAuthRecord(record: RecoveryAuthRecord): Promise<void> {
  await (await getSecureStore()).setItemAsync(RECOVERY_AUTH_ALIAS, JSON.stringify(record));
}

export async function clearRecoveryAuthRecord(): Promise<void> {
  try {
    await (await getSecureStore()).deleteItemAsync(RECOVERY_AUTH_ALIAS);
  } catch {
    // best effort
  }
}
