import * as fs from 'fs';
import * as path from 'path';
import {
  isPlusTestUnlockBuild,
  refreshFamilyScope,
  resolveEntitlement,
  startEntitlementLifecycle,
  useEntitlementStore,
} from '../src/config/entitlements';
import { PLUS_EARLY_ACCESS_PROMISE, PLUS_FREE_EARLY_ACCESS } from '../src/config/earlyAccess';

const mockInitConnection = jest.fn();
jest.mock('react-native-iap', () => ({ initConnection: mockInitConnection }));

const eas = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eas.json'), 'utf8'));

describe('Plus test unlock', () => {
  it('is on only when EXPO_PUBLIC_PLUS_TEST_UNLOCK is exactly "1"', () => {
    expect(isPlusTestUnlockBuild({ EXPO_PUBLIC_PLUS_TEST_UNLOCK: '1' })).toBe(true);
    expect(isPlusTestUnlockBuild({ EXPO_PUBLIC_PLUS_TEST_UNLOCK: 'true' })).toBe(false);
    expect(isPlusTestUnlockBuild({})).toBe(false);
  });

  it('is set by the preview profile only, never production', () => {
    expect(eas.build.preview.env?.EXPO_PUBLIC_PLUS_TEST_UNLOCK).toBe('1');
    expect(eas.build.production.env?.EXPO_PUBLIC_PLUS_TEST_UNLOCK).toBeUndefined();
    expect(eas.build['ios-validation'].env?.EXPO_PUBLIC_PLUS_TEST_UNLOCK).toBeUndefined();
  });

  it('is not set by the OTA workflow', () => {
    const wf = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'ota-preview.yml'), 'utf8');
    expect(wf).not.toContain('EXPO_PUBLIC_PLUS_TEST_UNLOCK');
  });

  it('is free for everyone at launch, with a promise about charging later', () => {
    expect(PLUS_FREE_EARLY_ACCESS).toBe(true);
    expect(PLUS_EARLY_ACCESS_PROMISE).toMatch(/never be charged unless you choose/);
  });

  it('stays unlocked through the lifecycle and foreground refresh, without contacting the store', async () => {
    await resolveEntitlement();
    await startEntitlementLifecycle();
    await refreshFamilyScope();
    expect(useEntitlementStore.getState().isPlus).toBe(true);
    expect(mockInitConnection).not.toHaveBeenCalled();
  });
});
