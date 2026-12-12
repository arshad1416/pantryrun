import { describe, expect, it, jest } from '@jest/globals';

jest.mock('react', () => ({
  useCallback: (fn: unknown) => fn,
}));
jest.mock('../src/diagnostics/index', () => ({
  track: jest.fn(),
  getScreen: () => 'List',
}));

import {
  PRESS_SLOW_MS,
  reportPressError,
  useTrackedPress,
  wrapTrackedPress,
} from '../src/diagnostics/useTrackedPress';

function harness() {
  const events: Array<Record<string, unknown>> = [];
  let timer: (() => void) | null = null as (() => void) | null;
  const cleared = jest.fn();
  return {
    events,
    fireTimer: () => timer?.(),
    cleared,
    deps: {
      track: (event: Record<string, unknown>) => {
        events.push(event);
      },
      screen: () => 'List',
      setTimeoutImpl: (fn: () => void) => {
        timer = fn;
        return 1;
      },
      clearTimeoutImpl: cleared,
    } as never,
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('tracked press', () => {
  it('logs one flow event per press and passes args and result through', () => {
    const h = harness();
    const wrapped = wrapTrackedPress('list.addItem', (a: number, b: number) => a + b, h.deps);
    expect(wrapped(2, 3)).toBe(5);
    expect(wrapped(1, 1)).toBe(2);
    expect(h.events).toEqual([
      { type: 'flow', kind: 'press', control: 'list.addItem', screen: 'List' },
      { type: 'flow', kind: 'press', control: 'list.addItem', screen: 'List' },
    ]);
  });

  it('records press-error with the error name only, then rethrows', () => {
    const h = harness();
    const boom = new TypeError('secret milk');
    const wrapped = wrapTrackedPress('list.checkItem', () => {
      throw boom;
    }, h.deps);
    expect(() => wrapped()).toThrow(boom);
    const err = h.events.find((e) => e.kind === 'press-error');
    expect(err).toEqual({
      type: 'interaction',
      kind: 'press-error',
      control: 'list.checkItem',
      screen: 'List',
      name: 'TypeError',
    });
    expect(JSON.stringify(h.events)).not.toContain('milk');
  });

  it('records press-error for a rejected promise and keeps it rejecting', async () => {
    const h = harness();
    const wrapped = wrapTrackedPress('itemEdit.save', () => Promise.reject(new RangeError('x')), h.deps);
    await expect(wrapped()).rejects.toThrow('x');
    await flush();
    expect(h.events.filter((e) => e.kind === 'press-error')).toHaveLength(1);
    expect(h.cleared).toHaveBeenCalled();
  });

  it('records press-slow when a promise is still pending after 3 s', async () => {
    const h = harness();
    let resolve: () => void = () => {};
    const wrapped = wrapTrackedPress(
      'list.refresh',
      () => new Promise<void>((r) => { resolve = r; }),
      h.deps,
    );
    const pending = wrapped();
    h.fireTimer();
    expect(h.events).toContainEqual({
      type: 'interaction',
      kind: 'press-slow',
      control: 'list.refresh',
      screen: 'List',
      duration: PRESS_SLOW_MS,
    });
    resolve();
    await pending;
  });

  it('stays quiet for a fast promise', async () => {
    const h = harness();
    await wrapTrackedPress('list.refresh', async () => 1, h.deps)();
    await flush();
    expect(h.events.map((e) => e.kind)).toEqual(['press']);
    expect(h.cleared).toHaveBeenCalled();
  });

  it('never lets a failing track affect the press', () => {
    const wrapped = wrapTrackedPress('a', () => 7, {
      track: () => {
        throw new Error('down');
      },
      screen: () => 'List',
    } as never);
    expect(wrapped()).toBe(7);
  });

  it('reportPressError records only the name', () => {
    const h = harness();
    reportPressError('list.addItem', new Error('milk'), h.deps);
    expect(h.events).toEqual([
      { type: 'interaction', kind: 'press-error', control: 'list.addItem', screen: 'List', name: 'Error' },
    ]);
  });

  it('useTrackedPress returns a wrapped handler', () => {
    const handler = jest.fn(() => 'ok');
    const wrapped = useTrackedPress('x', handler);
    expect(wrapped()).toBe('ok');
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
