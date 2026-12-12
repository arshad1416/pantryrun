/**
 * HTTP transport for tester diagnostics and feedback.
 *
 * The relay base is derived the same way the old beta error logger did it:
 * take the configured WebSocket URL, convert it to http(s) keeping its port,
 * and swap the /health path for the report endpoint. Falls back to the hosted
 * relay. Never throws — callers treat a false return as "queue and retry".
 */

export const HOSTED_RELAY_HTTP_BASE = 'https://relay.pantryrun.app';

const REQUEST_TIMEOUT_MS = 4000;

export type TransportFetch = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status?: number }>;

export interface TransportDeps {
  fetchImpl?: TransportFetch;
  baseUrl?: string;
  now?: () => number;
}

/** Resolve the relay's http(s) origin, e.g. `https://relay.pantryrun.app`. */
export function resolveRelayHttpBase(relayUrl?: string, relayPort?: number): string {
  let rawUrl = relayUrl;
  let port = relayPort;

  if (!rawUrl) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { getSettings } = require('../config/settings') as {
        getSettings: () => { relayUrl?: string; relayPort?: number };
      };
      const settings = getSettings();
      rawUrl = settings?.relayUrl;
      if (port === undefined) port = settings?.relayPort;
    } catch {
      return HOSTED_RELAY_HTTP_BASE;
    }
  }

  if (!rawUrl || typeof rawUrl !== 'string') {
    return HOSTED_RELAY_HTTP_BASE;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { buildRelayHealthUrl } = require('../config/settings') as {
      buildRelayHealthUrl: (url: string, p: number) => string;
    };
    const healthUrl = buildRelayHealthUrl(rawUrl, port ?? 443);
    return healthUrl.replace(/\/health$/, '');
  } catch {
    return HOSTED_RELAY_HTTP_BASE;
  }
}

function defaultFetch(): TransportFetch | null {
  return typeof fetch === 'function' ? (fetch as unknown as TransportFetch) : null;
}

async function postJson(path: string, body: unknown, deps?: TransportDeps): Promise<boolean> {
  try {
    const fetchImpl = deps?.fetchImpl ?? defaultFetch();
    if (!fetchImpl) return false;

    const base = (deps?.baseUrl ?? resolveRelayHttpBase()).replace(/\/+$/, '');
    const res = await fetchImpl(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal:
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
          : undefined,
    });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

/** POST a validated batch to /api/diagnostics. */
export function sendDiagnostics(events: unknown[], deps?: TransportDeps): Promise<boolean> {
  return postJson('/api/diagnostics', { events }, deps);
}

/** POST a user-submitted report to /api/feedback. */
export function sendFeedback(feedback: unknown, deps?: TransportDeps): Promise<boolean> {
  return postJson('/api/feedback', feedback, deps);
}
