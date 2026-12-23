/**
 * This phone's own connection to the sync server.
 *
 * Three features need it: inviting family, backing up lists (listBackup.ts)
 * and nearby prices. Prices need only the sign-in, so turning them on leaves
 * the lists on this phone; the other two also start sync. Each used to need an
 * invite first; this is the one place a phone signs itself in, with a one-time
 * invite it issues to itself. The server only learns a random family id and
 * this phone's public keys; list contents stay encrypted.
 */

import { getSettings } from '../config/settings';
import { RelayRequestError, relayGetJson } from '../pricing/relay-client';
import { getDeviceId, getDeviceKeypair } from './device';
import { enrollWithRelay, getRelayToken, getSyncToken, RelayEnrollmentError, setPricesOnly } from './enroll';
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
async function enrollThisPhone(pricesOnly = false): Promise<void> {
  const base = configuredRelayBase();
  if (!base) throw new Error('No server is set up');
  const keypair = getDeviceKeypair();
  const { familyId } = await ensureFamilyMembership(keypair);
  const invite = await createFamilyInvite(keypair, undefined, familyId);
  const httpBase = base.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
  await enrollWithRelay(httpBase, getDeviceId(), JSON.stringify(invite), keypair, { pricesOnly });
}

/**
 * Let a phone that signed in for prices send its lists too, on the same
 * sign-in: the server counts every new one towards the family's limit. False
 * when there is none it still accepts. Throws when the server can't be reached.
 */
async function upgradePricesSignIn(): Promise<boolean> {
  if (!(await getRelayToken())) return false;
  try {
    await relayGetJson('/health');
  } catch (err) {
    if (err instanceof RelayRequestError && (err.status === 401 || err.status === 403)) return false;
    throw err;
  }
  await setPricesOnly(false);
  return true;
}

async function startSync(): Promise<void> {
  const { bootstrapSync } = await import('../sync/bootstrap');
  await bootstrapSync();
}

/** One sign-in at a time, so two taps never make two. */
let queue: Promise<unknown> = Promise.resolve();

function connect(pricesOnly: boolean): Promise<ConnectOutcome> {
  const run = queue.then(async (): Promise<ConnectOutcome> => {
    try {
      if (await (pricesOnly ? getRelayToken() : getSyncToken())) return 'connected';
      if (pricesOnly || !(await upgradePricesSignIn())) await enrollThisPhone(pricesOnly);
    } catch (err) {
      let status = err instanceof RelayEnrollmentError ? err.status : undefined;
      if (err instanceof RelayRequestError) status = err.status ?? null;
      console.warn(`[server] connect failed (${status ?? (err instanceof Error ? err.name : typeof err)})`);
      return status === null || (typeof status === 'number' && status >= 500) ? 'offline' : 'failed';
    }
    if (!pricesOnly) await startSync().catch(() => {});
    return 'connected';
  });
  queue = run;
  return run;
}

/** Sign this phone in to the server if it isn't yet, and start syncing. Never throws. */
export const connectToServer = (): Promise<ConnectOutcome> => connect(false);

/** Sign in to look up prices. The lists stay on this phone unless they already sync. Never throws. */
export const connectForPrices = (): Promise<ConnectOutcome> => connect(true);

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
    const pricesOnly = !!(await getRelayToken()) && !(await getSyncToken());
    await enrollThisPhone(pricesOnly);
    if (!pricesOnly) await startSync();
    return true;
  } catch (err) {
    console.warn(`[server] renew failed (${err instanceof Error ? err.name : typeof err})`);
    return false;
  }
}
