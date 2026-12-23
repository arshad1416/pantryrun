/**
 * Everyone in a family has their own colour, the same on every phone.
 *
 * Run: npx jest __tests__/member-color.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import { byJoinOrder, memberColor } from '../src/utils/memberColor';

const sam = { id: 'z-sam', joinedAt: 20, role: 'owner' as const };
const maya = { id: 'a-maya', joinedAt: 10, role: 'member' as const };
const lee = { id: 'b-lee', joinedAt: 30, role: 'member' as const };

describe('memberColor', () => {
  it('does not depend on the order members arrive in', () => {
    for (const m of [sam, maya, lee]) {
      expect(memberColor(m.id, [sam, maya, lee])).toBe(memberColor(m.id, [lee, maya, sam]));
    }
  });
  it('gives each person their own', () => {
    expect(new Set([sam, maya, lee].map((m) => memberColor(m.id, [maya, lee, sam]))).size).toBe(3);
  });
  it('puts whoever started the family first', () => {
    expect(byJoinOrder([lee, maya, sam]).map((m) => m.id)).toEqual(['z-sam', 'a-maya', 'b-lee']);
  });
});
