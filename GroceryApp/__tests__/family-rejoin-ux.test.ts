/**
 * What the person is told after a restore, and where the rejoin is wired in.
 *
 * Run: npx jest __tests__/family-rejoin-ux.test.ts
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import type { RejoinOutcome } from '../src/identity/familyRejoin';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

const ALL: RejoinOutcome[] = [
  'rejoined',
  'already-connected',
  'not-synced',
  'family-unknown',
  'pending-unreachable',
  'pending-refused',
];

describe('restoreOutcomeCopy', () => {
  const { restoreOutcomeCopy } = jest.requireActual<typeof import('../src/identity/postRecovery')>(
    '../src/identity/postRecovery',
  );

  it('says "Your lists are back" only when the phone really rejoined', () => {
    for (const context of ['welcome', 'recovery'] as const) {
      for (const outcome of ALL) {
        const { title } = restoreOutcomeCopy(outcome, context);
        expect(title === 'Your lists are back').toBe(outcome === 'rejoined');
      }
    }
  });

  it('keeps today\'s wording when the device was already in its family', () => {
    expect(restoreOutcomeCopy('already-connected', 'welcome').title).toBe('Welcome back');
    expect(restoreOutcomeCopy('already-connected', 'recovery')).toEqual({
      title: 'Recovery Successful',
      message: 'Your family key has been recovered. You can now access your shared lists.',
    });
  });

  it('pending outcomes promise a retry and suggest an invite; nothing uses jargon', () => {
    for (const outcome of ['pending-unreachable', 'pending-refused'] as const) {
      const { title, message } = restoreOutcomeCopy(outcome, 'welcome');
      expect(title).toBe('Your family key is back');
      expect(message).toMatch(/try again the next time you open it/);
      expect(message).toMatch(/ask a family member to invite you/);
    }
    expect(restoreOutcomeCopy('family-unknown', 'recovery').message).toMatch(/ask a family member to invite you/);
    expect(restoreOutcomeCopy('not-synced', 'welcome').message).toMatch(/only on your old phone/);
    for (const context of ['welcome', 'recovery'] as const) {
      for (const outcome of ALL) {
        const { title, message } = restoreOutcomeCopy(outcome, context);
        expect(`${title} ${message}`).not.toMatch(/relay|token|enrol|derive|seed/i);
      }
    }
  });
});

describe('rejoinAfterRecovery', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('passes the matching backup\'s familyId and server through', async () => {
    const rejoin = jest.fn(async (_: unknown) => 'rejoined' as RejoinOutcome);
    jest.doMock('../src/identity/keyBackup', () => ({
      findBackupForPhrase: async () => ({ v: 1, phrase: 'p', familyId: 'fam-9', savedAt: 1, server: 'https://s.test' }),
    }));
    jest.doMock('../src/identity/familyRejoin', () => ({ rejoinRecoveredFamily: rejoin }));
    const { rejoinAfterRecovery } = await import('../src/identity/postRecovery');
    expect(await rejoinAfterRecovery('p')).toBe('rejoined');
    expect(rejoin).toHaveBeenCalledWith({ phrase: 'p', familyId: 'fam-9', server: 'https://s.test' });
  });

  it('no matching backup → family unknown to the rejoin; a throw never escapes', async () => {
    const rejoin = jest.fn(async (i: any) => (i.familyId ? 'rejoined' : 'family-unknown') as RejoinOutcome);
    jest.doMock('../src/identity/keyBackup', () => ({ findBackupForPhrase: async () => null }));
    jest.doMock('../src/identity/familyRejoin', () => ({ rejoinRecoveredFamily: rejoin }));
    const { rejoinAfterRecovery } = await import('../src/identity/postRecovery');
    expect(await rejoinAfterRecovery('p')).toBe('family-unknown');
    expect(rejoin).toHaveBeenCalledWith({ phrase: 'p', familyId: null, server: null });

    jest.resetModules();
    jest.doMock('../src/identity/keyBackup', () => ({ findBackupForPhrase: async () => null }));
    jest.doMock('../src/identity/familyRejoin', () => ({
      rejoinRecoveredFamily: async () => {
        throw new Error('boom');
      },
    }));
    const again = await import('../src/identity/postRecovery');
    expect(await again.rejoinAfterRecovery('p')).toBe('family-unknown');
  });
});

describe('wiring (source scan)', () => {
  it('Welcome restore rejoins before the shared post-recovery steps', () => {
    const helper = read('src/screens/accountBackupRestore.ts');
    const body = helper.slice(helper.indexOf('export async function restoreFromAccountBackup'));
    const rejoinAt = body.indexOf('await rejoinAfterRecovery(phrase)');
    expect(rejoinAt).toBeGreaterThan(-1);
    expect(body.indexOf('afterFamilyKeyRecovered()')).toBeGreaterThan(rejoinAt);
    const welcome = read('src/screens/WelcomeScreen.tsx');
    expect(welcome).toContain("restoreOutcomeCopy(outcome, 'welcome')");
  });

  it('typed words rejoin (when the family is known) before the post-recovery steps', () => {
    const screen = read('src/screens/RecoveryScreen.tsx');
    const handler = screen.slice(screen.indexOf('const handleRecover'), screen.indexOf('const handleConfirmed'));
    const rejoinAt = handler.indexOf('await rejoinAfterRecovery(trimmed)');
    expect(rejoinAt).toBeGreaterThan(-1);
    expect(handler.indexOf('afterFamilyKeyRecovered()')).toBeGreaterThan(rejoinAt);
    expect(handler).toContain("restoreOutcomeCopy(outcome, 'recovery')");
  });

  it('launch retries a pending rejoin and member devices register the recovery key', () => {
    const src = read('src/sync/bootstrap.ts');
    expect(src).toContain('retryPendingRejoin()');
    expect(src).toContain('ensureRecoveryAuthRegistered()');
  });

  it('Leave Family and Delete All Data clear the rejoin bookkeeping via clearRelayCredentials', () => {
    const enroll = read('src/identity/enroll.ts');
    const fn = enroll.slice(enroll.indexOf('export async function clearRelayCredentials'));
    expect(fn.slice(0, 800)).toContain('await clearPendingRejoin()');
    expect(fn.slice(0, 800)).toContain('await clearRecoveryAuthRecord()');
    expect(read('src/services/dataWipe.ts')).toContain('clearRelayCredentials()');
  });
});
