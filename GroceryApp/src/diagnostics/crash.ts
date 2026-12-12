/**
 * Crash capture and unclean-exit detection.
 *
 * Global JS errors, unhandled promise rejections and ErrorBoundary all funnel
 * through `reportCrash`, which redacts message/stack and attaches the current
 * breadcrumbs before handing the event to the diagnostics queue.
 *
 * A "session open" marker is written at launch and cleared when the app goes
 * to the background. If it is still present at the next launch, the previous
 * run died without a clean exit: send a `crash` event of kind `unclean-exit`
 * with the breadcrumbs restored from disk. This is a heuristic; a native
 * stack trace would need a native crash reporter.
 */

import { getDiagnosticsConsent } from './consent';
import { getScreen, restore, snapshot, track } from './index';
import type { Breadcrumb } from './breadcrumbs';

export const SESSION_OPEN_KEY = 'pantryrun.diagnostics.sessionOpen';

const MAX_NAME_CHARS = 160;
const MAX_MESSAGE_CHARS = 2000;
const MAX_STACK_CHARS = 8000;
const MAX_KIND_CHARS = 40;

export interface CrashReportOptions {
  kind?: string;
  name?: string;
  screen?: string;
  breadcrumbs?: Breadcrumb[];
}

interface CrashStore {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync?: (key: string) => Promise<void>;
}

interface AppStateLike {
  addEventListener?: (
    type: 'change',
    listener: (state: string) => void,
  ) => { remove: () => void };
}

export interface CrashDeps {
  storage?: CrashStore;
  appState?: AppStateLike;
  now?: () => number;
}

let deps: CrashDeps = {};
let appStateSubscription: { remove: () => void } | null = null;
let globalHookInstalled = false;
let processHandler: ((reason: unknown) => void) | null = null;
let eventHandler: ((event: { reason?: unknown }) => void) | null = null;

export function configureCrash(next: CrashDeps): void {
  deps = { ...deps, ...next };
}

function storage(): CrashStore {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return deps.storage ?? (require('expo-secure-store') as CrashStore);
}

function getAppState(): AppStateLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { AppState } = require('react-native') as { AppState?: AppStateLike };
    return AppState ?? null;
  } catch {
    return null;
  }
}

/**
 * Strip secrets from crash text. Mirrors the relay's redaction so a stack that
 * embeds a token or key never reaches the private reports repo.
 */
