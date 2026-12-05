/**
 * Jest mock for expo-notifications (whose published ESM build is untransformed
 * under ts-jest's CommonJS test runner).
 */

export const AndroidImportance = {
  UNKNOWN: 0,
  UNSPECIFIED: 1,
  NONE: 2,
  MIN: 3,
  LOW: 4,
  DEFAULT: 5,
  HIGH: 6,
  MAX: 7,
};

export const AndroidNotificationPriority = {
  MIN: 'min',
  LOW: 'low',
  DEFAULT: 'default',
  HIGH: 'high',
  MAX: 'max',
};

export async function setNotificationChannelAsync(): Promise<null> {
  return null;
}

export async function scheduleNotificationAsync(): Promise<string> {
  return 'mock-notification-id';
}

export async function setBadgeCountAsync(): Promise<boolean> {
  return true;
}

export async function getPermissionsAsync(): Promise<{ status: string }> {
  return { status: 'granted' };
}

export async function requestPermissionsAsync(): Promise<{ status: string }> {
  return { status: 'granted' };
}

export async function getPresentedNotificationsAsync(): Promise<any[]> {
  return [];
}

export async function dismissNotificationAsync(): Promise<void> {}

export async function dismissAllNotificationsAsync(): Promise<void> {}

export async function getLastNotificationResponseAsync(): Promise<any> {
  return null;
}

export function setNotificationHandler(): void {}
export function addNotificationReceivedListener(): { remove: () => void } {
  return { remove: () => {} };
}
export function addNotificationResponseReceivedListener(): { remove: () => void } {
  return { remove: () => {} };
}
