/**
 * Sync Manager — coordinates Yjs CRDT sync, WebSocket relay, and WatermelonDB persistence.
 *
 * On app start:
 *  1. Load from WatermelonDB
 *  2. Hydrate Yjs documents
 *  3. Connect to WebSocket relay
 *  4. Observe Yjs changes → encrypt → send via WebSocket
 *  5. Receive remote updates → decrypt → apply to Yjs → persist to WatermelonDB
 */

import * as Y from 'yjs';
import { holdRecoveryCopyQueue, prepareRecoveryCopy, markRecoveryCopyReady, loadRecoveryCopyOperation, repairRecoveryCopyOutbox, type RecoveryCopyOperation } from './recovery-copy-store';
import { getDatabase } from '../storage/database';
import { encrypt, decrypt, encryptionKeyFingerprint } from '../crypto';
import { RELAY_AUTH_REJECTED_MESSAGE, YjsWebSocketClient, type WebSocketConfig, type ConnectionState } from './y-websocket';
import {
  getDoc,
  getActiveDocIds,
  hydrateList,
  extractItems,
  extractList,
  destroyDoc,
  destroyAllDocs,
} from './yjs-adapter';
import {
  persistItem,
  persistList,
  loadItemsFromDB,
  loadListsFromDB,
} from '../storage/hydrate';
import type { GroceryItem, GroceryList } from '../types';
import type { EncryptedData } from '../types';

// The registry is written before each snapshot, so a committed snapshot is
// discoverable even if the first materialized list row never reaches disk.
// One queue across lists/managers also serializes registry read/modify/write.
const SNAPSHOT_REGISTRY = 'yjs-state-list-ids';
interface SnapshotRegistry { version: 1; listIds: string[]; legacyImported: boolean; }
const emptyRegistry = (): SnapshotRegistry => ({ version: 1, listIds: [], legacyImported: false });
function validateRegistry(value: unknown): SnapshotRegistry {
  const registry = value as SnapshotRegistry;
  if (!registry || registry.version !== 1 || !Array.isArray(registry.listIds) ||
      registry.listIds.some(id => typeof id !== 'string') || typeof registry.legacyImported !== 'boolean') {
    throw new Error('Invalid persisted Yjs registry');
  }
  return registry;
}
let persistenceQueue: Promise<void> = Promise.resolve();
const equalBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((byte, i) => byte === right[i]);

// ─── Callbacks ───────────────────────────────────────────────────────────────

export interface SyncCallbacks {
  onConnectionChange?: (state: ConnectionState) => void;
  onSyncError?: (error: Error) => void;
  /** A list that had been reported unreadable now decrypts — retract it. */
  onDecryptRecovered?: (listId: string) => void;
  onRemoteItemsUpdate?: (listId: string, items: GroceryItem[]) => void;
  onRemoteItemAdded?: (
    listId: string,
    listName: string,
    item: GroceryItem,
    meta: { isStoredHistory: boolean },
  ) => void;
}

/** Whether a finished transaction added structs or deleted anything. */
function transactionChanged(tr: Y.Transaction): boolean {
  if (tr.deleteSet.clients.size > 0) return true;
  if (tr.afterState.size !== tr.beforeState.size) return true;
  for (const [client, clock] of tr.afterState) {
    if (tr.beforeState.get(client) !== clock) return true;
  }
  return false;
}

// ─── Sync Manager ────────────────────────────────────────────────────────────

/** Who is in the family. Shared like a list; other `__` docs stay on this phone. */
const FAMILY_DOC_ID = '__family__';
const isSharedDoc = (id: string) => id === FAMILY_DOC_ID || !id.startsWith('__');

export class SyncManager {
  private pendingWrites = new Set<Promise<void>>();
  /** Per list: a queued write that has not started, and the revision it will write. */
  private queuedPersists = new Map<string, { write: Promise<void>; capture: () => Promise<void> }>();
  private generation = 0;
  private recoveryPending = new Set<string>();
  private corruptSnapshots = new Set<string>();
  private recoveryDocs = new Map<string, Y.Doc>();
  private wsClient: YjsWebSocketClient | null = null;
  private config: WebSocketConfig | null = null;
  private callbacks: SyncCallbacks = {};
  private observedDocs = new Map<string, () => void>(); // cleanup functions
  private encryptionKey: Uint8Array | null = null;
  private ready = false;
  private copyTargets = new Set<string>();
  private unpublishedCopyTargets = new Set<string>();
  /** Lists whose state vector went out at connect; others are new from replay. */
  private reconciledAtConnect = new Set<string>();

