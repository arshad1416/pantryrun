/**
 * NotificationManager — core orchestrator for the family notification system.
 *
 * Responsibilities:
 *  - Encrypt notification payloads (XChaCha20-Poly1305, same as Yjs updates)
 *  - Send encrypted notifications via WebSocket relay
 *  - Receive and decrypt incoming notifications
 *  - Display local notifications via expo-notifications
 *  - Manage badge count
 *
 * Notifications are best-effort: if offline, they're dropped silently.
 * The actual data mutation is persisted via Yjs CRDT sync — notifications
 * are supplementary UI feedback only.
 */

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getDeviceId } from '../identity/device';
import { getDatabase } from '../storage/database';
import type { NotificationPayload, NotificationRecord, NotificationEventType } from '../types/notifications';
import type { EncryptedData } from '../types';

// ─── Lazy sodium import ──────────────────────────────────────────────────────
let sodium: any = null;

async function getSodium(): Promise<any> {
  if (!sodium) {
    const mod = await import('react-native-libsodium');
    sodium = mod.default;
  }
  return sodium;
}

/**
 * XChaCha20-Poly1305 authentication tag length.
 *
 * Hardcoded for the same reason as crypto/index.ts and sync/y-websocket.ts:
 * react-native-libsodium's native surface never declares
 * crypto_aead_xchacha20poly1305_ietf_ABYTES, so reading it gives undefined on
 * device and the envelope splits at NaN — ciphertext comes out empty with
 * cipher||tag in the tag field. The encrypt/decrypt pair here re-concatenates,
 * so nothing broke visibly, but the envelope was mislabelled on every phone.
 */
const ABYTES = 16;

// ─── Notification Channel (Android) ──────────────────────────────────────────

export const NOTIFICATION_CHANNEL_ID = 'pantryrun-family';

let channelPromise: Promise<void> | null = null;

export async function ensureNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (!channelPromise) {
    channelPromise = Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNEL_ID, {
      name: 'Family Updates',
      importance: Notifications.AndroidImportance.HIGH,
      showBadge: true,
      vibrationPattern: [0, 250, 250, 250],
      enableVibrate: true,
      enableLights: true,
      lightColor: '#15803D',
      sound: 'default',
    })
      .then(() => undefined)
      .catch((err) => {
        channelPromise = null;
        throw err;
      });
  }
  await channelPromise;
}

// ─── Permissions ──────────────────────────────────────────────────────────────

export async function getNotificationPermissionStatus(): Promise<
  'granted' | 'denied' | 'undetermined'
> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status === 'granted') return 'granted';
    if (status === 'denied') return 'denied';
    return 'undetermined';
  } catch {
    return 'undetermined';
  }
}

export async function requestNotificationPermissions(): Promise<boolean> {
  await ensureNotificationChannel().catch(() => {});

  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return true;

  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

// ─── Badge Management ─────────────────────────────────────────────────────────

let unreadCount = 0;

/** Initialize badge count from persisted state (call on app start) */
export async function initBadgeCount(count: number): Promise<void> {
  unreadCount = Math.max(0, count);
  try {
    await Notifications.setBadgeCountAsync(unreadCount);
  } catch {
    // Non-fatal on launchers without badge support
  }
}

/** Set the native app icon badge count directly */
export async function setBadgeCount(count: number): Promise<void> {
  unreadCount = Math.max(0, count);
  try {
    await Notifications.setBadgeCountAsync(unreadCount);
  } catch {
    // Non-fatal on launchers without badge support
  }
}

/** Increment badge and persist */
export async function incrementBadge(): Promise<void> {
  unreadCount += 1;
  await setBadgeCount(unreadCount);
}

/** Clear badge (mark all as read) */
export async function clearBadge(): Promise<void> {
  unreadCount = 0;
  try {
    await Notifications.setBadgeCountAsync(0);
  } catch {
    // Non-fatal on launchers without badge support
  }
  try {
    if (typeof Notifications.dismissAllNotificationsAsync === 'function') {
      await Notifications.dismissAllNotificationsAsync();
    }
  } catch {
    // Best-effort drawer cleanup
  }
}

/** Dismiss any currently presented drawer notifications for a given list */
export async function dismissNotificationsForList(listId: string): Promise<void> {
  if (
    typeof Notifications.getPresentedNotificationsAsync !== 'function' ||
    typeof Notifications.dismissNotificationAsync !== 'function'
  ) {
    return;
  }
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const item of presented) {
      const data = item.request?.content?.data as { listId?: string } | undefined;
      if (data?.listId === listId && item.request?.identifier) {
        await Notifications.dismissNotificationAsync(item.request.identifier).catch(() => {});
      }
    }
  } catch {
    // Best-effort drawer cleanup
  }
}

