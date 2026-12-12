/**
 * Diagnostics entry point.
 *
 * Every event passes through `track()`, which is a no-op unless the user has
 * diagnostics consent on. Events carry screen names, control ids, timings and
 * app/build/runtime metadata plus a random install id — never item names, list
 * contents, prices or free text.
 */

import { getDiagnosticsConsent, isTesterBuild } from './consent';
import {
  addBreadcrumb,
  getScreen,
  restore,
  setScreen,
  snapshot,
  startPersistence,
} from './breadcrumbs';
import {
  enqueueDiagnostics,
  enqueueFeedback,
  flush,
  start,
  type DiagnosticsEvent,
  type FeedbackReport,
} from './queue';

const INSTALL_ID_KEY = 'pantryrun.diagnostics.installId';
const INSTALL_ID_MAX_LEN = 64;

let cachedInstallId: string | null = null;
let deliveryStarted = false;

interface Store {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
}

function getStore(): Store {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('expo-secure-store') as Store;
}

function createInstallId(): string {
  try {
    const webCrypto = (
      globalThis as unknown as {
        crypto?: { getRandomValues?: (bytes: Uint8Array) => void };
      }
    ).crypto;
    const getRandomValues = webCrypto?.getRandomValues;
    if (webCrypto && typeof getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      getRandomValues.call(webCrypto, bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fall through to a non-crypto id; it only groups reports by device.
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Stable random id for this install, created on first use. */
export async function getInstallId(): Promise<string> {
  if (cachedInstallId) return cachedInstallId;
  try {
    const stored = await getStore().getItemAsync(INSTALL_ID_KEY);
    if (stored) {
      cachedInstallId = stored.slice(0, INSTALL_ID_MAX_LEN);
      return cachedInstallId;
    }
  } catch {
    // No store available; use an in-memory id for this session.
  }
  const created = createInstallId();
  cachedInstallId = created;
  try {
    await getStore().setItemAsync(INSTALL_ID_KEY, created);
  } catch {
    // Best effort.
  }
  return created;
}

/** Start the 10 s breadcrumb save and 30 s queue flush timers once. */
function startDelivery(): void {
  if (deliveryStarted) return;
  deliveryStarted = true;
  startPersistence();
  start();
}

function getPlatform(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Platform } = require('react-native') as { Platform?: { OS?: string } };
    if (Platform?.OS === 'android' || Platform?.OS === 'ios') return Platform.OS;
  } catch {
    // Non-RN environment.
  }
  return 'unknown';
}

function getVersions(): { appVersion: string; buildNumber: string; runtimeVersion: string } {
  let appVersion = '';
  let buildNumber = '';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Application = require('expo-application') as {
      nativeApplicationVersion?: string | null;
      nativeBuildVersion?: string | null;
    };
    appVersion = Application?.nativeApplicationVersion ?? '';
    buildNumber = Application?.nativeBuildVersion ?? '';
  } catch {
    // expo-application unavailable.
  }

  let runtimeVersion = '';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Updates = require('expo-updates') as { runtimeVersion?: string | null };
    runtimeVersion = Updates?.runtimeVersion ?? '';
  } catch {
    // expo-updates unavailable.
  }

  return { appVersion, buildNumber, runtimeVersion };
}

/**
 * Record one event. Silently does nothing when consent is off or anything
 * fails: diagnostics must never surface an error or slow the app down.
 */
export async function track(event: DiagnosticsEvent): Promise<void> {
  if (!getDiagnosticsConsent()) return;
  startDelivery();
  try {
    const installId = await getInstallId();
    const versions = getVersions();
    const enriched: DiagnosticsEvent = {
      ...event,
      ts: typeof event.ts === 'number' ? event.ts : Date.now(),
      appVersion: event.appVersion ?? versions.appVersion,
      buildNumber: event.buildNumber ?? versions.buildNumber,
      runtimeVersion: event.runtimeVersion ?? versions.runtimeVersion,
      platform: event.platform ?? getPlatform(),
      testerBuild: event.testerBuild ?? isTesterBuild(),
      installId: event.installId ?? installId,
    };
    await enqueueDiagnostics([enriched]);
  } catch {
    // Never let diagnostics break the app.
  }
}

/** Restore saved breadcrumbs and start the persistence/flush timers. */
export async function initDiagnostics(): Promise<void> {
  if (!getDiagnosticsConsent()) return;
  try {
    await restore();
    startDelivery();
  } catch {
    // Diagnostics are optional.
  }
}

export {
  addBreadcrumb,
  enqueueFeedback,
  flush,
  getScreen,
  restore,
  setScreen,
  snapshot,
};
export type { DiagnosticsEvent, FeedbackReport };