  /**
   * Initialise the sync manager.
   * Must be called after crypto initialisation and after master key is available.
   */
  async init(config: WebSocketConfig, callbacks?: SyncCallbacks, expectedGeneration = this.generation): Promise<void> {
    const generation = expectedGeneration;
    if (generation !== this.generation) return;
    await Promise.allSettled([...this.pendingWrites]);
    if (generation !== this.generation) return;
    if (this.encryptionKey && this.encryptionKey.some((byte, i) => byte !== config.encryptionKey[i])) {
      throw new Error('Restore lists with the new key before connecting');
    }
    const oldClient = this.wsClient;
    if (oldClient) await oldClient.disconnect();
    if (generation !== this.generation) return;
    this.config = config;
    this.callbacks = callbacks ?? {};
    this.encryptionKey = new Uint8Array(config.encryptionKey);

    this.wsClient = new YjsWebSocketClient({ ...config,
      canSendList: (listId) => !this.recoveryPending.has(listId) && !this.unpublishedCopyTargets.has(listId),
    });
    const client = this.wsClient;
    const current = () => generation === this.generation && this.wsClient === client;
    this.wsClient.onStateChange = (state) => {
      if (!current()) return;
      this.callbacks.onConnectionChange?.(state);
    };
    this.wsClient.onError = (err) => {
      if (!current()) return;
      if (err.message === RELAY_AUTH_REJECTED_MESSAGE) {
        // This phone's sign-in lapsed: renew it, and report only if that fails.
        import('../identity/serverConnection')
          .then(({ renewServerConnection }) => renewServerConnection())
          .catch(() => false)
          .then((renewed) => {
            if (!renewed && current()) this.callbacks.onSyncError?.(err);
          });
        return;
      }
      this.callbacks.onSyncError?.(err);
    };
    this.wsClient.onDecryptRecovered = (listId) => {
      if (!current()) return;
      this.callbacks.onDecryptRecovered?.(listId);
    };
    this.wsClient.onRemoteUpdate = (listId, update, isStoredHistory) => {
      if (!current()) return;
      this.applyRemoteUpdate(listId, update, Boolean(isStoredHistory));
    };
    this.wsClient.onNotification = (listId, payload, senderDeviceId) => {
      if (!current()) return;
      this.handleIncomingNotification(listId, payload, senderDeviceId);
    };
    this.wsClient.onReconnected = () => {
      if (!current()) return;
      this.reconcileAll();
    };
    this.wsClient.onSyncRequest = (listId, stateVector) => {
      if (!current()) return;
      this.answerSyncRequest(listId, stateVector);
    };
    this.wsClient.onHistoryComplete = () => {
      if (!current()) return;
      this.publishSnapshots();
    };

    client.onRecoveryRequest = (listId, requestId, senderDeviceId) => {
      if (!current() || this.recoveryPending.has(listId) || !getActiveDocIds().includes(listId)) return;
      const doc = getDoc(listId);
      if (doc.store.pendingStructs || doc.store.pendingDs || !extractList(listId)) return;
      client.sendRecoveryState(listId, requestId, senderDeviceId, Y.encodeStateAsUpdate(doc));
    };
    client.onRecoveryResponse = (listId, update) => {
      if (!current()) return;
      this.applyRecoveryState(listId, update).catch(err => this.reportPersistError('failed to persist recovered sync history', err));
    };

    await client.init();
    if (generation !== this.generation || this.wsClient !== client) return;
    this.ready = true;
    this.reportRecoveryPending();
  }

  /**
   * Register a list for sync — observe Yjs changes and send via WebSocket.
   */
  registerList(listId: string): void {
    if (this.observedDocs.has(listId)) return;

    const doc = getDoc(listId);
    const observer = (updates: Uint8Array, origin: any) => {
      // Ignore updates we applied locally (origin is non-null for remote)
      if (origin === 'remote') return;

      // Send update via WebSocket
      if (this.wsClient && !this.recoveryPending.has(listId) && !this.unpublishedCopyTargets.has(listId)) {
        this.wsClient.sendUpdate(listId, updates);
      }

      // Persist to WatermelonDB. A failed write must reach the user, not just
      // the console (see reportPersistError) — but the rejection itself must
      // stay handled: an unhandled rejection inside a Yjs update observer is
      // worse than a swallowed warning.
      this.persistListToDB(listId).catch((err) => {
        this.reportPersistError('failed to persist after Yjs change', err);
      });
    };

    doc.on('update', observer);

    this.observedDocs.set(listId, () => {
      doc.off('update', observer);
    });
  }

  /**
   * Unregister a list from sync observation.
   */
  unregisterList(listId: string): void {
    const cleanup = this.observedDocs.get(listId);
    if (cleanup) {
      cleanup();
      this.observedDocs.delete(listId);
    }
    this.wsClient?.forgetList(listId);
    destroyDoc(listId);
  }

  /**
   * Disconnect the sync manager.
   */
  async disconnect(): Promise<void> {
    ++this.generation;
    this.encryptionKey = null;
    // Clean up all observers
    this.observedDocs.forEach((cleanup) => cleanup());
    this.observedDocs.clear();

    const client = this.wsClient;
    this.wsClient = null;
    const clientStopped = client?.disconnect();
    this.ready = false;
    await Promise.allSettled([...this.pendingWrites, clientStopped]);
  }

  /**
   * Get the Yjs WebSocket client (for UI status display).
   */
  getClient(): YjsWebSocketClient | null {
    return this.wsClient;
  }