export function redactCrashText(
  value: unknown,
  maxLen: number,
  allowNewlines = false,
): string {
  if (typeof value !== 'string') return '';

  let out = value.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  out = allowNewlines
    ? out.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    : out.replace(/[\x00-\x1f\x7f]/g, ' ');

  out = out.replace(/-{5}BEGIN[\s\S]*?-{5}END[^\n]*/g, '[REDACTED_KEY]');
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(
    /\b(token|familyKey|masterKey|relayToken|password|passphrase|secret|privateKey|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*([:=])\s*["']?[^"',&\s}\]]+/gi,
    '$1$2[REDACTED]',
  );
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
  out = out.replace(/\b[A-Fa-f0-9]{32,}\b/g, '[REDACTED_HEX]');
  out = out.replace(/[A-Za-z0-9+/=_-]{40,}/g, '[REDACTED_BLOB]');

  return out.trim().slice(0, maxLen);
}

function errorName(error: unknown, fallback: string): string {
  if (error instanceof Error && error.name) return error.name;
  return fallback;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === 'string') return error;
  if (error === null || error === undefined) return '';
  return String(error);
}

/**
 * Queue a `crash` event. Never throws; when consent is off `track` discards it.
 */
export async function reportCrash(
  source: string,
  error: unknown,
  fatal = false,
  options: CrashReportOptions = {},
): Promise<void> {
  const kind = redactCrashText(options.kind ?? source, MAX_KIND_CHARS) || 'error';
  const name =
    redactCrashText(options.name ?? errorName(error, source), MAX_NAME_CHARS) || 'Error';
  const rawMessage = errorMessage(error);
  const message =
    redactCrashText(rawMessage || 'Unknown error', MAX_MESSAGE_CHARS) || 'Unknown error';
  const stack =
    error instanceof Error && error.stack
      ? redactCrashText(error.stack, MAX_STACK_CHARS, true)
      : '';

  try {
    await track({
      type: 'crash',
      kind,
      name,
      message,
      ...(stack ? { stack } : {}),
      fatal: Boolean(fatal),
      screen: options.screen ?? getScreen(),
      breadcrumbs: options.breadcrumbs ?? snapshot(),
    });
  } catch {
    // Never let crash reporting surface an error.
  }
}

async function isSessionOpen(): Promise<boolean> {
  try {
    return (await storage().getItemAsync(SESSION_OPEN_KEY)) !== null;
  } catch {
    return false;
  }
}

async function markSessionOpen(): Promise<void> {
  try {
    await storage().setItemAsync(
      SESSION_OPEN_KEY,
      String(deps.now?.() ?? Date.now()),
    );
  } catch {
    // Best effort.
  }
}

export async function clearSessionMarker(): Promise<void> {
  try {
    const store = storage();
    if (typeof store.deleteItemAsync === 'function') {
      await store.deleteItemAsync(SESSION_OPEN_KEY);
    } else {
      await store.setItemAsync(SESSION_OPEN_KEY, '');
    }
  } catch {
    // Best effort.
  }
}

function subscribeBackground(): void {
  if (appStateSubscription) return;
  const appState = deps.appState ?? getAppState();
  if (!appState?.addEventListener) return;
  appStateSubscription = appState.addEventListener('change', (state) => {
    if (state !== 'active') void clearSessionMarker();
  });
}

/**
 * At launch: detect an unclean previous run, then mark this session open and
 * clear the marker whenever the app leaves the foreground.
 */
export async function trackSessionStart(): Promise<void> {
  if (!getDiagnosticsConsent()) return;
  try {
    const wasOpen = await isSessionOpen();
    await markSessionOpen();
    if (wasOpen) {
      await restore();
      await reportCrash('unclean-exit', null, true, {
        kind: 'unclean-exit',
        name: 'UncleanExit',
        breadcrumbs: snapshot(),
      });
    }
    subscribeBackground();
  } catch {
    // Diagnostics are optional.
  }
}

function installProcessHandler(proc: {
  on?: (event: string, listener: (reason: unknown) => void) => void;
}): void {
  if (processHandler || typeof proc?.on !== 'function') return;
  processHandler = (reason) => {
    void reportCrash('unhandled-rejection', reason, true);
  };
  proc.on('unhandledRejection', processHandler);
}

/**
 * Install the global crash hooks once. `error-handler.ts` has no imports, so
 * it calls the `__pantryrunReportCrash` global this sets.
 */
export function installCrashHandlers(): void {
  if (globalHookInstalled) return;
  globalHookInstalled = true;

  (globalThis as any).__pantryrunReportCrash = (
    source: string,
    error: unknown,
    fatal?: boolean,
  ) => {
    void reportCrash(source, error, Boolean(fatal));
  };

  const g = globalThis as any;
  if (!eventHandler && typeof g.addEventListener === 'function') {
    eventHandler = (event: { reason?: unknown }) => {
      void reportCrash('unhandled-rejection', event?.reason ?? event, true);
    };
    g.addEventListener('unhandledrejection', eventHandler);
  }

  installProcessHandler(g.process);
}

/** Install hooks, detect an unclean exit and start the session marker. */
export async function startCrashCapture(options?: CrashDeps): Promise<void> {
  if (options) configureCrash(options);
  installCrashHandlers();
  await trackSessionStart();
}

/** Test-only teardown of listeners and injected dependencies. */
export function _resetCrashForTests(): void {
  const g = globalThis as any;
  if (processHandler && typeof g.process?.off === 'function') {
    g.process.off('unhandledRejection', processHandler);
  }
  if (eventHandler && typeof g.removeEventListener === 'function') {
    g.removeEventListener('unhandledrejection', eventHandler);
  }
  processHandler = null;
  eventHandler = null;

  appStateSubscription?.remove();
  appStateSubscription = null;

  delete g.__pantryrunReportCrash;
  globalHookInstalled = false;
  deps = {};
}
