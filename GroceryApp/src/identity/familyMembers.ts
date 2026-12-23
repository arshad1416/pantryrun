/**
 * Family members — each phone announces itself to the rest of the family.
 *
 * The record (name, when it joined, whose invite it accepted) goes into the
 * family Yjs document, which is end-to-end encrypted with the family key and
 * synced through the relay like any list. The relay sees only ciphertext.
 *
 * Everything here is best-effort: a failure leaves the Family tab showing
 * fewer people, never a broken app.
 */

import * as Y from 'yjs';
import type { FamilyMember } from '../types';
import { getDoc } from '../sync/yjs-adapter';
import { useFamilyStore } from '../state/useFamilyStore';
import {
  FAMILY_DOC_ID,
  MEMBERS_MAP_KEY,
  FALLBACK_MEMBER_NAME,
  buildSelfRecord,
  recordNeedsWrite,
  sanitizeDisplayName,
} from './familyMembersModel';

let observedDoc: Y.Doc | null = null;
let unobserve: (() => void) | null = null;
/** Other phones already answered this session (one re-announce each). */
const announcedTo = new Set<string>();
let selfId: string | null = null;

function membersMap(doc: Y.Doc = getDoc(FAMILY_DOC_ID)): Y.Map<unknown> {
  return doc.getMap(MEMBERS_MAP_KEY);
}

function readRecord(value: unknown): Record<string, unknown> | null {
  if (value instanceof Y.Map) return value.toJSON() as Record<string, unknown>;
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  return null;
}

function readAll(): FamilyMember[] {
  const out: FamilyMember[] = [];
  membersMap().forEach((value) => {
    const rec = readRecord(value);
    if (rec && typeof rec.id === 'string') out.push(rec as unknown as FamilyMember);
  });
  return out;
}

async function currentFamilyId(): Promise<string | null> {
  const { getFamilyId } = await import('./family');
  return getFamilyId();
}

async function pushToStore(): Promise<void> {
  const familyId = await currentFamilyId();
  const members: Record<string, FamilyMember> = {};
  for (const m of readAll()) {
    if (familyId && m.familyId && m.familyId !== familyId) continue;
    members[m.id] = m;
  }
  useFamilyStore.setState({ members, activeMemberId: selfId });
}

function deviceName(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Device = require('expo-device');
    return sanitizeDisplayName(Device?.deviceName ?? Device?.default?.deviceName);
  } catch {
    return null;
  }
}

function signingKeyFor(privateKey: Uint8Array): string | undefined {
  try {
    // Same derivation as createFamilyInvite, so a joiner's invitedBy matches.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sodium = require('react-native-libsodium');
    const kp = sodium.crypto_sign_seed_keypair(privateKey.slice(0, 32));
    return sodium.to_base64(kp.publicKey, sodium.base64_variants.ORIGINAL);
  } catch {
    return undefined;
  }
}

async function registerFamilyDoc(): Promise<void> {
  const { syncManager } = await import('../sync/sync-manager');
  syncManager.registerList(FAMILY_DOC_ID);
}

/** The name this person chose, or null if they have not set one. */
export async function getMyDisplayName(): Promise<string | null> {
  try {
    const { getSettings } = await import('../config/settings');
    return sanitizeDisplayName(getSettings().memberName);
  } catch {
    return null;
  }
}

/**
 * Write this phone's record into the family document if it changed.
 * `touch` rewrites it anyway with a fresh lastSeenAt, so a phone that just
 * joined receives it even when the relay's history no longer holds it.
 */
export async function publishSelf(touch = false): Promise<void> {
  try {
    const { getFamilyMembership } = await import('./family');
    const membership = await getFamilyMembership();
    if (!membership) return;
    const { getDeviceId, getDeviceKeypair } = await import('./device');
    const deviceId = getDeviceId();
    selfId = deviceId;

    const chosen = await getMyDisplayName();
    let role: 'owner' | 'member' | undefined;
    if (membership.invitedBy) {
      role = 'member';
    } else {
      const { getMasterKeyType } = await import('../crypto');
      const keyType = await getMasterKeyType().catch(() => null);
      // A 'device' key was minted by this phone for a family it started.
      if (keyType === 'device') role = 'owner';
    }

    const next = buildSelfRecord({
      deviceId,
      familyId: membership.familyId,
      displayName: chosen ?? deviceName() ?? FALLBACK_MEMBER_NAME,
      nameIsSet: !!chosen,
      role,
      signingKey: signingKeyFor(getDeviceKeypair().privateKey),
      invitedBy: membership.invitedBy,
      joinedAt: membership.joinedAt,
      now: Date.now(),
    });

    // First, so the record written below is saved and sent.
    await registerFamilyDoc();
    const doc = getDoc(FAMILY_DOC_ID);
    const map = membersMap(doc);
    const existing = readRecord(map.get(deviceId)) as Partial<FamilyMember> | null;
    if (touch || recordNeedsWrite(existing, next)) {
      doc.transact(() => {
        // A plain object: the record is always replaced whole.
        map.set(deviceId, next);
      });
    }
  } catch (err) {
    console.warn('[family-members] publish failed:', err);
  }
}

function ensureObserved(): void {
  const doc = getDoc(FAMILY_DOC_ID);
  if (doc === observedDoc) return;
  unobserve?.();
  observedDoc = doc;
  const map = membersMap(doc);
  // Phones already in the saved copy need no answer at launch.
  map.forEach((_v, id) => announcedTo.add(id));
  const observer = (event: Y.YMapEvent<unknown>) => {
    let newPeer = false;
    if (event.transaction.origin === 'remote') {
      event.keysChanged.forEach((id) => {
        if (id !== selfId && map.has(id) && !announcedTo.has(id)) {
          announcedTo.add(id);
          newPeer = true;
        }
      });
    }
    void pushToStore().catch(() => {});
    if (newPeer) void publishSelf(true);
  };
  map.observe(observer);
  unobserve = () => map.unobserve(observer);
}

/**
 * Announce this phone and load everyone into the family store. Safe to call
 * often (app start, after a join, whenever the Family tab is shown).
 */
export async function refreshFamilyMembers(): Promise<void> {
  try {
    ensureObserved();
    await publishSelf();
    await pushToStore();
  } catch (err) {
    console.warn('[family-members] refresh failed:', err);
  }
}

/** Save the name this person shows to their family and share it. */
export async function setMyDisplayName(raw: string): Promise<string | null> {
  const name = sanitizeDisplayName(raw);
  const { updateSettings } = await import('../config/settings');
  await updateSettings({ memberName: name ?? undefined });
  await refreshFamilyMembers();
  return name;
}

/** Test hook. */
export function __resetFamilyMembersForTests(): void {
  unobserve?.();
  unobserve = null;
  observedDoc = null;
  announcedTo.clear();
  selfId = null;
}