  /**
   * Send a notification to all paired family members.
   * The payload is already encrypted by the caller.
   */
  sendNotification(listId: string, encryptedPayload: EncryptedData): void {
    if (!this.wsClient) {
      console.warn('SyncManager: no WebSocket client, notification dropped');
      return;
    }
    this.wsClient.sendNotification(listId, encryptedPayload);
  }

  // ─── Reconciliation ────────────────────────────────────────────────────
  // Yjs already solves "what did I miss?": a state vector says where a replica
  // is up to, and encodeStateAsUpdate(doc, thatVector) is exactly the delta it
  // lacks. The relay cannot compute that — it only ever holds ciphertext — so
  // reconciliation runs peer to peer, with the relay merely broadcasting the
  // sealed state vector. Without this, any dropped update (queue overflow, an
  // app killed before delivery, relay TTL expiry, a wiped relay volume) is
  // permanent divergence rather than a gap that closes on the next connect.

  /**
   * Publish our state vector for every live document. Called on every
   * (re)connect, once the offline queue has drained so peers reply against
   * our newest state.
   */
  private reconcileAll(): void {
    if (!this.wsClient) return;
    this.reconciledAtConnect = new Set(getActiveDocIds());
    for (const listId of getActiveDocIds()) {
      if (!isSharedDoc(listId)) continue;
      if (this.recoveryPending.has(listId)) this.wsClient.requestRecovery(listId);
      else if (!this.unpublishedCopyTargets.has(listId)) {
        // Copies need discovery even if a peer has never seen their new ID.
        if (this.copyTargets.has(listId)) this.wsClient.sendUpdate(listId, Y.encodeStateAsUpdate(getDoc(listId)));
        this.wsClient.sendStateVector(listId, Y.encodeStateVector(getDoc(listId)));
      }
    }
  }

  /**
   * After the relay's history replay: publish a snapshot of every healthy
   * list so the relay holds one complete copy (and can drop what it covers),
   * and ask peers about lists first learned from the replay — reconcileAll
   * ran before the replay, so it could not have asked about those.
   */
  private publishSnapshots(): void {
    const client = this.wsClient;
    if (!client) return;
    for (const listId of getActiveDocIds()) {
      if (!isSharedDoc(listId) || !this.observedDocs.has(listId)) continue;
      if (this.recoveryPending.has(listId) || this.unpublishedCopyTargets.has(listId)) continue;
      const doc = getDoc(listId);
      // A doc with unresolved dependencies is missing history; a snapshot of
      // it would tell the relay to drop entries it has not integrated.
      // The family document goes anyway: one phone that is gone for good can
      // leave a gap in it for ever, and the held-back part travels inside.
      if (listId !== FAMILY_DOC_ID && (doc.store.pendingStructs || doc.store.pendingDs || !extractList(listId))) continue;
      if (!this.reconciledAtConnect.has(listId)) client.sendStateVector(listId, Y.encodeStateVector(doc));
      if (client.needsSnapshot(listId)) client.sendSnapshot(listId, Y.encodeStateAsUpdate(doc));
    }
  }

  /**
   * Answer a peer's state vector with the delta it is missing.
   *
   * Sent as an ordinary `update`, so it reaches every device rather than just
   * the asker. Yjs updates are idempotent and commutative, so the peers that
   * did not need it merge a no-op.
   * ponytail: broadcast rather than unicast — with a family-sized device count
   * the extra traffic is noise; add a `to` field on the relay if it ever isn't.
   */
  private answerSyncRequest(listId: string, stateVector: Uint8Array): void {
    // Never answer for a list we do not already track — getDoc() would create
    // an empty document as a side effect and we would reply with nothing.
    if (!this.wsClient || !getActiveDocIds().includes(listId) || this.recoveryPending.has(listId) || this.unpublishedCopyTargets.has(listId)) return;
    try {
      const diff = Y.encodeStateAsUpdate(getDoc(listId), stateVector);
      this.wsClient.sendUpdate(listId, diff);
    } catch (err) {
      console.warn('SyncManager: failed to answer sync request', err);
    }
  }

  // ─── Remote Update Handling ────────────────────────────────────────────

  /**
   * Handle an incoming notification from the relay server.
   * Decrypts and displays the notification locally.
   */
  private async handleIncomingNotification(
    listId: string,
    encryptedPayload: EncryptedData,
    _senderDeviceId: string,
  ): Promise<void> {
    try {
      if (!this.encryptionKey) return;
      const { handleIncomingNotification } = await import('../notifications/NotificationManager');
      await handleIncomingNotification(listId, encryptedPayload, this.encryptionKey);
    } catch (err) {
      console.warn('SyncManager: failed to handle incoming notification', err);
    }
  }

