import * as fs from 'fs';
import * as path from 'path';
import {
  isPlusTestUnlockBuild,
  PLUS_UNLOCKED_FOR_TESTING,
  refreshFamilyScope,
  resolveEntitlement,
  startEntitlementLifecycle,
  useEntitlementStore,
} from '../src/config/entitlements';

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

  it('exposes the testing-period switch as a boolean', () => {
    expect(typeof PLUS_UNLOCKED_FOR_TESTING).toBe('boolean');
  });

  it('stays unlocked through the lifecycle and foreground refresh while testing', async () => {
    if (!PLUS_UNLOCKED_FOR_TESTING) return;
    await resolveEntitlement();
    await startEntitlementLifecycle();
    await refreshFamilyScope();
    expect(useEntitlementStore.getState().isPlus).toBe(true);
  });
});
