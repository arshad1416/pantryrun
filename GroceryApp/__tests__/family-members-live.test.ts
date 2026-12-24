/**
 * The inviter's Family tab must show a new member as soon as their record
 * arrives. Making an invite signs the phone in and restarts sync, which
 * replaces every Yjs document, including the one the tab was watching.
 */
import * as Y from 'yjs';
import { initCrypto } from '../src/crypto';
import { initDeviceIdentity, getDeviceKeypair, getDeviceId } from '../src/identity/device';
import { ensureFamilyMembership, getFamilyId } from '../src/identity/family';
import { MEMBERS_MAP_KEY, FAMILY_DOC_ID, buildSelfRecord } from '../src/identity/familyMembersModel';
import { refreshFamilyMembers, __resetFamilyMembersForTests } from '../src/identity/familyMembers';
import { useFamilyStore } from '../src/state/useFamilyStore';
import { syncManager } from '../src/sync/sync-manager';
import { destroyAllDocs } from '../src/sync/yjs-adapter';

const { _resetDB } = require('@nozbe/watermelondb');
const key = new Uint8Array(32).fill(9);
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r)); };

async function joinerDoc(): Promise<Y.Doc> {
  const doc = new Y.Doc();
  doc.getMap(MEMBERS_MAP_KEY).set('joiner', buildSelfRecord({
    deviceId: 'joiner', familyId: (await getFamilyId())!, displayName: 'Sam', nameIsSet: true,
    role: 'member', invitedBy: 'k', joinedAt: 2, now: 2,
  }));
  return doc;
}
const joinerUpdate = async () => Y.encodeStateAsUpdate(await joinerDoc());
/** What the relay connection calls when another phone's change arrives. */
const receive = (update: Uint8Array) => (syncManager as any).applyRemoteUpdate(FAMILY_DOC_ID, update);
const shown = () => Object.keys(useFamilyStore.getState().members).sort();

beforeAll(async () => {
  await initCrypto();
  await initDeviceIdentity();
  await ensureFamilyMembership(getDeviceKeypair());
});
beforeEach(() => _resetDB());
afterEach(async () => {
  await syncManager.disconnect();
  destroyAllDocs();
  __resetFamilyMembersForTests();
});

it('shows someone who joins while the tab is open', async () => {
  await syncManager.hydrateFromDB(key);
  await refreshFamilyMembers();
  receive(await joinerUpdate());
  await settle();
  expect(shown()).toEqual([getDeviceId(), 'joiner'].sort());
});

it('still shows them after sync restarted, as it does when an invite is made', async () => {
  await syncManager.hydrateFromDB(key);
  await refreshFamilyMembers();
  await syncManager.hydrateFromDB(key);
  useFamilyStore.setState({ members: {} });
  receive(await joinerUpdate());
  await settle();
  expect(shown()).toEqual([getDeviceId(), 'joiner'].sort());
});

/**
 * Apps before build 1044 wrote their first record without sending it, so
 * other phones hold that phone's later changes with a gap in front of them.
 */
describe('a phone whose first record was never sent', () => {
  const connect = () => {
    const sent: Uint8Array[] = [];
    (syncManager as any).wsClient = {
      sendUpdate: () => {}, sendStateVector: () => {}, disconnect: async () => {},
      needsSnapshot: () => true, sendSnapshot: (_id: string, update: Uint8Array) => sent.push(update),
    };
    return sent;
  };
  const oldPhone = async () => {
    const doc = await joinerDoc();
    const members = doc.getMap<object>(MEMBERS_MAP_KEY);
    members.set('joiner', { ...members.get('joiner') });
    const neverSent = Y.encodeStateVector(doc);
    members.set('joiner', { ...members.get('joiner'), displayName: 'Samantha' });
    return { late: Y.encodeStateAsUpdate(doc, neverSent), whole: Y.encodeStateAsUpdate(doc) };
  };

  it('appears once that phone opens a current build', async () => {
    await syncManager.hydrateFromDB(key);
    await refreshFamilyMembers();
    const { late, whole } = await oldPhone();
    receive(late);
    await settle();
    expect(shown()).toEqual([getDeviceId()]);
    receive(whole);
    await settle();
    expect(shown()).toEqual([getDeviceId(), 'joiner'].sort());
  });

  it('does not stop this phone from publishing the family, gap included', async () => {
    await syncManager.hydrateFromDB(key);
    await refreshFamilyMembers();
    const { late, whole } = await oldPhone();
    receive(late);
    const sent = connect();
    (syncManager as any).publishSnapshots();
    expect(sent).toHaveLength(1);

    // A phone that only ever sees the snapshot loses nothing.
    const other = new Y.Doc();
    Y.applyUpdate(other, sent[0]);
    expect(other.getMap(MEMBERS_MAP_KEY).has(getDeviceId())).toBe(true);
    expect(other.store.pendingStructs).not.toBeNull();
    Y.applyUpdate(other, whole);
    expect((other.getMap(MEMBERS_MAP_KEY).get('joiner') as any).displayName).toBe('Samantha');
  });
});
