/**
 * Interaction diagnostics: rage-tap thresholds, the observer never claiming
 * touches, and JS-freeze lag detection with an injected clock.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

jest.mock('../src/diagnostics/index', () => ({
  addBreadcrumb: jest.fn(),
  getScreen: jest.fn(() => 'List'),
  track: jest.fn(async () => {}),
}));

import {
  RAGE_TAP_DISTANCE_PX,
  RAGE_TAP_WINDOW_MS,
  createRageTapDetector,
  shouldCaptureTap,
} from '../src/diagnostics/rageTaps';
import { FREEZE_THRESHOLD_MS, startFreezeMonitor } from '../src/diagnostics/freezeMonitor';

let clock = 0;
let rageTaps: Array<{ screen: string; x: number; y: number }> = [];

function makeDetector() {
  return createRageTapDetector({
    now: () => clock,
    onRageTap: (screen, x, y) => rageTaps.push({ screen, x, y }),
  });
}

beforeEach(() => {
  clock = 1_000;
  rageTaps = [];
});

describe('rage taps', () => {
  it('fires once for three taps inside the window and distance', () => {
    const detector = makeDetector();

    detector.tap('List', 100, 200);
    clock += 300;
    detector.tap('List', 110, 205);
    clock += 300;
    detector.tap('List', 105, 210);

    expect(rageTaps).toEqual([{ screen: 'List', x: 105, y: 210 }]);
  });

  it('ignores taps spread beyond the 1.5 s window', () => {
    const detector = makeDetector();

    detector.tap('List', 100, 200);
    clock += RAGE_TAP_WINDOW_MS + 1;
    detector.tap('List', 100, 200);
    clock += RAGE_TAP_WINDOW_MS + 1;
    detector.tap('List', 100, 200);

    expect(rageTaps).toHaveLength(0);
  });

  it('ignores taps more than 40 px apart', () => {
    const detector = makeDetector();

    detector.tap('List', 100, 200);
    clock += 100;
    detector.tap('List', 100 + RAGE_TAP_DISTANCE_PX + 5, 200);
    clock += 100;
    detector.tap('List', 100, 200 + RAGE_TAP_DISTANCE_PX + 5);

    expect(rageTaps).toHaveLength(0);
  });

  it('ignores taps on different screens', () => {
    const detector = makeDetector();

    detector.tap('List', 100, 200);
    clock += 100;
    detector.tap('Home', 100, 200);
    clock += 100;
    detector.tap('List', 100, 200);

    expect(rageTaps).toHaveLength(0);
  });

  it('does not fire twice for a fourth tap in the same burst', () => {
    const detector = makeDetector();

    detector.tap('List', 100, 200);
    detector.tap('List', 100, 200);
    detector.tap('List', 100, 200);
    detector.tap('List', 100, 200);

    expect(rageTaps).toHaveLength(1);
  });

  it('never claims the responder', () => {
    expect(shouldCaptureTap()).toBe(false);
  });
});

describe('freeze monitor', () => {
  it('reports a lag over the threshold with its duration and screen', () => {
    let tick = null as (() => void) | null;
    const onFreeze = jest.fn<(duration: number, screen: string) => void>();
    let now = 0;

    const stop = startFreezeMonitor({
      now: () => now,
      setIntervalImpl: (fn) => {
        tick = fn;
        return 0 as unknown as ReturnType<typeof setInterval>;
      },
      clearIntervalImpl: () => {},
      screen: () => 'List',
      onFreeze,
    });

    now = 1_000;
    tick?.();
    expect(onFreeze).not.toHaveBeenCalled();

    now = 1_000 + FREEZE_THRESHOLD_MS + 500 + 1_000;
    tick?.();
    expect(onFreeze).toHaveBeenCalledWith(FREEZE_THRESHOLD_MS + 500, 'List');

    stop();
  });

  it('stays quiet when every tick is on time', () => {
    let tick = null as (() => void) | null;
    const onFreeze = jest.fn<(duration: number, screen: string) => void>();
    let now = 0;

    startFreezeMonitor({
      now: () => now,
      setIntervalImpl: (fn) => {
        tick = fn;
        return 0 as unknown as ReturnType<typeof setInterval>;
      },
      clearIntervalImpl: () => {},
      onFreeze,
    });

    for (let i = 1; i <= 5; i += 1) {
      now = i * 1_000;
      tick?.();
    }

    expect(onFreeze).not.toHaveBeenCalled();
  });
});
