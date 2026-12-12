/**
 * Diagnostics core: consent gate, breadcrumb ring buffer, durable queue
 * batching/backoff, and immediate crash delivery.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const mockStore: { diagnosticsConsent?: boolean } = {};

jest.mock('../src/config/settings', () => ({
  getSettings: jest.fn(() => mockStore),
  updateSettings: jest.fn(async (partial: Record<string, unknown>) => {
    Object.assign(mockStore, partial);
    return mockStore;
  }),
}));

import { getDiagnosticsConsent } from '../src/diagnostics/consent';
import { track } from '../src/diagnostics';
import {
  addBreadcrumb,
  snapshot,
  _resetBreadcrumbsForTests,
} from '../src/diagnostics/breadcrumbs';
import {
  BATCH_SIZE,
  MAX_QUEUE_ITEMS,
  MAX_RETRY_DELAY_MS,
  _resetQueueForTests,
  configureQueue,
  enqueueDiagnostics,
  flush,
  queueSize,
  queueSnapshot,
  retryAttempts,
  retryDelayMs,
  stop,
} from '../src/diagnostics/queue';
import type { DiagnosticsEvent } from '../src/diagnostics/queue';

let clock = 1_000;
let sendOk = true;
let batches: DiagnosticsEvent[][] = [];

type SendEvents = (events: DiagnosticsEvent[]) => Promise<boolean>;
type SendFeedback = (payload: {
  message: string;
  category?: string;
  [key: string]: unknown;
}) => Promise<boolean>;

const sendDiagnostics = jest.fn<SendEvents>();
const sendFeedback = jest.fn<SendFeedback>();

beforeEach(async () => {
  // Queue mechanics assume the user has opted in; the consent test opts out.
  mockStore.diagnosticsConsent = true;
  delete process.env.EXPO_PUBLIC_TESTER_BUILD;

  await _resetQueueForTests();
  _resetBreadcrumbsForTests();

  batches = [];
  sendOk = true;
  clock = 1_000;

  sendDiagnostics.mockReset();
  sendFeedback.mockReset();
  sendDiagnostics.mockImplementation(async (events) => {
    batches.push(events);
    return sendOk;
  });
  sendFeedback.mockImplementation(async () => sendOk);

  configureQueue({ sendDiagnostics, sendFeedback, now: () => clock });
  jest.useFakeTimers();
});

afterEach(() => {
  stop();
  jest.useRealTimers();
});

describe('consent gate', () => {
  it('records nothing when diagnostics consent is off', async () => {
    delete mockStore.diagnosticsConsent;
    expect(getDiagnosticsConsent()).toBe(false);

    await track({ type: 'flow', screen: 'Home' });
    await enqueueDiagnostics([{ type: 'flow', screen: 'Home' }]);

    expect(queueSize()).toBe(0);
    expect(sendDiagnostics).not.toHaveBeenCalled();
  });
});

describe('breadcrumb ring buffer', () => {
  it('keeps only the last 50 entries, dropping the oldest', () => {
    for (let i = 0; i < 60; i += 1) {
      addBreadcrumb('press', `Screen${i}`, `control.${i}`, i);
    }

    const crumbs = snapshot();
    expect(crumbs).toHaveLength(50);
    expect(crumbs[0].screen).toBe('Screen10');
    expect(crumbs[49].screen).toBe('Screen59');
  });
});

describe('delivery queue', () => {
  it('caps the queue at 500 items, dropping the oldest', async () => {
    sendOk = false;
    const events: DiagnosticsEvent[] = Array.from(
      { length: MAX_QUEUE_ITEMS + 10 },
      (_, i) => ({ type: 'flow', screen: `Screen${i}` }),
    );

    await enqueueDiagnostics(events);

    expect(queueSize()).toBe(MAX_QUEUE_ITEMS);
    const first = queueSnapshot()[0];
    expect(first.kind).toBe('event');
    if (first.kind === 'event') {
      expect(first.event.screen).toBe('Screen10');
    }
  });

  it('retries a failed flush with exponential backoff', async () => {
    sendOk = false;
    await enqueueDiagnostics([{ type: 'flow', screen: 'Home' }]);
    expect(sendDiagnostics).not.toHaveBeenCalled();

    await flush();
    expect(retryAttempts()).toBe(1);

    await flush();
    expect(retryAttempts()).toBe(2);
    expect(retryDelayMs(2)).toBeGreaterThan(retryDelayMs(1));
    expect(retryDelayMs(20)).toBeLessThanOrEqual(MAX_RETRY_DELAY_MS);
  });

  it('keeps a crash on disk when the relay is unavailable', async () => {
    sendOk = false;

    await enqueueDiagnostics([{ type: 'crash', name: 'TypeError', screen: 'Home' }]);

    expect(queueSize()).toBe(1);
    expect(retryAttempts()).toBe(1);
  });

  it('flushes a crash immediately without waiting for the batch timer', async () => {
    await enqueueDiagnostics([{ type: 'crash', name: 'TypeError', screen: 'Home' }]);

    expect(sendDiagnostics).toHaveBeenCalledTimes(1);
    expect(batches[0]).toHaveLength(1);
    expect(batches[0][0]).toMatchObject({ type: 'crash', name: 'TypeError' });
    expect(queueSize()).toBe(0);
  });

  it('flushes once 50 events are queued', async () => {
    const events: DiagnosticsEvent[] = Array.from({ length: BATCH_SIZE }, () => ({
      type: 'interaction',
      kind: 'rage-tap',
      screen: 'List',
    }));

    await enqueueDiagnostics(events);

    expect(sendDiagnostics).toHaveBeenCalledTimes(1);
    expect(queueSize()).toBe(0);
  });
});
