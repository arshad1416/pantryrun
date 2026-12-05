/**
 * Over-the-air (OTA) in-app updates via `expo-updates`.
 *
 * Checks EAS Update in the background on app launch and foreground resume,
 * downloads any compatible JS/asset update silently, and prompts the user
 * with a clean "Update Ready → Restart Now" dialog.
 *
 * Never blocks app startup, never throws on offline / dev / Jest environments,
 * and deduplicates concurrent or overly frequent checks.
 */

export type AlertButton = {
  text?: string;
  onPress?: () => void;
  style?: 'default' | 'cancel' | 'destructive';
};

export type AlertFn = (
  title: string,
  message?: string,
  buttons?: AlertButton[],
) => void;

function loadDefaultAlert(): AlertFn {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const rn = require('react-native') as { Alert?: { alert?: AlertFn } };
    if (rn?.Alert?.alert) return rn.Alert.alert.bind(rn.Alert);
  } catch {
    // Non-RN test environment
  }
  return () => {};
}

export interface ExpoUpdatesLike {
  isEnabled?: boolean;
  channel?: string | null;
  runtimeVersion?: string | null;
  updateId?: string | null;
  checkForUpdateAsync: () => Promise<{ isAvailable: boolean }>;
  fetchUpdateAsync: () => Promise<{ isNew?: boolean }>;
  reloadAsync: () => Promise<void>;
}

export type UpdateCheckOutcome =
  | 'disabled'
  | 'throttled'
  | 'in_flight'
  | 'dismissed'
  | 'up_to_date'
  | 'prompted'
  | 'error';

const AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

let inFlight = false;
let hasAutoChecked = false;
let lastAutoCheckAt = 0;
let dismissedInSession = false;

/** Reset internal throttle/in-flight state (for tests). */
export function _resetUpdateCheckStateForTests(): void {
  inFlight = false;
  hasAutoChecked = false;
  lastAutoCheckAt = 0;
  dismissedInSession = false;
}

function loadExpoUpdates(): ExpoUpdatesLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-updates') as ExpoUpdatesLike;
  } catch {
    return null;
  }
}

export function getUpdateChannelInfo(
  updatesModule?: ExpoUpdatesLike | null,
): { enabled: boolean; channel: string | null; runtimeVersion: string | null } {
  const mod = updatesModule === undefined ? loadExpoUpdates() : updatesModule;
  if (!mod || !mod.isEnabled) {
    return { enabled: false, channel: null, runtimeVersion: null };
  }
  return {
    enabled: true,
    channel: mod.channel ?? null,
    runtimeVersion: mod.runtimeVersion ?? null,
  };
}

/**
 * Check for an OTA update, download it if available, and prompt the user
 * to restart the app to apply it.
 */
export async function checkAndPromptForUpdate(options?: {
  /** If true (default), stay silent when up-to-date or offline. */
  silent?: boolean;
  /** Injectable module for unit tests. */
  updatesModule?: ExpoUpdatesLike | null;
  /** Injectable Alert.alert for unit tests. */
  alertFn?: AlertFn;
  /** Injectable clock for unit tests. */
  now?: () => number;
}): Promise<UpdateCheckOutcome> {
  const silent = options?.silent ?? true;
  const alertFn = options?.alertFn ?? loadDefaultAlert();
  const now = options?.now ?? Date.now;

  if (inFlight) {
    return 'in_flight';
  }

  if (silent && dismissedInSession) {
    return 'dismissed';
  }

  const currentTs = now();
  if (
    silent &&
    hasAutoChecked &&
    currentTs >= lastAutoCheckAt &&
    currentTs - lastAutoCheckAt < AUTO_CHECK_INTERVAL_MS
  ) {
    return 'throttled';
  }

  const updates =
    options?.updatesModule === undefined ? loadExpoUpdates() : options.updatesModule;

  if (!updates || !updates.isEnabled) {
    if (!silent) {
      alertFn(
        'Updates Unavailable',
        'Over-the-air updates are disabled in this build (development or offline QA build).',
      );
    }
    return 'disabled';
  }

  inFlight = true;
  if (silent) {
    hasAutoChecked = true;
    lastAutoCheckAt = currentTs;
  }

  try {
    const check = await updates.checkForUpdateAsync();
    if (!check || !check.isAvailable) {
      if (!silent) {
        alertFn('Up to Date', 'You are already running the latest version of PantryRun.');
      }
      return 'up_to_date';
    }

    const fetched = await updates.fetchUpdateAsync();
    if (fetched && fetched.isNew === false) {
      if (!silent) {
        alertFn('Up to Date', 'You are already running the latest version of PantryRun.');
      }
      return 'up_to_date';
    }

    alertFn(
      'Update Ready',
      'A new PantryRun update has been downloaded. Restart now to apply it?',
      [
        {
          text: 'Later',
          style: 'cancel',
          onPress: () => {
            dismissedInSession = true;
          },
        },
        {
          text: 'Restart Now',
          onPress: () => {
            updates.reloadAsync().catch((err) => {
              console.warn('[ota] reloadAsync failed:', err);
            });
          },
        },
      ],
    );
    return 'prompted';
  } catch (err) {
    console.warn('[ota] update check failed:', err);
    import('../services/betaErrorLogger')
      .then(({ reportBetaError }) => reportBetaError('ota', err, false))
      .catch(() => {});
    if (!silent) {
      alertFn(
        'Update Check Failed',
        'Could not check for updates right now. Make sure you are online and try again.',
      );
    }
    return 'error';
  } finally {
    inFlight = false;
  }
}