/** Get current unread count */
export function getUnreadCount(): number {
  return unreadCount;
}

// ─── Synchronous Deduplication ────────────────────────────────────────────────

const MAX_DEDUP_KEYS = 500;
const recentNotificationKeys = new Set<string>();

function claimNotificationKey(eventType: NotificationEventType, itemId: string): boolean {
  if (eventType !== 'item_added' || !itemId) return true;
  const key = `${eventType}:${itemId}`;
  if (recentNotificationKeys.has(key)) return false;
  if (recentNotificationKeys.size >= MAX_DEDUP_KEYS) {
    const oldest = recentNotificationKeys.values().next().value;
    if (oldest !== undefined) recentNotificationKeys.delete(oldest);
  }
  recentNotificationKeys.add(key);
  return true;
}

/** Test-only reset for in-memory notification state. */
export function resetNotificationStateForTests(): void {
  recentNotificationKeys.clear();
  unreadCount = 0;
  channelPromise = null;
}

// ─── Send Notification ────────────────────────────────────────────────────────

/**
 * Send a family notification to all paired devices.
 * Called after a local item mutation (add, check, uncheck, delete).
 *
 * Does NOT show a local notification on the sender's device.
 */
export async function sendFamilyNotification(
  eventType: NotificationEventType,
  listId: string,
  listName: string,
  itemId: string,
  itemName: string,
  itemCategory: string,
  encryptionKey: Uint8Array,
): Promise<void> {
  try {
    const deviceId = getDeviceId();
    await getSodium();

    const payload: NotificationPayload = {
      id: await generateNotificationId(),
      eventType,
      timestamp: Date.now(),
      senderDeviceId: deviceId,
      listId,
      listName,
      itemId,
      itemName,
      itemCategory,
    };

    // Encrypt the payload using the same scheme as Yjs updates
    const encrypted = await encryptNotificationPayload(payload, listId, encryptionKey);

    // Send via the sync manager's WebSocket client
    const { syncManager } = await import('../sync/sync-manager');
    syncManager.sendNotification(listId, encrypted);
  } catch (err) {
    // Notifications are best-effort — log and move on
    console.warn('[NotificationManager] Failed to send notification:', err);
  }
}

// ─── Delivery Helper ──────────────────────────────────────────────────────────

/** The name a family member chose, or null when we don't have one. */
async function senderName(deviceId: string): Promise<string | null> {
  try {
    const { useFamilyStore } = await import('../state/useFamilyStore');
    const member = useFamilyStore.getState().members[deviceId];
    return member && member.nameIsSet !== false ? member.displayName || null : null;
  } catch {
    return null;
  }
}

async function deliverLocalNotification(
  record: NotificationRecord,
  options?: { persist?: boolean },
): Promise<NotificationRecord> {
  await ensureNotificationChannel().catch(() => {});

  if (options?.persist !== false) {
    await saveNotificationToDB(record).catch((err) =>
      console.warn('[NotificationManager] Failed to persist notification:', err),
    );
  }

  // Increment BEFORE scheduling so Android NotificationCompat.Builder.setNumber()
  // receives the up-to-date count alongside the drawer entry.
  unreadCount += 1;
  const nextBadge = unreadCount;

  const { title, body } = buildNotificationText(record, await senderName(record.senderDeviceId));
  const content: Notifications.NotificationContentInput = {
    title,
    body,
    data: {
      notificationId: record.id,
      listId: record.listId,
      itemId: record.itemId,
      eventType: record.eventType,
    },
    sound: 'default',
    badge: nextBadge,
    ...(Platform.OS === 'android' && {
      priority: Notifications.AndroidNotificationPriority?.HIGH ?? ('high' as any),
      color: '#15803D',
    }),
  };

  const trigger = (
    Platform.OS === 'android'
      ? { channelId: NOTIFICATION_CHANNEL_ID }
      : null
  ) as Notifications.NotificationTriggerInput;

  await Notifications.scheduleNotificationAsync({ content, trigger });

  try {
    await Notifications.setBadgeCountAsync(nextBadge);
  } catch {
    // Non-fatal on launchers without ShortcutBadger support
  }

  try {
    const { useNotificationStore } = await import('../state/useNotificationStore');
    useNotificationStore.getState().onNotificationReceived(record);
  } catch {
    // Store may not be initialized yet — non-critical
  }

  return record;
}