  /**
   * Apply a decrypted remote update to a Yjs document.
   */
  private applyRemoteUpdate(listId: string, update: Uint8Array, isStoredHistory = false): void {
    if (this.recoveryPending.has(listId)) {
      // Keep remote lineage separate from the value-reconstructed view. No
      // incomplete history can authorize replacing preserved local data.
      let candidate = this.recoveryDocs.get(listId);
      if (!candidate) { candidate = new Y.Doc(); this.recoveryDocs.set(listId, candidate); }
      try { Y.applyUpdate(candidate, update, 'remote'); }
      catch (err) { this.reportPersistError('failed to read legacy recovery history', err); }
      return;
    }
    const trackAdded = !listId.startsWith('__') && Boolean(this.callbacks.onRemoteItemAdded);
    const prevItemIds = trackAdded
      ? new Set(
          extractItems(listId)
            .filter((i) => !i.isDeleted)
            .map((i) => i.id),
        )
      : null;

    // A newly discovered list must also observe future edits made on this device.
    this.registerList(listId);
    const doc = getDoc(listId);
    const pendingBefore = [doc.store.pendingStructs?.update, doc.store.pendingDs];
    let tr = null as Y.Transaction | null;
    // Apply with origin 'remote' so local observers can distinguish
    Y.transact(doc, (t) => {
      tr = t;
      Y.applyUpdate(doc, update);
    }, 'remote');

    // The visible list store reads this local index, which is not sent over the relay.
    if (extractList(listId)) {
      getDoc('__lists_index__').getMap('listIds').set(listId, true);
    }

    // Replays and reconnects redeliver updates this doc already holds. Each
    // used to re-encrypt and rewrite the whole list and every item row; skip
    // them when nothing changed — no new structs (state vector), no new
    // deletions (a delete-only update leaves the state vector alone), and no
    // change to the held-back pending update that the snapshot also carries.
    const changed = !tr || transactionChanged(tr) ||
      doc.store.pendingStructs?.update !== pendingBefore[0] || doc.store.pendingDs !== pendingBefore[1];
    if (!changed) return;

    // Notify callbacks
    const items = extractItems(listId);
    if (prevItemIds && this.callbacks.onRemoteItemAdded) {
      try {
        const listMeta = extractList(listId);
        if (listMeta && !listMeta.isDeleted) {
          for (const item of items) {
            if (!item.isDeleted && !prevItemIds.has(item.id)) {
              this.callbacks.onRemoteItemAdded(
                listId,
                listMeta.name || 'Grocery List',
                item,
                { isStoredHistory },
              );
            }
          }
        }
      } catch {
        // Notification callback failures must never interrupt sync or persistence
      }
    }
    this.callbacks.onRemoteItemsUpdate?.(listId, items);

    // Persist updated state to WatermelonDB. Same failure class as the local
    // observer above: a family member's update that fails to persist is lost
    // on restart, so it gets the same user-visible signal.
    this.persistListToDB(listId).catch((err) => {
      this.reportPersistError('failed to persist remote update', err);
    });
  }

  /**
   * Surface a failed WatermelonDB write to the user.
   *
   * A bare console.warn here is exactly how the app previously looked fine
   * while saving nothing (see fresh-install-persistence.test.ts). Sentry is
   * dead in production and error-handler.ts only logs to the console, so the
   * only signal a user can see is the sync indicator: set the store's error
   * state, which SyncIndicator renders as a red dot plus the message. The
   * copy says "save", not "sync" — the failure is local persistence, and
   * calling it a sync error would mislead.
   */
  private reportPersistError(context: string, err: unknown): void {
    // Keep the console diagnostic alongside the user-visible signal.
    console.warn(`SyncManager: ${context}`, err);
    // Dynamic import: useSyncStore imports syncManager, so a static import
    // here would create a require cycle.
    const generation = this.generation;
    import('../state/useSyncStore')
      .then(({ useSyncStore }) => {
        if (generation !== this.generation) return;
        useSyncStore.setState({
          syncState: 'error',
          error: "Couldn't save recent changes to this device",
          persistenceError: context.includes('persist') ? "Couldn't save recent changes to this device" : useSyncStore.getState().persistenceError,
        });
      })
      .catch(() => {
        // The reporter must never become an unhandled rejection itself.
      });
  }

  // ─── WatermelonDB Persistence ──────────────────────────────────────────

  /**
   * Persist current Yjs state for a list to WatermelonDB.
   *
   * Writes coalesce per list: while one is queued and has not started, a
   * later call replaces the revision it will write instead of queuing its
   * own. A relay replay of hundreds of updates used to queue one full
   * encrypted snapshot plus a row per item for each of them; now a list has at
   * most one write running and one waiting, with no delay a quit could lose.
   */
  private async persistListToDB(listId: string): Promise<void> {
    // No key means nothing can be written at all. This used to `return`
    // cleanly, which is why the ungated ordering — registerList() from the
    // stores before init()/hydrateFromDB() has supplied the key — dropped
    // every write while both .catch sites above stayed silent. Throwing routes
    // it through reportPersistError like any other failed write.
    if (!this.encryptionKey) {
      throw new Error(`no encryption key available; cannot persist list ${listId}`);
    }
    // Capture one immutable revision and key now — the doc may be destroyed
    // (unregisterList) before the write runs. Its snapshot and all row
    // projections finish together before a newer revision starts.
    const list = extractList(listId);
    const items = extractItems(listId);
    const snapshot = JSON.stringify({
      version: 1,
      update: Array.from(Y.encodeStateAsUpdate(getDoc(listId))),
      recoveryPending: this.recoveryPending.has(listId),
    });
    const key = new Uint8Array(this.encryptionKey);
    const corrupt = this.corruptSnapshots.has(listId);
    const capture = () => this.writeCapturedState(listId, list, items, snapshot, key, corrupt);

    const queued = this.queuedPersists.get(listId);
    if (queued) {
      queued.capture = capture;
      return queued.write;
    }
    const entry = { write: Promise.resolve(), capture };
    entry.write = this.enqueuePersistence(() => {
      if (this.queuedPersists.get(listId) === entry) this.queuedPersists.delete(listId);
      return entry.capture();
    });
    this.queuedPersists.set(listId, entry);
    try { await entry.write; } finally {
      if (this.queuedPersists.get(listId) === entry) this.queuedPersists.delete(listId);
    }
  }

