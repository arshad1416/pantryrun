/**
 * Beta-only sanitized error reporter (`com.shiftlogichq.pantryrun.qa`).
 *
 * Completely inactive on Play Store production builds (`com.shiftlogichq.pantryrun`)
 * and all non-`.qa` builds. Never reads or sends family keys, recovery phrases,
 * relay tokens, or grocery list data — only sanitized diagnostic metadata, error
 * messages, and stack traces with aggressive secret/token redaction.
 */

export const BETA_APPLICATION_ID = 'com.shiftlogichq.pantryrun.qa';
export const DEFAULT_BETA_ERROR_URL = 'https://relay.pantryrun.app/api/beta/error';

const DEDUP_WINDOW_MS = 60_000;
const BURST_WINDOW_MS = 60_000;
const MAX_REPORTS_PER_MINUTE = 10;

const recentReportTimes: number[] = [];
const recentMessageMap = new Map<string, number>();

export type BetaFetchFn = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status?: number }>;

export interface BetaErrorLoggerDeps {
  applicationId?: string | null;
  fetchFn?: BetaFetchFn;
  now?: () => number;
  endpointUrl?: string;
  platform?: string;
  appVersion?: string;
  runtimeVersion?: string;
  updateId?: string;
}

export function _resetBetaErrorLoggerForTests(): void {
  recentReportTimes.length = 0;
  recentMessageMap.clear();
}

function getAppMetadata(): { applicationId: string | null; appVersion: string } {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Application = require('expo-application') as {
      applicationId?: string | null;
      nativeApplicationVersion?: string | null;
    };
    return {
      applicationId: Application?.applicationId ?? null,
      appVersion: Application?.nativeApplicationVersion ?? '1.31.0',
    };
  } catch {
    return { applicationId: null, appVersion: '1.31.0' };
  }
}

export function isBetaLoggingBuild(applicationIdOverride?: string | null): boolean {
  const id =
    applicationIdOverride !== undefined
      ? applicationIdOverride
      : getAppMetadata().applicationId;
  return id === BETA_APPLICATION_ID;
}

export function sanitizeBetaText(
  text: unknown,
  maxLen: number,
  allowNewlines = false,
): string {
  if (typeof text !== 'string') return '';
  let out = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  out = allowNewlines
    ? out.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '')
    : out.replace(/[\x00-\x1f\x7f]/g, ' ');

  out = out.replace(/-{5}BEGIN[\s\S]*?-{5}END[^\n]*/g, '[REDACTED_KEY]');
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(
    /\b(token|familyKey|masterKey|relayToken|password|passphrase|secret|privateKey)\s*([:=])\s*["']?[^"',&\s}\]]+/gi,
    '$1$2[REDACTED]',
  );
  out = out.replace(/[A-Za-z0-9+/=_-]{40,}/g, '[REDACTED_BLOB]');

  return out.trim().slice(0, maxLen);
}

export function resolveBetaErrorUrl(relayUrl?: string, relayPort?: number): string {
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
      return DEFAULT_BETA_ERROR_URL;
    }
  }

  if (!rawUrl || typeof rawUrl !== 'string') {
    return DEFAULT_BETA_ERROR_URL;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { buildRelayHealthUrl } = require('../config/settings') as {
      buildRelayHealthUrl: (url: string, p: number) => string;
    };
    const healthUrl = buildRelayHealthUrl(rawUrl, port ?? 443);
    return healthUrl.replace(/\/health$/, '/api/beta/error');
  } catch {
    return DEFAULT_BETA_ERROR_URL;
  }
}

function getRuntimeDetails(): { platform: string; runtimeVersion: string; updateId: string } {
  let platform = 'unknown';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Platform } = require('react-native') as { Platform?: { OS?: string } };
    if (Platform?.OS === 'android' || Platform?.OS === 'ios') {
      platform = Platform.OS;
    }
  } catch {
    // non-RN environment
  }

  let runtimeVersion = '';
  let updateId = '';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Updates = require('expo-updates') as {
      runtimeVersion?: string | null;
      updateId?: string | null;
    };
    runtimeVersion = Updates?.runtimeVersion ?? '';
    updateId = Updates?.updateId ?? '';
  } catch {
    // expo-updates optional
  }

  return { platform, runtimeVersion, updateId };
}

/**
 * Send a sanitized error report from `.qa` Beta builds only.
 * Never throws and immediately returns false on non-Beta builds or when throttled.
 */
export async function reportBetaError(
  source: string,
  error: unknown,
  fatal = false,
  deps?: BetaErrorLoggerDeps,
): Promise<boolean> {
  try {
    if (!isBetaLoggingBuild(deps?.applicationId)) {
      return false;
    }

    const now = deps?.now ?? Date.now;
    const currentTs = now();

    // Evict stale burst entries
    while (recentReportTimes.length > 0 && currentTs - recentReportTimes[0] >= BURST_WINDOW_MS) {
      recentReportTimes.shift();
    }
    if (recentReportTimes.length >= MAX_REPORTS_PER_MINUTE) {
      return false;
    }

    const cleanSource = sanitizeBetaText(source, 48, false) || 'unknown';
    const rawMsg =
      error instanceof Error
        ? error.message || error.name
        : typeof error === 'string'
          ? error
          : String(error);
    const cleanMessage = sanitizeBetaText(rawMsg, 500, false) || 'Unknown error';
    const rawStack = error instanceof Error ? (error.stack ?? '') : '';
    const cleanStack = sanitizeBetaText(rawStack, 1500, true);

    const dedupKey = `${cleanSource}:${cleanMessage}`;
    const lastSentAt = recentMessageMap.get(dedupKey);
    if (lastSentAt !== undefined && currentTs >= lastSentAt && currentTs - lastSentAt < DEDUP_WINDOW_MS) {
      return false;
    }

    recentReportTimes.push(currentTs);
    recentMessageMap.set(dedupKey, currentTs);
    if (recentMessageMap.size > 100) {
      const oldestKey = recentMessageMap.keys().next().value;
      if (oldestKey !== undefined) recentMessageMap.delete(oldestKey);
    }

    const meta = getAppMetadata();
    const runtime = getRuntimeDetails();
    const endpoint = deps?.endpointUrl ?? resolveBetaErrorUrl();
    const fetchFn: BetaFetchFn | null =
      deps?.fetchFn ?? (typeof fetch === 'function' ? (fetch as unknown as BetaFetchFn) : null);
    if (!fetchFn) return false;

    const payload = {
      appId: BETA_APPLICATION_ID,
      appVersion: sanitizeBetaText(deps?.appVersion ?? meta.appVersion, 32, false),
      runtimeVersion: sanitizeBetaText(deps?.runtimeVersion ?? runtime.runtimeVersion, 32, false),
      updateId: sanitizeBetaText(deps?.updateId ?? runtime.updateId, 64, false),
      platform: deps?.platform ?? runtime.platform,
      source: cleanSource,
      fatal: Boolean(fatal),
      message: cleanMessage,
      stack: cleanStack,
    };

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(4000)
        : undefined,
    });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

/**
 * Register the global hook invoked by src/error-handler.ts for `.qa` Beta builds.
 */
export function installBetaErrorHook(applicationIdOverride?: string | null): void {
  if (!isBetaLoggingBuild(applicationIdOverride)) return;
  (globalThis as any).__pantryrunReportBetaError = (
    source: string,
    err: unknown,
    fatal?: boolean,
  ) => {
    void reportBetaError(source, err, Boolean(fatal));
  };
}
