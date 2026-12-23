/** The launch screen leaves once the first screen is ready, and never hangs. */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

type Gate = typeof import('../src/navigation/launchGate');
let gate: Gate;

beforeEach(() => {
  jest.useFakeTimers();
  jest.isolateModules(() => {
    gate = require('../src/navigation/launchGate') as Gate;
  });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('launch gate', () => {
  it('waits for the first screen', () => {
    const fn = jest.fn();
    gate.whenLaunchSettled(fn, 2000);
    jest.advanceTimersByTime(500);
    expect(fn).not.toHaveBeenCalled();
    gate.launchSettled();
    gate.launchSettled();
    jest.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('opens anyway when no screen reports', () => {
    const fn = jest.fn();
    gate.whenLaunchSettled(fn, 2000);
    jest.advanceTimersByTime(2000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs at once when already settled, and not after being cancelled', () => {
    const cancelled = jest.fn();
    gate.whenLaunchSettled(cancelled, 2000)();
    gate.launchSettled();
    const late = jest.fn();
    gate.whenLaunchSettled(late, 2000);
    expect(late).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
  });
});
