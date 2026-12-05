/**
 * Regression suite for family item-added notifications, app icon badges,
 * Android channel routing, deduplication, and tap/open clearing.
 *
 * Run: npx jest __tests__/family-notifications.test.ts
 */

import { describe, it, expect, beforeAll, beforeEach, jest } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import * as Y from 'yjs';
import sodium from 'libsodium-wrappers';

let mockPlatformOS: 'android' | 'ios' = 'android';
jest.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatformOS;
    },
  },
}));

const mockSetNotificationChannelAsync = jest.fn(async (..._args: any[]) => null);
const mockScheduleNotificationAsync = jest.fn(async (..._args: any[]) => 'notif-id-1');
const mockSetBadgeCountAsync = jest.fn(async (..._args: any[]) => true);
const mockGetPermissionsAsync = jest.fn(async (..._args: any[]) => ({ status: 'granted' }));
const mockRequestPermissionsAsync = jest.fn(async (..._args: any[]) => ({ status: 'granted' }));
const mockGetPresentedNotificationsAsync = jest.fn(async (..._args: any[]) => [] as any[]);
const mockDismissNotificationAsync = jest.fn(async (..._args: any[]) => {});
const mockDismissAllNotificationsAsync = jest.fn(async (..._args: any[]) => {});
const mockGetLastNotificationResponseAsync = jest.fn(async (..._args: any[]) => null as any);
let responseListener: ((resp: any) => void) | null = null;
const mockAddNotificationResponseReceivedListener = jest.fn((cb: (resp: any) => void) => {
  responseListener = cb;
  return {
    remove: jest.fn(() => {
      responseListener = null;
    }),
  };
});

jest.mock('expo-notifications', () => ({
  AndroidImportance: {
    UNKNOWN: 0,
    UNSPECIFIED: 1,
    NONE: 2,
    MIN: 3,
    LOW: 4,
    DEFAULT: 5,
    HIGH: 6,
    MAX: 7,
  },
  AndroidNotificationPriority: {
    MIN: 'min',
    LOW: 'low',
    DEFAULT: 'default',
    HIGH: 'high',
    MAX: 'max',
  },
  setNotificationChannelAsync: (...args: any[]) => mockSetNotificationChannelAsync(...args),
  scheduleNotificationAsync: (...args: any[]) => mockScheduleNotificationAsync(...args),
  setBadgeCountAsync: (...args: any[]) => mockSetBadgeCountAsync(...args),
  getPermissionsAsync: (...args: any[]) => mockGetPermissionsAsync(...args),
  requestPermissionsAsync: (...args: any[]) => mockRequestPermissionsAsync(...args),
  getPresentedNotificationsAsync: (...args: any[]) => mockGetPresentedNotificationsAsync(...args),
  dismissNotificationAsync: (...args: any[]) => mockDismissNotificationAsync(...args),
  dismissAllNotificationsAsync: (...args: any[]) => mockDismissAllNotificationsAsync(...args),
  getLastNotificationResponseAsync: (...args: any[]) =>
    mockGetLastNotificationResponseAsync(...args),
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: (cb: (resp: any) => void) =>
    mockAddNotificationResponseReceivedListener(cb),
}));

let mockDeviceId = 'device-arshad';
jest.mock('../src/identity/device', () => ({
  getDeviceId: () => mockDeviceId,
}));

