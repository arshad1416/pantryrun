/**
 * Family member records — pure helpers (no React Native imports).
 *
 * Every phone writes one record about itself into the end-to-end encrypted
 * family Yjs document ('__family__', map 'members'), keyed by its device id.
 * The relay only ever sees ciphertext, so names never leave the family.
 * These helpers build that record and turn the map into what the Family tab
 * shows: who started the family, who joined, and which one is this phone.
 */

import type { FamilyMember } from '../types';

export const FAMILY_DOC_ID = '__family__';
export const MEMBERS_MAP_KEY = 'members';
export const FALLBACK_MEMBER_NAME = 'Family member';
const MAX_NAME_LENGTH = 40;

/** Trim and collapse whitespace; null when nothing is left. */
export function sanitizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim();
  return name.length > 0 ? name : null;
}

export interface SelfRecordInput {
  deviceId: string;
  familyId: string;
  displayName: string;
  nameIsSet: boolean;
  role?: 'owner' | 'member';
  signingKey?: string;
  invitedBy?: string;
  joinedAt: number;
  now: number;
}

export function buildSelfRecord(input: SelfRecordInput): FamilyMember {
  const record: FamilyMember = {
    id: input.deviceId,
    familyId: input.familyId,
    displayName: input.displayName,
    nameIsSet: input.nameIsSet,
    isActive: true,
    isDeleted: false,
    deletedAt: null,
    version: 1,
    syncStatus: 'synced',
    joinedAt: input.joinedAt,
    updatedAt: input.now,
    lastSeenAt: input.now,
  };
  // Yjs cannot hold `undefined`, so optional fields are left out instead.
  if (input.role) record.role = input.role;
  if (input.signingKey) record.signingKey = input.signingKey;
  if (input.invitedBy) record.invitedBy = input.invitedBy;
  return record;
}

const VOLATILE_FIELDS = new Set(['updatedAt', 'lastSeenAt', 'version', 'syncStatus']);

/** Whether `next` says anything `existing` does not (ignoring timestamps). */
export function recordNeedsWrite(existing: Partial<FamilyMember> | null | undefined, next: FamilyMember): boolean {
  if (!existing) return true;
  const a = existing as Record<string, unknown>;
  const b = next as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (VOLATILE_FIELDS.has(key)) continue;
    if (a[key] !== b[key]) return true;
  }
  return false;
}

export interface FamilyView {
  self: FamilyMember | null;
  /** Everyone except this phone, earliest joiner first. */
  others: FamilyMember[];
  /** Everyone, owner first, then by join time. */
  all: FamilyMember[];
  owner: FamilyMember | null;
  iAmOwner: boolean;
}

function isUsable(m: unknown): m is FamilyMember {
  return !!m && typeof m === 'object' && typeof (m as FamilyMember).id === 'string';
}

/**
 * Who is in the family, from this phone's point of view.
 *
 * The owner is, in order: the person whose invite someone accepted (a
 * joiner's invitedBy matches their signingKey); a record that calls itself
 * the owner; otherwise whoever has been in the family longest.
 */
export function resolveFamilyView(members: unknown[], selfId: string | null, familyId: string | null): FamilyView {
  const current = members
    .filter(isUsable)
    .filter((m) => !m.isDeleted)
    .filter((m) => !familyId || !m.familyId || m.familyId === familyId)
    .sort((a, b) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0));

  const self = current.find((m) => m.id === selfId) ?? null;
  const others = current.filter((m) => m.id !== selfId);

  let owner: FamilyMember | null = null;
  if (current.length > 0) {
    const inviters = new Set(current.map((m) => m.invitedBy).filter(Boolean));
    const isInviter = (m: FamilyMember) => !!m.signingKey && inviters.has(m.signingKey);
    // A joiner can invite the next person too; the founder is the inviter
    // who did not join through anyone else's invite.
    owner =
      current.find((m) => isInviter(m) && !m.invitedBy) ??
      current.find(isInviter) ??
      current.find((m) => m.role === 'owner') ??
      current[0];
  }

  const all = owner ? [owner, ...current.filter((m) => m.id !== owner!.id)] : current;
  const iAmOwner = others.length === 0 || (!!owner && owner.id === selfId);
  return { self, others, all, owner, iAmOwner };
}
