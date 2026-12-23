/**
 * Relay HTTP client — base URL and authenticated GET for relay APIs.
 *
 * The relay URL in settings is a WebSocket URL (ws:// / wss://); its REST
 * endpoints live on the same host. Authenticated routes take the device's
 * relayToken (minted at enrollment) as a Bearer token.
 */

import { getSettings } from '../config/settings';
import { getRelayToken, getSyncToken } from '../identity/enroll';

/** The relay's HTTP base URL, or null when no relay is configured. */
export function getRelayHttpBaseUrl(): string | null {
  const settings = getSettings();
  if (!settings.relayUrl) return null;
  const httpUrl = settings.relayUrl.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:');
  // Only append the port when the URL doesn't already carry one
  const hasPort = /:\d+/.test(httpUrl.replace(/^https?:\/\//, ''));
  if (hasPort) return httpUrl;
  return `${httpUrl}:${settings.relayPort || 8080}`;
}

export class RelayRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** One authenticated request, or RelayRequestError when it can't be sent or is refused. */
async function relayFetch(path: string, init: RequestInit, timeoutMs: number, renew = true): Promise<Response> {
  const baseUrl = getRelayHttpBaseUrl();
  if (!baseUrl) throw new RelayRequestError('Relay not configured');
  const relayToken = await getRelayToken();
  if (!relayToken) throw new RelayRequestError('Device not enrolled with the relay');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${relayToken}` },
      signal: controller.signal,
    });
  } catch {
    throw new RelayRequestError('Relay unreachable');
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return response;
  // A sign-in lapses after 30 days. Sync renews its own; a prices-only phone
  // never syncs, so its sign-in is renewed here.
  if (renew && (response.status === 401 || response.status === 403) && !(await getSyncToken())) {
    const { renewServerConnection } = await import('../identity/serverConnection');
    const renewed = (await renewServerConnection()) || (await getRelayToken()) !== relayToken;
    if (renewed) return relayFetch(path, init, timeoutMs, false);
  }
  throw new RelayRequestError(`Relay responded ${response.status}`, response.status);
}

/**
 * GET an authenticated relay route and parse JSON. Throws RelayRequestError
 * when the relay isn't configured, the device isn't enrolled, or the call
 * fails — callers decide what a failure means for the data they hold.
 */
export const relayGetJson = <T>(pathAndQuery: string, timeoutMs = 15_000): Promise<T> =>
  readJson<T>(relayFetch(pathAndQuery, {}, timeoutMs));

/** POST JSON to an authenticated relay route. Fails like relayGetJson. */
export const relayPostJson = <T>(path: string, body: unknown, timeoutMs = 15_000): Promise<T> =>
  readJson<T>(
    relayFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, timeoutMs),
  );

async function readJson<T>(request: Promise<Response>): Promise<T> {
  const response = await request;
  try {
    return (await response.json()) as T;
  } catch {
    throw new RelayRequestError('Relay sent an unreadable reply');
  }
}
