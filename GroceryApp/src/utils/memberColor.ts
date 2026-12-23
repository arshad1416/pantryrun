/**
 * One colour per family member, the same on every screen and every phone:
 * by who joined first, so two people never share one until there are more
 * people than colours. Dark enough for a white initial.
 */
import type { FamilyMember } from '../types';

const COLORS = ['#3E7B4F', '#C2410C', '#7E22CE', '#1D4ED8', '#B45309', '#BE185D', '#0F766E'];

type Joined = Pick<FamilyMember, 'id' | 'joinedAt' | 'role'>;

/** Whoever started the family first, then by join date. */
export function byJoinOrder<T extends Joined>(members: T[]): T[] {
  return [...members].sort(
    (a, b) =>
      Number(b.role === 'owner') - Number(a.role === 'owner') ||
      (a.joinedAt ?? 0) - (b.joinedAt ?? 0) ||
      (a.id < b.id ? -1 : 1),
  );
}

export function memberColor(id: string, members: Joined[]): string {
  const at = byJoinOrder(members).findIndex((m) => m.id === id);
  return COLORS[Math.max(at, 0) % COLORS.length];
}
