/**
 * Rive support — decides, once, whether Rive animations can run, and hands
 * out the bundled .riv files.
 *
 * Rive is optional at runtime. The JS can reach a binary without the native
 * module (an OTA update loaded by an older build), under Jest, or on a
 * machine where the .riv files have not been added yet. In each case
 * getRive() / the source getters return null and callers draw their static
 * version. Nothing here throws.
 *
 * The requires sit directly inside try blocks on purpose: Metro treats those
 * as optional dependencies, so a missing .riv does not fail the bundle.
 */

import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

export type RiveModule = typeof import('@rive-app/react-native');

let riveModule: RiveModule | null | undefined;

/** The Rive JS module when its native half is present, else null. */
export function getRive(): RiveModule | null {
  if (riveModule !== undefined) return riveModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NitroModules } = require('react-native-nitro-modules');
    riveModule = NitroModules.hasHybridObject('RiveFileFactory')
      ? // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('@rive-app/react-native') as RiveModule)
      : null;
  } catch {
    riveModule = null;
  }
  return riveModule;
}

/** assets/rive/check-off.riv — artboard "Check Off", state machine "Check". */
export const CHECK_OFF_RIVE = {
  artboardName: 'Check Off',
  stateMachineName: 'Check',
  /** View-model boolean property that drives the checked state. */
  property: 'checked',
} as const;

/** assets/rive/synced.riv — artboard "Synced", state machine "Status". */
export const SYNCED_RIVE = {
  artboardName: 'Synced',
  stateMachineName: 'Status',
} as const;

let checkOffSource: number | null | undefined;
let syncedSource: number | null | undefined;

export function getCheckOffSource(): number | null {
  if (checkOffSource === undefined) {
    try {
      checkOffSource = require('../../assets/rive/check-off.riv') as number;
    } catch {
      checkOffSource = null;
    }
  }
  return checkOffSource;
}

export function getSyncedSource(): number | null {
  if (syncedSource === undefined) {
    try {
      syncedSource = require('../../assets/rive/synced.riv') as number;
    } catch {
      syncedSource = null;
    }
  }
  return syncedSource;
}

// ─── Reduce motion ──────────────────────────────────────────────────────────

let reduceMotion: boolean | undefined;
const listeners = new Set<(v: boolean) => void>();
let started = false;

function startReduceMotionWatch(): void {
  if (started) return;
  started = true;
  const set = (v: boolean) => {
    reduceMotion = v;
    listeners.forEach((l) => l(v));
  };
  AccessibilityInfo.isReduceMotionEnabled()
    .then(set)
    .catch(() => set(false));
  AccessibilityInfo.addEventListener('reduceMotionChanged', set);
}

/**
 * The OS reduce-motion setting. True until it is known, so nobody sees an
 * animation they asked not to get.
 */
export function useReduceMotion(): boolean {
  startReduceMotionWatch();
  const [value, setValue] = useState<boolean>(reduceMotion ?? true);
  useEffect(() => {
    listeners.add(setValue);
    if (reduceMotion !== undefined) setValue(reduceMotion);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value;
}
