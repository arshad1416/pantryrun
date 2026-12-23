/**
 * This phone's own connection to the sync server.
 *
 * Three features need it: inviting family, backing up lists (listBackup.ts)
 * and nearby prices. Each used to need an invite first; this is the one place
 * a phone signs itself in, with a one-time invite it issues to itself. The
 * server only learns a random family id and this phone's public keys; list
 * contents stay encrypted.
 */

import { getSettings } from '../config/settings';
import { getDeviceId, getDeviceKeypair } from './device';
import { enrollWithRelay, getRelayToken, RelayEnrollmentError } from './enroll';
import { createFamilyInvite, ensureFamilyMembership } from './family';

/** 'offline' can be retried later; 'failed' is a server that said no. */
export type ConnectOutcome = 'connected' | 'offline' | 'failed';

/**
 * The server address with exactly one port. `settings.relayUrl` may already
 * carry one (it's saved verbatim from scanned pairing codes), so a naive
 * `${url}:${port}` can produce `ws://host:8080:8080`.
 */
export function relayBaseWithPort(relayUrl: string, relayPort: number): string {
  const withoutScheme = relayUrl.replace(/^[a-z]+:\/\//i, '');
  const hasPort = /:\d+(\/|$)/.test(withoutScheme);
  return hasPort ? relayUrl : `${relayUrl}:${relayPort}`;
}

/** The configured server, or null when none is set. */
export function configuredRelayBase(): string | null {
  const { relayUrl, relayPort } = getSettings();
  return relayUrl ? relayBaseWithPort(relayUrl, relayPort || 8080) : null;
}

/** Enroll this phone in its own family. Throws when the server can't be reached or refuses. */
export async function enrollThisPhone(): Promise<void> {
  const base = configuredRelayBase();
  if (!base) throw new Error('No server is set up');
  const keypair = getDeviceKeypair();
  const { familyId } = await ensureFamilyMembership(keypair);
  const invite = await createFamilyInvite(keypair, undefined, familyId);
  const httpBase = base.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
  await enrollWithRelay(httpBase, getDeviceId(), JSON.stringify(invite), keypair);
}

async function startSync(): Promise<void> {
  const { bootstrapSync } = await import('../sync/bootstrap');
  await bootstrapSync();
}

let connecting: Promise<ConnectOutcome> | null = null;

/** Sign this phone in to the server if it isn't yet, and start syncing. Never throws. */
export function connectToServer(): Promise<ConnectOutcome> {
  connecting ??= (async (): Promise<ConnectOutcome> => {
    try {
      if (await getRelayToken()) return 'connected';
      await enrollThisPhone();
    } catch (err) {
      const status = err instanceof RelayEnrollmentError ? err.status : undefined;
      console.warn(`[server] connect failed (${status ?? (err instanceof Error ? err.name : typeof err)})`);
      return status === null || (typeof status === 'number' && status >= 500) ? 'offline' : 'failed';
    }
    await startSync().catch(() => {});
    return 'connected';
  })().finally(() => {
    connecting = null;
  });
  return connecting;
}

let renewedThisRun = false;

/** Test hook. */
export function __resetServerConnectionForTests(): void {
  renewedThisRun = false;
}

/**
 * The server no longer accepts this phone's sign-in: it lapses after 30 days
 * without opening the app. The phone's own key is still on the family's
 * record, so it can sign itself back in. At most once per app run, so a
 * server that really refuses this phone can't cause a loop.
 */
export async function renewServerConnection(): Promise<boolean> {
  if (renewedThisRun) return false;
  renewedThisRun = true;
  try {
    await enrollThisPhone();
    await startSync();
    return true;
  } catch (err) {
    console.warn(`[server] renew failed (${err instanceof Error ? err.name : typeof err})`);
    return false;
  }
}
