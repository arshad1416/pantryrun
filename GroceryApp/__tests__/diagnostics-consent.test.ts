/**
 * Diagnostics consent + tester-build flag.
 *
 * The settings store is mocked so these tests stay synchronous: consent is
 * read from (and written to) the app's existing settings storage in production.
 */

const mockStore: {
  diagnosticsConsent?: boolean;
  testerNoticeSeen?: boolean;
} = {};

jest.mock('../src/config/settings', () => ({
  getSettings: jest.fn(() => mockStore),
  updateSettings: jest.fn(async (partial: Record<string, unknown>) => {
    Object.assign(mockStore, partial);
    return mockStore;
  }),
}));

import {
  getDiagnosticsConsent,
  hasSeenTesterNotice,
  isTesterBuild,
  markTesterNoticeSeen,
  setDiagnosticsConsent,
  subscribe,
} from '../src/diagnostics/consent';

const ORIGINAL_TESTER_FLAG = process.env.EXPO_PUBLIC_TESTER_BUILD;

beforeEach(() => {
  delete mockStore.diagnosticsConsent;
  delete mockStore.testerNoticeSeen;
  if (ORIGINAL_TESTER_FLAG === undefined) {
    delete process.env.EXPO_PUBLIC_TESTER_BUILD;
  } else {
    process.env.EXPO_PUBLIC_TESTER_BUILD = ORIGINAL_TESTER_FLAG;
  }
});

afterAll(() => {
  if (ORIGINAL_TESTER_FLAG === undefined) {
    delete process.env.EXPO_PUBLIC_TESTER_BUILD;
  } else {
    process.env.EXPO_PUBLIC_TESTER_BUILD = ORIGINAL_TESTER_FLAG;
  }
});

describe('isTesterBuild', () => {
  test('false when the flag is unset', () => {
    delete process.env.EXPO_PUBLIC_TESTER_BUILD;
    expect(isTesterBuild()).toBe(false);
  });

  test('true only for the literal "1"', () => {
    process.env.EXPO_PUBLIC_TESTER_BUILD = '1';
    expect(isTesterBuild()).toBe(true);
    process.env.EXPO_PUBLIC_TESTER_BUILD = 'true';
    expect(isTesterBuild()).toBe(false);
  });
});

describe('diagnostics consent default', () => {
  test('off by default in a store build', () => {
    delete process.env.EXPO_PUBLIC_TESTER_BUILD;
    expect(getDiagnosticsConsent()).toBe(false);
  });

  test('on by default in a tester build', () => {
    process.env.EXPO_PUBLIC_TESTER_BUILD = '1';
    expect(getDiagnosticsConsent()).toBe(true);
  });

  test('a stored opt-out wins over the tester-build default', () => {
    process.env.EXPO_PUBLIC_TESTER_BUILD = '1';
    mockStore.diagnosticsConsent = false;
    expect(getDiagnosticsConsent()).toBe(false);
  });

  test('a stored opt-in wins over the store-build default', () => {
    delete process.env.EXPO_PUBLIC_TESTER_BUILD;
    mockStore.diagnosticsConsent = true;
    expect(getDiagnosticsConsent()).toBe(true);
  });
});

describe('setDiagnosticsConsent', () => {
  test('persists to settings and notifies subscribers', async () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribe((enabled) => seen.push(enabled));

    await setDiagnosticsConsent(false);
    expect(mockStore.diagnosticsConsent).toBe(false);
    expect(getDiagnosticsConsent()).toBe(false);
    expect(seen).toEqual([false]);

    unsubscribe();
    await setDiagnosticsConsent(true);
    expect(mockStore.diagnosticsConsent).toBe(true);
    expect(getDiagnosticsConsent()).toBe(true);
    // Unsubscribed listener is not called again.
    expect(seen).toEqual([false]);
  });
});

describe('tester notice marker', () => {
  test('is unseen until marked, then persists', async () => {
    expect(hasSeenTesterNotice()).toBe(false);
    await markTesterNoticeSeen();
    expect(mockStore.testerNoticeSeen).toBe(true);
    expect(hasSeenTesterNotice()).toBe(true);
  });
});
