/**
 * Crash capture: redaction, global error hook, unhandled rejections, and the
 * session marker that detects an unclean exit between launches.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const mockAppState = {
  currentState: 'active' as string,
  handlers: [] as Array<(state: string) => void>,
  addEventListener: jest.fn((_event: string, fn: (state: string) => void) => {
    mockAppState.handlers.push(fn);
    return { remove: jest.fn() };
  }),
};

const mockTrack = jest.fn(async (_event: Record<string, unknown>) => {});
const mockSnapshot = jest.fn(() => [] as Array<Record<string, unknown>>);
const mockRestore = jest.fn(async () => {});
let consent = true;

jest.mock('react-native', () => ({
  AppState: mockAppState,
  Platform: { OS: 'ios' },
}));

jest.mock('../src/diagnostics', () => ({
  track: (event: Record<string, unknown>) => mockTrack(event),
  snapshot: () => mockSnapshot(),
  getScreen: () => 'List',
  restore: () => mockRestore(),
}));

jest.mock('../src/diagnostics/consent', () => ({
  getDiagnosticsConsent: () => consent,
}));

import {
  SESSION_OPEN_KEY,
  _resetCrashForTests,
  installCrashHandlers,
  redactCrashText,
  reportCrash,
  startCrashCapture,
} from '../src/diagnostics/crash';

function makeStore() {
  const map = new Map<string, string>();
  return {
    map,
    getItemAsync: jest.fn(async (key: string) => map.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      map.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      map.delete(key);
    }),
  };
}

type Store = ReturnType<typeof makeStore>;

async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

let storage: Store;

beforeEach(() => {
  _resetCrashForTests();
  mockTrack.mockClear();
  mockSnapshot.mockClear();
  mockRestore.mockClear();
  mockAppState.handlers.length = 0;
  mockAppState.addEventListener.mockClear();
  mockSnapshot.mockReturnValue([]);
  consent = true;
  storage = makeStore();
});

afterEach(() => {
  _resetCrashForTests();
});

describe('redaction', () => {
  it('strips tokens, bearer headers, emails and long opaque blobs', () => {
    const blob = 'A'.repeat(48);
    const text = redactCrashText(
      `Bearer ${blob} token=supersecret user@example.com familyKey=${blob}`,
      500,
    );

    expect(text).not.toContain('supersecret');
    expect(text).not.toContain('user@example.com');
    expect(text).not.toContain(blob);
    expect(text).toContain('Bearer [REDACTED]');
    expect(text).toContain('token=[REDACTED]');
    expect(text).toContain('[REDACTED_EMAIL]');
  });
});

describe('reportCrash', () => {
  it('sends name, redacted message, stack, fatal flag and breadcrumbs', async () => {
    mockSnapshot.mockReturnValue([{ t: 1, kind: 'screen', screen: 'List' }]);

    await reportCrash('error_boundary', new Error('boom token=abc'), true);

    expect(mockTrack).toHaveBeenCalledTimes(1);
    const event = mockTrack.mock.calls[0][0];
    expect(event).toMatchObject({
      type: 'crash',
      kind: 'error_boundary',
      name: 'Error',
      message: 'boom token=[REDACTED]',
      fatal: true,
      screen: 'List',
      breadcrumbs: [{ t: 1, kind: 'screen', screen: 'List' }],
    });
    expect(String(event.stack)).toContain('Error: boom');
  });

  it('installs the global hook error-handler.ts calls', async () => {
    installCrashHandlers();
    expect(typeof (globalThis as any).__pantryrunReportCrash).toBe('function');

    (globalThis as any).__pantryrunReportCrash('global', new Error('kaboom'), true);
    await settle();

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack.mock.calls[0][0]).toMatchObject({
      type: 'crash',
      kind: 'global',
      fatal: true,
    });
  });

  it('captures unhandled promise rejections', async () => {
    installCrashHandlers();

    (process as unknown as { emit: (event: string, reason: unknown) => void }).emit(
      'unhandledRejection',
      new Error('rejected'),
    );
    await settle();

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack.mock.calls[0][0]).toMatchObject({
      type: 'crash',
      kind: 'unhandled-rejection',
      name: 'Error',
      fatal: true,
    });
  });
});

describe('unclean exit', () => {
  it('reports an unclean-exit crash when the previous session marker remains', async () => {
    storage.map.set(SESSION_OPEN_KEY, '1700');
    const crumbs = [{ t: 1, kind: 'screen', screen: 'Home' }];
    mockSnapshot.mockReturnValue(crumbs);

    await startCrashCapture({ storage, appState: mockAppState });

    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack.mock.calls[0][0]).toMatchObject({
      type: 'crash',
      kind: 'unclean-exit',
      name: 'UncleanExit',
      fatal: true,
      breadcrumbs: crumbs,
    });
    expect(storage.map.has(SESSION_OPEN_KEY)).toBe(true);
  });

  it('writes a marker on a clean launch without reporting a crash', async () => {
    await startCrashCapture({ storage, appState: mockAppState });

    expect(mockTrack).not.toHaveBeenCalled();
    expect(storage.map.get(SESSION_OPEN_KEY)).toBeTruthy();
    expect(mockAppState.handlers).toHaveLength(1);
  });

  it('clears the marker when the app leaves the foreground', async () => {
    await startCrashCapture({ storage, appState: mockAppState });
    expect(storage.map.has(SESSION_OPEN_KEY)).toBe(true);

    mockAppState.handlers[0]('background');
    await settle();

    expect(storage.map.has(SESSION_OPEN_KEY)).toBe(false);
  });

  it('records nothing when diagnostics consent is off', async () => {
    consent = false;
    storage.map.set(SESSION_OPEN_KEY, '1700');

    await startCrashCapture({ storage, appState: mockAppState });

    expect(mockTrack).not.toHaveBeenCalled();
    expect(mockAppState.handlers).toHaveLength(0);
    expect(storage.map.get(SESSION_OPEN_KEY)).toBe('1700');
  });
});
