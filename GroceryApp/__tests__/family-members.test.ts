/**
 * Family members on the Family tab: each phone writes its own record into the
 * E2EE family Yjs doc; the tab resolves who started the family and who joined.
 *
 * Run: npx jest __tests__/family-members.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import * as Y from 'yjs';
import * as fs from 'fs';
import * as path from 'path';
import {
  FAMILY_DOC_ID,
  MEMBERS_MAP_KEY,
  buildSelfRecord,
  recordNeedsWrite,
  resolveFamilyView,
  sanitizeDisplayName,
} from '../src/identity/familyMembersModel';
import type { FamilyMember } from '../src/types';

const FAMILY = 'fam-1';

function rec(overrides: Partial<FamilyMember> & { id: string }): FamilyMember {
  return {
    ...buildSelfRecord({
      deviceId: overrides.id,
      familyId: FAMILY,
      displayName: overrides.id,
      nameIsSet: true,
      joinedAt: 1000,
      now: 5000,
    }),
    ...overrides,
  };
}

describe('sanitizeDisplayName', () => {
  it('trims, collapses whitespace and caps the length', () => {
    expect(sanitizeDisplayName('  Larissa   K ')).toBe('Larissa K');
    expect(sanitizeDisplayName('x'.repeat(60))).toHaveLength(40);
  });
  it('returns null for empty or non-strings', () => {
    expect(sanitizeDisplayName('   ')).toBeNull();
    expect(sanitizeDisplayName(undefined)).toBeNull();
    expect(sanitizeDisplayName(42)).toBeNull();
  });
});

describe('buildSelfRecord', () => {
  it('omits undefined optional fields (Yjs cannot hold undefined)', () => {
    const r = buildSelfRecord({ deviceId: 'd', familyId: FAMILY, displayName: 'A', nameIsSet: false, joinedAt: 1, now: 2 });
    expect('role' in r).toBe(false);
    expect('invitedBy' in r).toBe(false);
    expect('signingKey' in r).toBe(false);
    expect(r.id).toBe('d');
    expect(r.isDeleted).toBe(false);
  });
});

describe('recordNeedsWrite', () => {
  it('ignores timestamp-only changes', () => {
    const a = rec({ id: 'a' });
    expect(recordNeedsWrite(a, { ...a, updatedAt: 9, lastSeenAt: 9 })).toBe(false);
  });
  it('detects a name change, a new field, or a missing record', () => {
    const a = rec({ id: 'a' });
    expect(recordNeedsWrite(a, { ...a, displayName: 'New' })).toBe(true);
    expect(recordNeedsWrite(a, { ...a, invitedBy: 'k' })).toBe(true);
    expect(recordNeedsWrite(null, a)).toBe(true);
  });
});

describe('resolveFamilyView', () => {
  const arshad = rec({ id: 'arshad', displayName: 'Arshad', signingKey: 'ka', joinedAt: 100 });
  const larissa = rec({ id: 'larissa', displayName: 'Larissa', invitedBy: 'ka', role: 'member', joinedAt: 200 });

  it("owner's phone: lists the joiner and knows it owns the family", () => {
    const v = resolveFamilyView([larissa, arshad], 'arshad', FAMILY);
    expect(v.iAmOwner).toBe(true);
    expect(v.owner?.id).toBe('arshad');
    expect(v.others.map((m) => m.id)).toEqual(['larissa']);
  });

  it("joiner's phone: knows whose family it is in and lists everyone, owner first", () => {
    const v = resolveFamilyView([larissa, arshad], 'larissa', FAMILY);
    expect(v.iAmOwner).toBe(false);
    expect(v.owner?.displayName).toBe('Arshad');
    expect(v.all.map((m) => m.id)).toEqual(['arshad', 'larissa']);
  });

  it('prefers the inviter who did not join through someone else', () => {
    const third = rec({ id: 'sam', invitedBy: 'kl', joinedAt: 300 });
    const larissaInviter = { ...larissa, signingKey: 'kl' };
    const v = resolveFamilyView([third, larissaInviter, arshad], 'sam', FAMILY);
    expect(v.owner?.id).toBe('arshad');
  });

  it('falls back to role, then to the longest-standing member', () => {
    const a = rec({ id: 'a', joinedAt: 500, role: 'owner' });
    const b = rec({ id: 'b', joinedAt: 100 });
    expect(resolveFamilyView([a, b], 'b', FAMILY).owner?.id).toBe('a');
    const c = rec({ id: 'c', joinedAt: 500 });
    expect(resolveFamilyView([c, b], 'c', FAMILY).owner?.id).toBe('b');
  });

  it('drops deleted records and records from another family', () => {
    const gone = rec({ id: 'gone', isDeleted: true });
    const stale = rec({ id: 'stale', familyId: 'old-family' });
    const v = resolveFamilyView([arshad, gone, stale], 'arshad', FAMILY);
    expect(v.others).toHaveLength(0);
    expect(v.iAmOwner).toBe(true);
  });

  it('ignores junk entries', () => {
    const v = resolveFamilyView([null, 5, { nope: true }, arshad], 'arshad', FAMILY);
    expect(v.all.map((m) => m.id)).toEqual(['arshad']);
  });
});

describe('records sync between two phones through the family doc', () => {
  it('each phone sees the other after exchanging Yjs updates', () => {
    const phoneA = new Y.Doc();
    const phoneB = new Y.Doc();
    phoneA.getMap(MEMBERS_MAP_KEY).set('arshad', rec({ id: 'arshad', displayName: 'Arshad', signingKey: 'ka' }));
    phoneB.getMap(MEMBERS_MAP_KEY).set('larissa', rec({ id: 'larissa', displayName: 'Larissa', invitedBy: 'ka' }));

    Y.applyUpdate(phoneB, Y.encodeStateAsUpdate(phoneA), 'remote');
    Y.applyUpdate(phoneA, Y.encodeStateAsUpdate(phoneB), 'remote');

    for (const [doc, self] of [[phoneA, 'arshad'], [phoneB, 'larissa']] as const) {
      const members = Object.values(doc.getMap(MEMBERS_MAP_KEY).toJSON());
      const v = resolveFamilyView(members, self, FAMILY);
      expect(v.all.map((m) => m.displayName)).toEqual(['Arshad', 'Larissa']);
      expect(v.owner?.id).toBe('arshad');
    }
    expect(FAMILY_DOC_ID).toBe('__family__');
  });
});

describe('wiring (static checks)', () => {
  const APP_ROOT = path.resolve(__dirname, '..');
  const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

  it('the joiner records whose invite it accepted', () => {
    expect(read('src/identity/family.ts')).toContain('invitedBy: inviteToken.deviceId');
  });

  it('app start and a successful join announce this phone', () => {
    expect(read('App.tsx')).toContain('refreshFamilyMembers');
    expect(read('src/screens/PairingScreen.tsx')).toContain('refreshFamilyMembers');
  });

  it('the Family tab asks for a name and says whose family this is', () => {
    const src = read('src/screens/FamilyScreen.tsx');
    expect(src).toContain('What should your family call you?');
    expect(src).toContain("'s family");
    expect(src).toContain('resolveFamilyView');
    expect(src).not.toContain('This phone is set up. No one else has joined yet');
  });

  it('records go only into the E2EE family doc, never to the relay in clear', () => {
    const src = read('src/identity/familyMembers.ts');
    expect(src).not.toMatch(/fetch\(/);
    expect(src).toContain("registerList(FAMILY_DOC_ID)");
  });
});

describe('publishing this phone', () => {
  it('registers the family document before writing to it, or the write is never sent', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/identity/familyMembers.ts'), 'utf8');
    const publish = src.slice(src.indexOf('export async function publishSelf'));
    expect(publish.indexOf('await registerFamilyDoc()')).toBeGreaterThan(-1);
    expect(publish.indexOf('await registerFamilyDoc()')).toBeLessThan(publish.indexOf('doc.transact'));
  });
});
