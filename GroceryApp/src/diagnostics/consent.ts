/**
 * Diagnostics consent + tester-build flag.
 *
 * Consent is opt-in for store builds and on by default for tester builds
 * (`EXPO_PUBLIC_TESTER_BUILD=1`, set in CI). Both the consent choice and the
 * "tester notice seen" marker live in the app's existing encrypted settings
 * store, so they survive restarts and are wiped with the rest of the settings.
 *
 * All reads are synchronous (the settings store caches after init) because
 * diagnostics.track() must decide whether to do anything without awaiting.
 */

import { getSettings, updateSettings } from '../config/settings';
import type { AppSettings } from '../types';

type ConsentListener = (enabled: boolean) => void;

const listeners = new Set<ConsentListener>();

/**
 * Static `process.env.EXPO_PUBLIC_…` access so Expo inlines the value at build
 * time. A tester APK sets it to '1'; store builds leave it unset.
 */
export function isTesterBuild(): boolean {
  return process.env.EXPO_PUBLIC_TESTER_BUILD === '1';
}

/** Current consent: stored value, else the tester-build default. */
export function getDiagnosticsConsent(): boolean {
  try {
    const stored = getSettings() as Partial<AppSettings>;
    if (typeof stored.diagnosticsConsent === 'boolean') {
      return stored.diagnosticsConsent;
    }
  } catch {
    // Settings not initialised yet — fall through to the build default.
  }
  return isTesterBuild();
}

export async function setDiagnosticsConsent(enabled: boolean): Promise<void> {
  try {
    await updateSettings({ diagnosticsConsent: enabled });
  } catch (err) {
    console.warn('[diagnostics] Failed to persist consent:', err);
  }
  for (const listener of listeners) {
    try {
      listener(enabled);
    } catch {
      // A broken listener must not stop the others or the caller.
    }
  }
}

/** Subscribe to consent changes. Returns an unsubscribe function. */
export function subscribe(listener: ConsentListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hasSeenTesterNotice(): boolean {
  try {
    return getSettings().testerNoticeSeen === true;
  } catch {
    return false;
  }
}

export async function markTesterNoticeSeen(): Promise<void> {
  try {
    await updateSettings({ testerNoticeSeen: true });
  } catch (err) {
    console.warn('[diagnostics] Failed to persist tester notice:', err);
  }
}