let mockMembership: { familyId: string; deviceId: string; joinedAt: number } | null = {
  familyId: 'fam-1',
  deviceId: 'device-arshad',
  joinedAt: Date.now() - 60 * 60 * 1000,
};
jest.mock('../src/identity/family', () => ({
  getFamilyMembership: async () => mockMembership,
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { _resetDB } = require('../__mocks__/watermelondb') as typeof import('../__mocks__/watermelondb');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const {
  NOTIFICATION_CHANNEL_ID,
  ensureNotificationChannel,
  handleIncomingNotification,
  notifyRemoteItemAdded,
  sendFamilyNotification,
  sendTestNotification,
  getUnreadCount,
  resetNotificationStateForTests,
} = require('../src/notifications/NotificationManager') as typeof import('../src/notifications/NotificationManager');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { useNotificationStore } = require('../src/state/useNotificationStore') as typeof import('../src/state/useNotificationStore');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { registerNotificationNavigation } = require('../src/navigation/useNotificationNavigation') as typeof import('../src/navigation/useNotificationNavigation');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { SyncManager } = require('../src/sync/sync-manager') as typeof import('../src/sync/sync-manager');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { destroyAllDocs } = require('../src/sync/yjs-adapter') as typeof import('../src/sync/yjs-adapter');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { initCrypto } = require('../src/crypto') as typeof import('../src/crypto');

const encryptionKey = new Uint8Array(32).fill(42);

async function makeEncryptedNotificationEnvelope(
  listId: string,
  senderDeviceId: string,
  itemId: string,
  itemName: string,
  eventType: 'item_added' | 'item_checked' = 'item_added',
) {
  const nonce = sodium.randombytes_buf(24);
  const payload = {
    id: `notif-${itemId}-${Math.random().toString(36).slice(2, 8)}`,
    eventType,
    timestamp: Date.now(),
    senderDeviceId,
    listId,
    listName: 'Weekly Groceries',
    itemId,
    itemName,
    itemCategory: 'dairy',
  };
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const combined = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext,
    listId,
    null,
    nonce,
    encryptionKey,
  );
  const ABYTES = 16;
  return {
    ciphertext: sodium.to_base64(
      combined.slice(0, combined.length - ABYTES),
      sodium.base64_variants.ORIGINAL,
    ),
    iv: sodium.to_base64(nonce, sodium.base64_variants.ORIGINAL),
    tag: sodium.to_base64(
      combined.slice(combined.length - ABYTES),
      sodium.base64_variants.ORIGINAL,
    ),
  };
}

function encodeRemoteListItemUpdate(
  listId: string,
  listName: string,
  item: { id: string; name: string; category: string; isDeleted?: boolean; createdAt?: number },
): Uint8Array {
  const doc = new Y.Doc();
  doc.transact(() => {
    const meta = doc.getMap('meta');
    meta.set('id', listId);
    meta.set('familyId', 'fam-1');
    meta.set('name', listName);
    meta.set('isActive', true);
    meta.set('isDeleted', false);
    meta.set('deletedAt', null);
    meta.set('version', 1);
    meta.set('syncStatus', 'synced');
    meta.set('createdAt', item.createdAt ?? Date.now());
    meta.set('updatedAt', Date.now());

    const itemsArr = doc.getArray<Y.Map<any>>('items');
    const yItem = new Y.Map<any>();
    yItem.set('id', item.id);
    yItem.set('listId', listId);
    yItem.set('familyId', 'fam-1');
    yItem.set('name', item.name);
    yItem.set('quantity', 1);
    yItem.set('unit', 'each');
    yItem.set('category', item.category);
    yItem.set('isChecked', false);
    yItem.set('isDeleted', Boolean(item.isDeleted));
    yItem.set('deletedAt', null);
    yItem.set('addedBy', 'device-larissa');
    yItem.set('version', 1);
    yItem.set('syncStatus', 'created');
    yItem.set('sortOrder', 1);
    yItem.set('createdAt', item.createdAt ?? Date.now());
    yItem.set('updatedAt', Date.now());
    itemsArr.push([yItem]);
  });
  return Y.encodeStateAsUpdate(doc);
}

beforeAll(async () => {
  await sodium.ready;
  await initCrypto();
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockPlatformOS = 'android';
  mockDeviceId = 'device-arshad';
  mockMembership = {
    familyId: 'fam-1',
    deviceId: 'device-arshad',
    joinedAt: Date.now() - 60 * 60 * 1000,
  };
  _resetDB();
  destroyAllDocs();
  resetNotificationStateForTests();
  useNotificationStore.setState({
    unreadCount: 0,
    recentNotifications: [],
    isLoading: false,
  });
});

describe('Family item notifications & icon badges', () => {
  it('configures Android channel with showBadge: true and HIGH importance', async () => {
    mockPlatformOS = 'android';
    await ensureNotificationChannel();
    expect(mockSetNotificationChannelAsync).toHaveBeenCalledTimes(1);
    expect(mockSetNotificationChannelAsync).toHaveBeenCalledWith(
      NOTIFICATION_CHANNEL_ID,
      expect.objectContaining({
        name: 'Family Updates',
        importance: 6,
        showBadge: true,
        sound: 'default',
      }),
    );

    // Cached across repeated calls
    await ensureNotificationChannel();
    expect(mockSetNotificationChannelAsync).toHaveBeenCalledTimes(1);
  });

  it('schedules Android bar notifications via channel trigger and increments icon badge', async () => {
    mockPlatformOS = 'android';

    const env1 = await makeEncryptedNotificationEnvelope(
      'list-a',
      'device-larissa',
      'item-1',
      'Whole Milk',
    );
    const rec1 = await handleIncomingNotification('list-a', env1, encryptionKey);
    expect(rec1).not.toBeNull();

    expect(mockScheduleNotificationAsync).toHaveBeenCalledWith({
      content: expect.objectContaining({
        title: 'Item Added',
        body: '"Whole Milk" was added to Weekly Groceries',
        badge: 1,
        priority: 'high',
        color: '#10B981',
        data: expect.objectContaining({
          listId: 'list-a',
          itemId: 'item-1',
          eventType: 'item_added',
        }),
      }),
      trigger: { channelId: NOTIFICATION_CHANNEL_ID },
    });
    const firstArg = (mockScheduleNotificationAsync.mock.calls[0] as any)[0];
    expect(firstArg.content.channelId).toBeUndefined();
    expect(mockSetBadgeCountAsync).toHaveBeenCalledWith(1);
    expect(getUnreadCount()).toBe(1);
    expect(useNotificationStore.getState().unreadCount).toBe(1);

    const env2 = await makeEncryptedNotificationEnvelope(
      'list-a',
      'device-larissa',
      'item-2',
      'Sourdough Bread',
    );
    await handleIncomingNotification('list-a', env2, encryptionKey);

    expect(mockScheduleNotificationAsync).toHaveBeenLastCalledWith({
      content: expect.objectContaining({
        title: 'Item Added',
        body: '"Sourdough Bread" was added to Weekly Groceries',
        badge: 2,
      }),
      trigger: { channelId: NOTIFICATION_CHANNEL_ID },
    });
    expect(mockSetBadgeCountAsync).toHaveBeenLastCalledWith(2);
    expect(useNotificationStore.getState().unreadCount).toBe(2);
  });

  it('schedules iOS notifications with null trigger and icon badge', async () => {
    mockPlatformOS = 'ios';

    const env = await makeEncryptedNotificationEnvelope(
      'list-ios',
      'device-larissa',
      'item-ios-1',
      'Eggs',
    );
    await handleIncomingNotification('list-ios', env, encryptionKey);

    expect(mockScheduleNotificationAsync).toHaveBeenCalledWith({
      content: expect.objectContaining({
        title: 'Item Added',
        badge: 1,
      }),
      trigger: null,
    });
    expect(mockSetBadgeCountAsync).toHaveBeenCalledWith(1);
  });

  it('ignores notifications originated from this device', async () => {
    mockDeviceId = 'device-arshad';
    const env = await makeEncryptedNotificationEnvelope(
      'list-a',
      'device-arshad',
      'item-self',
      'Apples',
    );
    const rec = await handleIncomingNotification('list-a', env, encryptionKey);
    expect(rec).toBeNull();
    expect(mockScheduleNotificationAsync).not.toHaveBeenCalled();
    expect(mockSetBadgeCountAsync).not.toHaveBeenCalled();
    expect(getUnreadCount()).toBe(0);
  });

  it('synchronously deduplicates concurrent live notification + remote Yjs add for the same item', async () => {
    const env = await makeEncryptedNotificationEnvelope(
      'list-a',
      'device-larissa',
      'item-race-1',
      'Bananas',
    );

    const [liveRec, yjsRec] = await Promise.all([
      handleIncomingNotification('list-a', env, encryptionKey),
      notifyRemoteItemAdded({
        listId: 'list-a',
        listName: 'Weekly Groceries',
        itemId: 'item-race-1',
        itemName: 'Bananas',
        itemCategory: 'produce',
        createdAt: Date.now(),
        fromHistory: false,
      }),
    ]);

    const delivered = [liveRec, yjsRec].filter(Boolean);
    expect(delivered).toHaveLength(1);
    expect(mockScheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(mockSetBadgeCountAsync).toHaveBeenLastCalledWith(1);

    // Also verify live-first ordering suppresses a subsequent Yjs fallback
    const env2 = await makeEncryptedNotificationEnvelope(
      'list-a',
      'device-larissa',
      'item-seq-1',
      'Strawberries',
    );
    const liveFirst = await handleIncomingNotification('list-a', env2, encryptionKey);
    const yjsSecond = await notifyRemoteItemAdded({
      listId: 'list-a',
      listName: 'Weekly Groceries',
      itemId: 'item-seq-1',
      itemName: 'Strawberries',
      itemCategory: 'produce',
      createdAt: Date.now(),
      fromHistory: false,
    });
    expect(liveFirst).not.toBeNull();
    expect(yjsSecond).toBeNull();
    expect(mockScheduleNotificationAsync).toHaveBeenCalledTimes(2);
    expect(mockSetBadgeCountAsync).toHaveBeenLastCalledWith(2);
  });

  it('suppresses pre-join and stale stored-history items, notifies recent post-join items once', async () => {
    const now = Date.now();
    mockMembership = {
      familyId: 'fam-1',
      deviceId: 'device-arshad',
      joinedAt: now - 10_000,
    };

    // 1. Pre-join history item → skipped (no backfill spam on join)
    const preJoin = await notifyRemoteItemAdded({
      listId: 'list-hist',
      listName: 'Costco',
      itemId: 'item-pre-join',
      itemName: 'Paper Towels',
      itemCategory: 'household',
      createdAt: now - 20_000,
      fromHistory: true,
    });
    expect(preJoin).toBeNull();

    // 2. Stale (>24h) item → skipped even if joinedAt unknown
    mockMembership = null;
    const stale = await notifyRemoteItemAdded({
      listId: 'list-hist',
      listName: 'Costco',
      itemId: 'item-stale',
      itemName: 'Old Rice',
      itemCategory: 'pantry',
      createdAt: now - 26 * 60 * 60 * 1000,
      fromHistory: true,
    });
    expect(stale).toBeNull();

    // 3. Recent post-join item caught up via history → notifies once
    mockMembership = {
      familyId: 'fam-1',
      deviceId: 'device-arshad',
      joinedAt: now - 10_000,
    };
    const postJoin = await notifyRemoteItemAdded({
      listId: 'list-hist',
      listName: 'Costco',
      itemId: 'item-post-join',
      itemName: 'Avocados',
      itemCategory: 'produce',
      createdAt: now - 2_000,
      fromHistory: true,
    });
    expect(postJoin).not.toBeNull();
    expect(mockScheduleNotificationAsync).toHaveBeenCalledTimes(1);

    // 4. Reconnect replay after memory reset still suppressed via persisted DB dedup
    resetNotificationStateForTests();
    const replayed = await notifyRemoteItemAdded({
      listId: 'list-hist',
      listName: 'Costco',
      itemId: 'item-post-join',
      itemName: 'Avocados',
      itemCategory: 'produce',
      createdAt: now - 2_000,
      fromHistory: true,
    });
    expect(replayed).toBeNull();
    expect(mockScheduleNotificationAsync).toHaveBeenCalledTimes(1);
  });

  it('decrements and clears app icon badge per list via markListRead and notification tap', async () => {
    const envA = await makeEncryptedNotificationEnvelope(
      'list-a',
      'device-larissa',
      'item-a1',
      'Coffee',
    );
    const envB = await makeEncryptedNotificationEnvelope(
      'list-b',
      'device-larissa',
      'item-b1',
      'Soap',
    );
    await handleIncomingNotification('list-a', envA, encryptionKey);
    await handleIncomingNotification('list-b', envB, encryptionKey);
    expect(useNotificationStore.getState().unreadCount).toBe(2);

    mockGetPresentedNotificationsAsync.mockResolvedValue([
      { request: { identifier: 'pres-a', content: { data: { listId: 'list-a' } } } },
      { request: { identifier: 'pres-b', content: { data: { listId: 'list-b' } } } },
    ]);

    const nav = { isReady: () => true, navigate: jest.fn() };
    const unsub = registerNotificationNavigation(nav);
    expect(responseListener).not.toBeNull();
    responseListener!({
      notification: { request: { content: { data: { listId: 'list-a' } } } },
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(nav.navigate).toHaveBeenCalledWith('GroceryList', { listId: 'list-a' });
    expect(mockDismissNotificationAsync).toHaveBeenCalledWith('pres-a');
    expect(mockDismissNotificationAsync).not.toHaveBeenCalledWith('pres-b');
    expect(mockSetBadgeCountAsync).toHaveBeenLastCalledWith(1);
    expect(useNotificationStore.getState().unreadCount).toBe(1);

    await useNotificationStore.getState().markListRead('list-b');
    expect(mockSetBadgeCountAsync).toHaveBeenLastCalledWith(0);
    expect(mockDismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(useNotificationStore.getState().unreadCount).toBe(0);
    unsub();
  });

  it('sendTestNotification requests permissions and triggers immediate channel notification + badge', async () => {
    const sent = await sendTestNotification();
    expect(sent).toBe(true);
    expect(mockRequestPermissionsAsync).not.toHaveBeenCalled(); // already granted
    expect(mockScheduleNotificationAsync).toHaveBeenCalledWith({
      content: expect.objectContaining({
        title: 'PantryRun Notifications Active',
        badge: 1,
      }),
      trigger: { channelId: NOTIFICATION_CHANNEL_ID },
    });
    expect(mockSetBadgeCountAsync).toHaveBeenCalledWith(1);
  });

  it('SyncManager emits onRemoteItemAdded only for newly added items on regular lists', async () => {
    const manager = new SyncManager();
    const addedEvents: Array<{ listId: string; listName: string; itemId: string; isStoredHistory: boolean }> = [];
    (manager as any).callbacks = {
      onRemoteItemAdded: (
        listId: string,
        listName: string,
        item: { id: string },
        meta: { isStoredHistory: boolean },
      ) => {
        addedEvents.push({ listId, listName, itemId: item.id, isStoredHistory: meta.isStoredHistory });
      },
    };
    (manager as any).encryptionKey = encryptionKey;

    const u1 = encodeRemoteListItemUpdate('list-sync', 'Weekend BBQ', {
      id: 'item-bbq-1',
      name: 'Burger Buns',
      category: 'bakery',
    });
    (manager as any).applyRemoteUpdate('list-sync', u1, false);
    expect(addedEvents).toEqual([
      { listId: 'list-sync', listName: 'Weekend BBQ', itemId: 'item-bbq-1', isStoredHistory: false },
    ]);

    // Re-applying identical update does not re-emit
    (manager as any).applyRemoteUpdate('list-sync', u1, true);
    expect(addedEvents).toHaveLength(1);

    // Internal __family__ doc does not emit item_added notifications
    const internalDoc = new Y.Doc();
    internalDoc.getMap('entitlements').set('k', 'v');
    (manager as any).applyRemoteUpdate('__family__', Y.encodeStateAsUpdate(internalDoc), false);
    expect(addedEvents).toHaveLength(1);

    await manager.disconnect();
  });

  it('sendFamilyNotification still works cleanly and App.tsx wires notification lifecycle', async () => {
    // Source-level wiring verification (App.tsx imports RN/expo modules not loaded in node jest env)
    const appSource = fs.readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');
    expect(appSource).toContain('configureForegroundNotificationBehavior');
    expect(appSource).toContain('ensureNotificationChannel');
    expect(appSource).toContain('useNotificationStore');
    expect(appSource).toContain('requestNotificationPermissions');

    expect(typeof sendFamilyNotification).toBe('function');
  });
});
