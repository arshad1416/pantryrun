/**
 * Tracked presses on key buttons.
 *
 * `useTrackedPress(id, handler)` returns a handler with the same signature that
 * also records, through `track()` (a no-op without consent):
 *  - a `flow` event (kind `press`, control `id`) on every press;
 *  - an `interaction` event kind `press-error` if the handler throws or its
 *    promise rejects (the error is then rethrown unchanged);
 *  - an `interaction` event kind `press-slow` if its promise is still pending
 *    after 3 s.
 * Events carry the control id, screen name, error name and a duration only —
 * never item names, list contents or error messages.
 */

import { useCallback } from 'react';

import { getScreen, track } from './index';

export const PRESS_SLOW_MS = 3_000;
const MAX_ERROR_NAME_CHARS = 60;

export interface TrackedPressDeps {
  track?: (event: { type: 'flow' | 'interaction'; [key: string]: unknown }) => unknown;
  screen?: () => string;
  setTimeoutImpl?: (fn: () => void, ms: number) => unknown;
  clearTimeoutImpl?: (handle: unknown) => void;
}

function errorName(error: unknown): string {
  const name =
    error && typeof error === 'object' && typeof (error as { name?: unknown }).name === 'string'
      ? (error as { name: string }).name
      : 'Error';
  return name.slice(0, MAX_ERROR_NAME_CHARS);
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/** Record a press-error interaction event for a press that handles its own errors. */
export function reportPressError(id: string, error: unknown, deps: TrackedPressDeps = {}): void {
  try {
    const send = deps.track ?? track;
    const screen = (deps.screen ?? getScreen)();
    void send({ type: 'interaction', kind: 'press-error', control: id, screen, name: errorName(error) });
  } catch {
    // Diagnostics must never affect the press.
  }
}

/** Wrap a handler with press tracking. Behaviour and return value are unchanged. */
export function wrapTrackedPress<A extends unknown[], R>(
  id: string,
  handler: (...args: A) => R,
  deps: TrackedPressDeps = {},
): (...args: A) => R {
  return (...args: A): R => {
    const send = deps.track ?? track;
    const screenOf = deps.screen ?? getScreen;
    const startTimer = deps.setTimeoutImpl ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    const stopTimer =
      deps.clearTimeoutImpl ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

    const safeSend = (event: { type: 'flow' | 'interaction'; [key: string]: unknown }) => {
      try {
        void send(event);
      } catch {
        // Diagnostics must never affect the press.
      }
    };
    const safeScreen = (): string => {
      try {
        return screenOf();
      } catch {
        return '';
      }
    };

    safeSend({ type: 'flow', kind: 'press', control: id, screen: safeScreen() });

    let result: R;
    try {
      result = handler(...args);
    } catch (error) {
      reportPressError(id, error, deps);
      throw error;
    }

    if (isThenable(result)) {
      const timer = startTimer(() => {
        safeSend({
          type: 'interaction',
          kind: 'press-slow',
          control: id,
          screen: safeScreen(),
          duration: PRESS_SLOW_MS,
        });
      }, PRESS_SLOW_MS);
      const settled = () => stopTimer(timer);
      // Observe the same promise without swallowing its rejection for callers.
      result.then(settled, (error: unknown) => {
        settled();
        reportPressError(id, error, deps);
      });
    }
    return result;
  };
}

export function useTrackedPress<A extends unknown[], R>(
  id: string,
  handler: (...args: A) => R,
): (...args: A) => R {
  return useCallback(wrapTrackedPress(id, handler), [id, handler]);
}
