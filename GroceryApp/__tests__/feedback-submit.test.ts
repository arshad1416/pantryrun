/**
 * Feedback submission: payload shape, validation, screenshot compression and
 * offline queueing. The relay's validateFeedback fields are the contract.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const mockSettings: { diagnosticsConsent?: boolean } = {};

jest.mock('../src/config/settings', () => ({
  getSettings: jest.fn(() => mockSettings),
  updateSettings: jest.fn(async (partial: Record<string, unknown>) => {
    Object.assign(mockSettings, partial);
    return mockSettings;
  }),
}));

const mockManipulateAsync = jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args: unknown[]) => mockManipulateAsync(...args),
  SaveFormat: { JPEG: 'jpeg' },
}));

import {
  submitFeedback,
  type FeedbackAppInfo,
  type FeedbackCategory,
} from '../src/feedback/submitFeedback';
import {
  _resetQueueForTests,
  configureQueue,
  queueSize,
  stop,
} from '../src/diagnostics/queue';
import type { FeedbackReport } from '../src/diagnostics/queue';

const appInfo: FeedbackAppInfo = {
  appVersion: '1.2.3',
  buildNumber: '45',
  runtimeVersion: '1.0.0',
  platform: 'android',
};

function collector(): {
  calls: FeedbackReport[];
  enqueue: (payload: FeedbackReport) => Promise<void>;
} {
  const calls: FeedbackReport[] = [];
  return {
    calls,
    enqueue: async (payload) => {
      calls.push(payload);
    },
  };
}

beforeEach(async () => {
  await _resetQueueForTests();
  configureQueue({
    sendFeedback: async () => false,
    sendDiagnostics: async () => false,
    now: () => 1_000,
  });
  mockManipulateAsync.mockReset();
  mockManipulateAsync.mockResolvedValue({ base64: 'L2Jhc2U2NA==' });
});

afterEach(() => {
  stop();
});

describe('submitFeedback payload', () => {
  it('trims the message and attaches app metadata, screen and breadcrumbs', async () => {
    const { calls, enqueue } = collector();
    const breadcrumbs = [{ t: 1, kind: 'screen', screen: 'Home' }];

    const result = await submitFeedback(
      { message: '  The list would not reload  ', category: 'bug' },
      { enqueue, appInfo, breadcrumbs, screen: 'Home', testerBuild: true },
    );

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      message: 'The list would not reload',
      category: 'bug',
      appVersion: '1.2.3',
      buildNumber: '45',
      runtimeVersion: '1.0.0',
      platform: 'android',
      testerBuild: true,
      screen: 'Home',
    });
    expect(calls[0].breadcrumbs).toEqual(breadcrumbs);
    expect(calls[0].screenshot).toBeUndefined();
  });

  it('rejects an empty message without queueing', async () => {
    const { calls, enqueue } = collector();
    const result = await submitFeedback(
      { message: '   ', category: 'bug' },
      { enqueue, appInfo },
    );

    expect(result).toEqual({ ok: false, payload: null });
    expect(calls).toHaveLength(0);
  });

  it('rejects an unknown category', async () => {
    const { calls, enqueue } = collector();
    const result = await submitFeedback(
      { message: 'hello', category: 'other' as FeedbackCategory },
      { enqueue, appInfo },
    );

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('rejects a message over the 4000 character relay limit', async () => {
    const { calls, enqueue } = collector();
    const result = await submitFeedback(
      { message: 'a'.repeat(4001), category: 'idea' },
      { enqueue, appInfo },
    );

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('screenshot handling', () => {
  it('resizes to 1080 px wide as a quality 0.6 JPEG and sends the base64', async () => {
    const { calls, enqueue } = collector();

    await submitFeedback(
      { message: 'A screenshot helps', category: 'confusing', screenshotUri: 'file://shot.jpg' },
      { enqueue, appInfo },
    );

    expect(mockManipulateAsync).toHaveBeenCalledWith(
      'file://shot.jpg',
      [{ resize: { width: 1080 } }],
      { compress: 0.6, format: 'jpeg', base64: true },
    );
    expect(calls[0].screenshot).toBe('L2Jhc2U2NA==');
  });

  it('sends no screenshot when the include switch is off', async () => {
    const { calls, enqueue } = collector();

    await submitFeedback(
      {
        message: 'No picture',
        category: 'idea',
        screenshotUri: 'file://shot.jpg',
        includeScreenshot: false,
      },
      { enqueue, appInfo },
    );

    expect(mockManipulateAsync).not.toHaveBeenCalled();
    expect(calls[0].screenshot).toBeUndefined();
  });

  it('still sends the report when the screenshot cannot be prepared', async () => {
    mockManipulateAsync.mockRejectedValue(new Error('manipulator unavailable'));
    const { calls, enqueue } = collector();

    const result = await submitFeedback(
      { message: 'No picture but still useful', category: 'bug', screenshotUri: 'file://shot.jpg' },
      { enqueue, appInfo },
    );

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].screenshot).toBeUndefined();
  });
});

describe('offline queueing', () => {
  it('keeps the report on disk when the relay is unreachable', async () => {
    const result = await submitFeedback(
      { message: 'Queued while offline', category: 'idea' },
      { appInfo },
    );

    expect(result.ok).toBe(true);
    expect(queueSize()).toBe(1);
  });
});
