/**
 * JS freeze detection. A timer ticks every second; when the event loop is
 * blocked, the tick arrives late and the excess delay becomes the freeze
 * duration. Injected clock and timer make it testable without waiting.
 */

import { addBreadcrumb, getScreen, track } from './index';

export const FREEZE_THRESHOLD_MS = 1_000;
export const FREEZE_INTERVAL_MS = 1_000;

export interface FreezeMonitorOptions {
  thresholdMs?: number;
  intervalMs?: number;
  now?: () => number;
  setIntervalImpl?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalImpl?: (handle: ReturnType<typeof setInterval>) => void;
  screen?: () => string;
  onFreeze?: (duration: number, screen: string) => void;
}

/** Start the monitor and return a stop function. */
export function startFreezeMonitor(options: FreezeMonitorOptions = {}): () => void {
  const now = options.now ?? (() => Date.now());
  const intervalMs = options.intervalMs ?? FREEZE_INTERVAL_MS;
  const thresholdMs = options.thresholdMs ?? FREEZE_THRESHOLD_MS;
  const screenOf = options.screen ?? getScreen;
  const setIntervalImpl =
    options.setIntervalImpl ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clearIntervalImpl =
    options.clearIntervalImpl ?? ((handle: ReturnType<typeof setInterval>) => clearInterval(handle));
  const onFreeze =
    options.onFreeze ??
    ((duration: number, screen: string) => {
      addBreadcrumb('js-freeze', screen);
      void track({ type: 'interaction', kind: 'js-freeze', duration, screen });
    });

  let last = now();
  const handle = setIntervalImpl(() => {
    const current = now();
    const lag = current - last - intervalMs;
    last = current;
    if (lag > thresholdMs) onFreeze(Math.round(lag), screenOf());
  }, intervalMs);

  return () => clearIntervalImpl(handle);
}