  private async writeCapturedState(listId: string, list: GroceryList | null, items: GroceryItem[], snapshot: string, key: Uint8Array, corrupt = false): Promise<void> {
    const db = getDatabase();
    const scope = await encryptionKeyFingerprint(key);
    const context = `${corrupt ? 'yjs-local-recovery' : 'yjs-state'}:${scope}:${listId}`;
    const envelope = await encrypt(snapshot, key, context);
    const registryKey = `${SNAPSHOT_REGISTRY}:${scope}`;
    const saved = await db.localStorage.get<SnapshotRegistry>(registryKey);
    const registry = saved ? validateRegistry(saved) : emptyRegistry();
    if (!registry.listIds.includes(listId)) await db.localStorage.set(registryKey, { ...registry, listIds: [...registry.listIds, listId] });
    await db.localStorage.set(context, envelope);
    if (list) await persistList(list, key);
    for (const item of items) await persistItem(item, key);
  }

  /** Explicitly preserve a paused list as a new, independently shared identity. */
  async createSharedRecoveryCopy(listId: string): Promise<GroceryList> {
    if (!this.encryptionKey || !this.recoveryPending.has(listId)) throw new Error('This list does not need a shared recovery copy');
    const list = extractList(listId);
    if (!list) throw new Error('Saved list is unavailable');
    const key = new Uint8Array(this.encryptionKey);
    const generation = this.generation;
    const deviceId = this.config?.deviceId ?? 'local device';
    const source = {list, items: extractItems(listId), update: Y.encodeStateAsUpdate(getDoc(listId)), capturedAt: Date.now()};
    let operation!: RecoveryCopyOperation;
    try {
      await this.enqueuePersistence(async () => {
        operation = await prepareRecoveryCopy(source, key, deviceId);
        await this.savePreparedCopy(listId, operation, key);
      });
      if (generation !== this.generation) throw new Error('Recovery copy saved; session changed before publication');
      if (this.recoveryPending.has(operation.list.id)) throw new Error('Current recovery copy history is unreadable; original data is retained');
      if (!extractList(operation.list.id)) {
        const scope = await encryptionKeyFingerprint(key);
        const saved = await this.readSnapshot(operation.list.id, key, `yjs-state:${scope}:${operation.list.id}`);
        if (generation !== this.generation) throw new Error('Recovery copy saved; session changed before publication');
        if (!saved || saved.recoveryPending) throw new Error('Current recovery copy history is unavailable; original data is retained');
        this.unregisterList(operation.list.id);
        Y.applyUpdate(getDoc(operation.list.id), saved.update, 'remote');
      }
      this.installCopy(operation);
      this.wsClient?.sendUpdate(operation.list.id, Y.encodeStateAsUpdate(getDoc(operation.list.id)));
      return extractList(operation.list.id)!;
    } catch (err) {
      if (generation === this.generation) this.reportPersistError('failed to persist shared recovery copy', err);
      throw err;
    }
  }

  private async savePreparedCopy(sourceId: string, operation: RecoveryCopyOperation, key: Uint8Array): Promise<void> {
    await holdRecoveryCopyQueue(operation);
    if (operation.phase === 'ready') return; // Never rewind a later edited/deleted copy.
    await this.writeCapturedState(operation.list.id, operation.list, operation.items,
      JSON.stringify({version: 1, update: operation.update, recoveryPending: false}), key);
    await markRecoveryCopyReady(sourceId, operation.operationId, key);
    operation.phase = 'ready';
  }

  private installCopy(operation: RecoveryCopyOperation): void {
    const id = operation.list.id;
    // Only a healthy latest snapshot can authorize a ready copy. Journal
    // baseline is never a substitute for later edits or deletion.
    if (!extractList(id) || this.recoveryPending.has(id) || getDoc(id).store.pendingStructs || getDoc(id).store.pendingDs) throw new Error('Current recovery copy history is unavailable');
    this.copyTargets.add(id);
    this.unpublishedCopyTargets.delete(id);
    this.registerList(id);
    getDoc('__lists_index__').getMap('listIds').set(id, true);
    this.callbacks.onRemoteItemsUpdate?.(id, extractItems(id));
  }