// ─── Receive & Display Notification ───────────────────────────────────────────

/**
 * Handle an incoming notification from the relay server.
 * Decrypt, persist locally, show system notification, increment badge.
 */
export async function handleIncomingNotification(
  listId: string,
  encryptedPayload: EncryptedData,
  encryptionKey: Uint8Array,
): Promise<NotificationRecord | null> {
  try {
    const payload = await decryptNotificationPayload(encryptedPayload, listId, encryptionKey);

    // Don't show notification for our own actions
    if (payload.senderDeviceId === getDeviceId()) return null;

    // Claim dedup key synchronously before awaiting DB/UI work so a concurrent
    // Yjs remote-update fallback for the same item cannot double-notify.
    if (!claimNotificationKey(payload.eventType, payload.itemId)) return null;

    const record: NotificationRecord = {
      ...payload,
      isRead: false,
    };
    return await deliverLocalNotification(record);
  } catch (err) {
    console.warn('[NotificationManager] Failed to handle incoming notification:', err);
    return null;
  }
}

const HISTORY_NOTIFICATION_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Notify when a new item arrives via remote Yjs CRDT sync (for offline catch-up
 * or voice-assistant additions that do not emit ephemeral relay notification frames).
 * Deduplicates synchronously with live `handleIncomingNotification` and suppresses
 * pre-join / stale historical items.
 */
export async function notifyRemoteItemAdded(params: {
  listId: string;
  listName: string;
  itemId: string;
  itemName: string;
  itemCategory: string;
  /** Which phone added it, when the item says so. */
  addedBy?: string;
  createdAt?: number;
  fromHistory?: boolean;
}): Promise<NotificationRecord | null> {
  try {
    if (!params.listId || !params.itemId || !params.itemName) return null;
    if (!claimNotificationKey('item_added', params.itemId)) return null;

    if (params.fromHistory) {
      if (
        typeof params.createdAt === 'number' &&
        Date.now() - params.createdAt > HISTORY_NOTIFICATION_WINDOW_MS
      ) {
        return null;
      }
      try {
        const { getFamilyMembership } = await import('../identity/family');
        const membership = await getFamilyMembership();
        if (
          membership?.joinedAt &&
          typeof params.createdAt === 'number' &&
          params.createdAt <= membership.joinedAt
        ) {
          return null;
        }
      } catch {
        // Non-fatal if membership check is unavailable
      }
      try {
        const repo = await import('./NotificationRepository');
        if (
          typeof repo.hasNotificationForItem === 'function' &&
          (await repo.hasNotificationForItem('item_added', params.itemId))
        ) {
          return null;
        }
      } catch {
        // Non-fatal if repository check is unavailable
      }
    }

    const record: NotificationRecord = {
      id: await generateNotificationId(),
      eventType: 'item_added',
      timestamp: params.createdAt ?? Date.now(),
      senderDeviceId: params.addedBy || 'remote-sync',
      listId: params.listId,
      listName: params.listName || 'Grocery List',
      itemId: params.itemId,
      itemName: params.itemName,
      itemCategory: params.itemCategory || 'other',
      isRead: false,
    };

    return await deliverLocalNotification(record);
  } catch (err) {
    console.warn('[NotificationManager] Failed to handle remote item notification:', err);
    return null;
  }
}

/**
 * Trigger a local test notification so the user can verify notification bar
 * alerts and app icon badges from Settings.
 */
