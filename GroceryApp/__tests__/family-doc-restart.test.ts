import * as Y from 'yjs';
import { initCrypto, encrypt, encryptionKeyFingerprint } from '../src/crypto';
import { SyncManager } from '../src/sync/sync-manager';
import { getDatabase } from '../src/storage/database';
import { destroyAllDocs, getDoc } from '../src/sync/yjs-adapter';
const { _resetDB } = require('@nozbe/watermelondb');
const key = new Uint8Array(32).fill(27);
const managers: SyncManager[] = [];
const manager = () => { const m = new SyncManager(); managers.push(m); return m; };
const settle = async () => { for (let i = 0; i < 15; i++) await new Promise<void>(r => setImmediate(r)); };
beforeEach(async () => { destroyAllDocs(); _resetDB(); await initCrypto(); });
afterEach(async () => { jest.restoreAllMocks(); await Promise.all(managers.splice(0).map(m => m.disconnect())); destroyAllDocs(); });

it('restores the family document across restart without a storage-recovery warning', async () => {
  const m = manager(); await m.hydrateFromDB(key);
  m.registerList('__family__');
  getDoc('__family__').getMap('members').set('dev1', { id: 'dev1', name: 'Alex' });
  await settle();
  await m.disconnect(); destroyAllDocs();
  const restarted = manager(); await restarted.hydrateFromDB(key); await settle();
  const { useSyncStore } = await import('../src/state/useSyncStore');
  expect(useSyncStore.getState().storageRecoveryError).toBeNull();
  expect(getDoc('__family__').getMap('members').get('dev1')).toEqual({ id: 'dev1', name: 'Alex' });
});

it('still rejects a non-reserved list snapshot that lacks meta.id', async () => {
  const scope = await encryptionKeyFingerprint(key);
  const source = new Y.Doc();
  const snapshot = JSON.stringify({ version: 1, update: Array.from(Y.encodeStateAsUpdate(source)), recoveryPending: false });
  const context = `yjs-state:${scope}:plain`;
  await getDatabase().localStorage.set(context, await encrypt(snapshot, key, context));
  await getDatabase().localStorage.set(`yjs-state-list-ids:${scope}`, { version: 1, listIds: ['plain'], legacyImported: true });
  const m = manager(); await m.hydrateFromDB(key); await settle();
  const { useSyncStore } = await import('../src/state/useSyncStore');
  expect(useSyncStore.getState().storageRecoveryError).toContain('history');
  source.destroy();
});