  private async enqueuePersistence(operation: () => Promise<void>): Promise<void> {
    const write = persistenceQueue.catch(() => {}).then(operation);
    persistenceQueue = write;
    this.pendingWrites.add(write);
    try { await write; } finally { this.pendingWrites.delete(write); }
  }

  private reportRecoveryPending(): void {
    const pending = [...this.recoveryPending];
    const generation = this.generation;
    import('../state/useSyncStore').then(({ useSyncStore }) => {
      if (generation === this.generation) useSyncStore.setState({ recoveryPendingLists: pending });
    }).catch(() => {});
    if (!pending.length) return;
    const message = "Some saved lists need recovery. Keep this device's local data and reconnect an updated family device with the original history; sharing those lists is paused.";
    this.callbacks.onSyncError?.(new Error(message));
    import('../state/useSyncStore').then(({ useSyncStore }) => {
      if (generation === this.generation && this.recoveryPending.size) useSyncStore.setState({ syncState: 'error', error: message });
    }).catch(() => {});
  }

  private reportStorageRecoveryError(message: string, err: unknown): void {
    console.warn('SyncManager: saved history needs recovery', err);
    const generation = this.generation;
    import('../state/useSyncStore').then(({ useSyncStore }) => {
      if (generation === this.generation) useSyncStore.setState({ storageRecoveryError: message });
    }).catch(() => {});
  }

  /** Validate off to the side: failed/partially applied bytes never poison a live doc. */
  private async readSnapshot(listId: string, key: Uint8Array, context: string): Promise<{ update: Uint8Array; recoveryPending: boolean } | null> {
    const envelope = await getDatabase().localStorage.get<EncryptedData>(context);
    if (!envelope) return null;
    const value = JSON.parse(await decrypt(envelope, key, context));
    const bytes = Array.isArray(value) ? value : value?.version === 1 ? value.update : null;
    if (!Array.isArray(bytes) || !bytes.length || bytes.some((x: unknown) => !Number.isInteger(x) || (x as number) < 0 || (x as number) > 255)) {
      throw new Error('Invalid persisted Yjs state');
    }
    const update = new Uint8Array(bytes);
    const candidate = new Y.Doc();
    try {
      Y.applyUpdate(candidate, update);
      const id = candidate.getMap('meta').get('id');
      const incomplete = candidate.store.pendingStructs || candidate.store.pendingDs;
      // Reserved docs like __family__ carry member/entitlement maps, not a list meta.id.
      if ((id !== undefined && id !== listId) || (id === undefined && !incomplete && !listId.startsWith('__'))) {
        throw new Error('Persisted Yjs state has mismatched or missing list metadata');
      }
      for (const entry of candidate.getArray('items').toArray()) {
        if (!(entry instanceof Y.Map) || typeof entry.get('id') !== 'string' || entry.get('listId') !== listId) {
          throw new Error('Invalid persisted Yjs item');
        }
      }
      return { update, recoveryPending: !Array.isArray(value) && value.recoveryPending === true };
    } finally { candidate.destroy(); }
  }