export async function sendTestNotification(): Promise<boolean> {
  const granted = await requestNotificationPermissions();
  if (!granted) return false;

  const badgeCount = Math.max(unreadCount + 1, 1);
  const content: Notifications.NotificationContentInput = {
    title: 'Notifications are on',
    body: 'When someone in your family adds an item, it shows up here.',
    data: {
      eventType: 'test',
    },
    sound: 'default',
    badge: badgeCount,
    ...(Platform.OS === 'android' && {
      priority: Notifications.AndroidNotificationPriority?.HIGH ?? ('high' as any),
      color: '#15803D',
    }),
  };

  const trigger = (
    Platform.OS === 'android'
      ? { channelId: NOTIFICATION_CHANNEL_ID }
      : null
  ) as Notifications.NotificationTriggerInput;

  await Notifications.scheduleNotificationAsync({ content, trigger });
  try {
    await Notifications.setBadgeCountAsync(badgeCount);
  } catch {
    // Non-fatal on launchers without badge support
  }
  return true;
}

// ─── Display Text Builder ─────────────────────────────────────────────────────

function buildNotificationText(payload: NotificationPayload, who: string | null): { title: string; body: string } {
  const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) + '…' : text);
  const item = clip(payload.itemName, 50);
  const list = clip(payload.listName, 30);

  switch (payload.eventType) {
    case 'item_added':
      return { title: who ? `${who} added ${item}` : `${item} added`, body: list };
    case 'item_checked':
      return { title: who ? `${who} got ${item}` : `${item} is in the cart`, body: list };
    case 'item_unchecked':
      return { title: `${item} is back on the list`, body: list };
    case 'item_deleted':
      return { title: who ? `${who} removed ${item}` : `${item} removed`, body: list };
    case 'list_deleted':
      return { title: `${list} was deleted`, body: who ? `By ${who}` : 'It is gone from every phone in the family.' };
    default:
      return {
        title: `${list} was updated`,
        body: who ? `By ${who}` : 'Open PantryRun to see what changed.',
      };
  }
}

// ─── Encryption Helpers ──────────────────────────────────────────────────────

async function encryptNotificationPayload(
  payload: NotificationPayload,
  listId: string,
  key: Uint8Array,
): Promise<EncryptedData> {
  const s = await getSodium();
  const serialized = JSON.stringify(payload);
  const nonce = s.randombytes_buf(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  // The native binding accepts only a string AAD; libsodium UTF-8 encodes it,
  // so the authenticated bytes match the old TextEncoder output.
  const additionalData = listId;
  const plaintext = new TextEncoder().encode(serialized);
  const cipherWithTag = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext, additionalData, null, nonce, key,
  );
  return {
    ciphertext: s.to_base64(cipherWithTag.slice(0, cipherWithTag.length - ABYTES), s.base64_variants.ORIGINAL),
    iv: s.to_base64(nonce, s.base64_variants.ORIGINAL),
    tag: s.to_base64(cipherWithTag.slice(cipherWithTag.length - ABYTES), s.base64_variants.ORIGINAL),
  };
}

async function decryptNotificationPayload(
  data: EncryptedData,
  listId: string,
  key: Uint8Array,
): Promise<NotificationPayload> {
  const s = await getSodium();
  const nonce = s.from_base64(data.iv, s.base64_variants.ORIGINAL);
  const tag = s.from_base64(data.tag, s.base64_variants.ORIGINAL);
  const ciphertext = s.from_base64(data.ciphertext, s.base64_variants.ORIGINAL);
  const cipherWithTag = new Uint8Array(ciphertext.length + tag.length);
  cipherWithTag.set(ciphertext);
  cipherWithTag.set(tag, ciphertext.length);
  // Native binding: string AAD only (see encryptNotificationPayload).
  const additionalData = listId;
  const plaintext = s.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null, cipherWithTag, additionalData, nonce, key,
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as NotificationPayload;
}

// ─── Local Persistence ────────────────────────────────────────────────────────

async function saveNotificationToDB(record: NotificationRecord): Promise<void> {
  const { saveNotification } = await import('./NotificationRepository');
  await saveNotification(record);
}

async function generateNotificationId(): Promise<string> {
  const s = await getSodium();
  return s.to_base64(
    s.randombytes_buf(16),
    s.base64_variants.ORIGINAL,
  );
}