  /** Hydrate snapshots first; grocery rows are projections or preserved legacy data. */
  async hydrateFromDB(encryptionKey: Uint8Array): Promise<void> {
    const stopped = this.disconnect();
    const generation = this.generation;
    await stopped;
    if (generation !== this.generation) return;
    this.encryptionKey = new Uint8Array(encryptionKey);
    destroyAllDocs();
    const clearing = import('../state/useSyncStore').then(({ useSyncStore }) => {
      if (generation === this.generation) {
        useSyncStore.setState({ storageRecoveryError: null, undecryptableLists: [] });
      }
    }).catch(() => {});
    await clearing;
    if (generation !== this.generation) return;
    this.copyTargets.clear();
    this.unpublishedCopyTargets.clear();
    this.recoveryPending.clear();
    this.corruptSnapshots.clear();
    this.recoveryDocs.forEach(doc => doc.destroy());
    this.recoveryDocs.clear();
    try {
      const key = new Uint8Array(encryptionKey);
      const scope = await encryptionKeyFingerprint(key);
      if (generation !== this.generation) return;
      const lists = await loadListsFromDB(key);
      if (generation !== this.generation) return;
      const registryKey = `${SNAPSHOT_REGISTRY}:${scope}`;
      let scoped = emptyRegistry();
      let scopedReadable = true;
      try {
        const saved = await getDatabase().localStorage.get<SnapshotRegistry>(registryKey);
        if (saved) scoped = validateRegistry(saved);
      } catch (err) {
        scopedReadable = false;
        if (generation !== this.generation) return;
        this.reportStorageRecoveryError('Saved list index is unreadable. Existing list data is retained; some saved lists may need recovery.', err);
      }
      let legacyIds: string[] = [];
      let legacyReadable = true;
      if (!scoped.legacyImported) {
        try {
          const saved = await getDatabase().localStorage.get<string[]>(SNAPSHOT_REGISTRY) ?? [];
          if (!Array.isArray(saved) || saved.some(id => typeof id !== 'string')) throw new Error('Invalid legacy Yjs registry');
          legacyIds = saved;
        } catch (err) {
          legacyReadable = false;
          if (generation !== this.generation) return;
          this.reportStorageRecoveryError('Saved list index is unreadable. Existing list data is retained; some saved lists may need recovery.', err);
        }
      }
      if (generation !== this.generation) return;
      const scopedIds = new Set(scoped.listIds);
      const ids = [...new Set([...lists.map(list => list.id), ...scoped.listIds, ...legacyIds])];
      let imported = scopedReadable && legacyReadable;
      const allItems = await loadItemsFromDB(key, { listIds: ids });
      if (generation !== this.generation) return;
      let copyOperations: Array<{sourceListId: string; operation: RecoveryCopyOperation}> = [];
      try {
        await this.enqueuePersistence(async () => {
          const report = (err: unknown) => { if (generation === this.generation) this.reportStorageRecoveryError('A saved recovery copy is unreadable. Original data is retained; other lists can continue sharing.', err); };
          const entries = await repairRecoveryCopyOutbox(ids, key, report);
          for (const entry of entries) {
            try { copyOperations.push({sourceListId: entry.sourceListId, operation: await loadRecoveryCopyOperation(entry, key)}); }
            catch (err) { this.unpublishedCopyTargets.add(entry.targetListId); report(err); }
          }
        });
      } catch (err) {
        if (generation !== this.generation) return;
        this.reportStorageRecoveryError('Saved recovery copy needs attention. Its original data is retained; sharing may be paused.', err);
      }
      if (generation !== this.generation) return;
      for (const {operation} of copyOperations) {
        this.copyTargets.add(operation.list.id);
        if (operation.phase === 'prepared') this.unpublishedCopyTargets.add(operation.list.id);
        if (!ids.includes(operation.list.id)) ids.push(operation.list.id);
      }
      const index = getDoc('__lists_index__').getMap('listIds');
      index.clear();
      for (const listId of ids) {
        if (generation !== this.generation) return;
        const list = lists.find(value => value.id === listId);
        const items = allItems.filter(item => item.listId === listId);
        let snapshot: Awaited<ReturnType<SyncManager['readSnapshot']>> = null;
        let scopedSnapshot = false;
        try {
          snapshot = await this.readSnapshot(listId, key, `yjs-state:${scope}:${listId}`);
          scopedSnapshot = snapshot !== null;
          if (!snapshot) snapshot = await this.readSnapshot(listId, key, `yjs-state:${listId}`);
        } catch (err) {
          if (generation !== this.generation) return;
          if (!list) {
            // A global legacy registry can reference history encrypted under a
            // previous family key. Never quarantine that ID as a current-family
            // list or block incoming discovery; retain its envelope untouched.
            if (scopedIds.has(listId)) {
              imported = false;
              this.reportStorageRecoveryError('Saved sync history is unreadable. The original data is retained for recovery.', err);
            } else {
              console.warn('SyncManager: retained legacy ciphertext belonging to another key or unavailable history', err);
            }
            continue;
          }
          // Preserve the corrupt encrypted original for recovery. Local edits
          // use a separate envelope; never silently "repair" it with new IDs.
          this.corruptSnapshots.add(listId);
          this.recoveryPending.add(listId);
          this.reportPersistError(`failed to restore saved sync state for ${listId}`, err);
          try {
            snapshot = await this.readSnapshot(listId, key, `yjs-local-recovery:${scope}:${listId}`);
            if (!snapshot) snapshot = await this.readSnapshot(listId, key, `yjs-local-recovery:${listId}`);
          }
          catch (recoveryError) { if (generation === this.generation) this.reportPersistError('failed to restore local recovery edits', recoveryError); }
        }
        if (generation !== this.generation) return;
        destroyDoc(listId);
        if (snapshot) {
          Y.applyUpdate(getDoc(listId), snapshot.update, 'remote');
          if (snapshot.recoveryPending) this.recoveryPending.add(listId);
        } else if (list) {
          hydrateList(listId, list, items);
          this.recoveryPending.add(listId);
        } else {
          // Registry-first interrupted before snapshot commit: harmless entry.
          continue;
        }
        if (extractList(listId) && !this.unpublishedCopyTargets.has(listId)) index.set(listId, true);
        this.registerList(listId);
        if (!scopedSnapshot) {
          try { await this.persistListToDB(listId); }
          catch (err) { imported = false; this.reportPersistError('failed to persist imported sync history', err); }
        }
      }
      for (const {sourceListId, operation} of copyOperations) {
        if (generation !== this.generation) return;
        try {
          const wasReady = operation.phase === 'ready';
          await this.enqueuePersistence(() => this.savePreparedCopy(sourceListId, operation, key));
          if (generation !== this.generation) return;
          // A partially saved prepared snapshot is the same lineage. Ready
          // copies must restore their latest snapshot, never journal baseline.
          if (wasReady && (!extractList(operation.list.id) || this.recoveryPending.has(operation.list.id))) {
            throw new Error('Current recovery copy history is unreadable');
          }
          if (!wasReady) {
            this.unregisterList(operation.list.id);
            Y.applyUpdate(getDoc(operation.list.id), new Uint8Array(operation.update), 'remote');
            this.recoveryPending.delete(operation.list.id);
          }
          this.installCopy(operation);
        } catch (err) {
          if (generation !== this.generation) return;
          this.unpublishedCopyTargets.add(operation.list.id);
          this.reportPersistError('failed to persist resumed recovery copy', err);
        }
      }
      if (generation === this.generation && imported && !scoped.legacyImported) {
        await this.enqueuePersistence(async () => {
          const saved = await getDatabase().localStorage.get<SnapshotRegistry>(registryKey);
          const registry = saved ? validateRegistry(saved) : emptyRegistry();
          await getDatabase().localStorage.set(registryKey, { ...registry, legacyImported: true });
        });
      }
    } finally {
      if (generation === this.generation) {
        this.reportRecoveryPending();
      }
    }
  }

  /** A completed, authenticated peer snapshot can restore lost CRDT identities. */
  private async applyRecoveryState(listId: string, update: Uint8Array): Promise<void> {
    if (!this.recoveryPending.has(listId) || !this.encryptionKey) return;
    const candidate = new Y.Doc();
    try {
      Y.applyUpdate(candidate, update);
      if (candidate.getMap('meta').get('id') !== listId || candidate.store.pendingStructs || candidate.store.pendingDs) return;
      const entries = candidate.getArray<Y.Map<any>>('items').toArray();
      if (entries.some(entry => !(entry instanceof Y.Map) || typeof entry.get('id') !== 'string' || entry.get('listId') !== listId) ||
        new Set(entries.map(entry => entry.get('id'))).size !== entries.length) return;
      // Timestamps cannot establish what happened while this replica was
      // offline. Only semantic equality permits automatic adoption. Divergent
      // rows/tombstones remain visible and encrypted on this device.
      const canonical = (doc: Y.Doc) => {
        const normalize = (value: any): any => {
          if (value === undefined || value === null) return null;
          if (Array.isArray(value)) return value.map(normalize);
          if (typeof value === 'object') return Object.fromEntries(Object.keys(value).filter(key => key !== 'syncStatus')
            .sort().map(key => [key, normalize(value[key])]));
          return value;
        };
        const meta = doc.getMap('meta').toJSON();
        for (const key of ['description', 'storePreference']) if (!meta[key]) delete meta[key];
        const items = doc.getArray<Y.Map<any>>('items').toArray().map(entry => {
          const value = entry.toJSON();
          for (const key of ['notes', 'assignedTo', 'swapMode', 'swapBackup']) if (value[key] == null || value[key] === '') delete value[key];
          return value;
        }).sort((a, b) => String(a.id).localeCompare(String(b.id)));
        return JSON.stringify(normalize({ meta, items }));
      };
      const currentDoc = getDoc(listId);
      if (canonical(currentDoc) !== canonical(candidate)) { this.reportRecoveryPending(); return; }
      const generation = this.generation;
      const key = new Uint8Array(this.encryptionKey);
      const localState = Y.encodeStateAsUpdate(currentDoc);
      await this.enqueuePersistence(async () => {
        const scope = await encryptionKeyFingerprint(key);
        const originalScoped = await getDatabase().localStorage.get<EncryptedData>(`yjs-state:${scope}:${listId}`);
        const originalLegacy = await getDatabase().localStorage.get<EncryptedData>(`yjs-state:${listId}`);
        const context = `yjs-legacy-backup:${scope}:${listId}`;
        const envelope = await encrypt(JSON.stringify({ update: Array.from(localState), originalScoped, originalLegacy }), key, context);
        await getDatabase().localStorage.set(context, envelope);
      });
      if (generation !== this.generation || !this.recoveryPending.has(listId) ||
        !equalBytes(localState, Y.encodeStateAsUpdate(getDoc(listId)))) return;
      this.unregisterList(listId);
      Y.applyUpdate(getDoc(listId), update, 'remote');
      this.recoveryPending.delete(listId);
      this.corruptSnapshots.delete(listId);
      this.registerList(listId);
      this.reportRecoveryPending();
      const accumulated = this.recoveryDocs.get(listId);
      accumulated?.destroy();
      this.recoveryDocs.delete(listId);
      // Live peer edits may arrive while the durable backup awaits storage.
      // Ask again against the adopted lineage rather than wait for reconnect.
      this.wsClient?.sendStateVector(listId, Y.encodeStateVector(getDoc(listId)));
      this.callbacks.onRemoteItemsUpdate?.(listId, extractItems(listId));
      await this.persistListToDB(listId);
    } finally { candidate.destroy(); }
  }

  /** Bootstrap carries this token across async credential lookups to prevent reconnect after reset. */
  getSessionGeneration(): number { return this.generation; }

  /**
   * Check if the sync manager is ready.
   */
  isReady(): boolean {
    return this.ready;
  }

  /**
   * Get the current encryption key (for notification encryption).
   * Returns null if not yet initialized.
   */
  getEncryptionKey(): Uint8Array | null {
    return this.encryptionKey;
  }
}

// ─── Singleton ───────────────────────────────────────────────────────────────

export const syncManager = new SyncManager();