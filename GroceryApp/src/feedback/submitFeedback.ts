/**
 * Build and queue a tester feedback report for POST /api/feedback.
 *
 * The report carries the message the user typed, a category, app metadata,
 * the current screen and the last breadcrumbs — never item names, list
 * contents or prices. Screenshots are re-encoded as a JPEG no wider than
 * 1080 px so the relay's 1.5 MB cap is never hit by a modern phone screen.
 */

import { getScreen, snapshot, type Breadcrumb } from '../diagnostics/breadcrumbs';
import { isTesterBuild } from '../diagnostics/consent';
import { enqueueFeedback, type FeedbackReport } from '../diagnostics/queue';

export type FeedbackCategory = 'bug' | 'confusing' | 'idea';

export const FEEDBACK_CATEGORIES: readonly FeedbackCategory[] = ['bug', 'confusing', 'idea'];
export const MAX_FEEDBACK_MESSAGE = 4000;
/** Relay rejects screenshots whose decoded size exceeds this. */
export const MAX_SCREENSHOT_BYTES = Math.floor(1.5 * 1024 * 1024);
export const THANKS_MESSAGE = 'Thanks — sent';

export interface FeedbackInput {
  message: string;
  category: FeedbackCategory;
  /** Local file URI from react-native-view-shot, if one was captured. */
  screenshotUri?: string | null;
  /** Defaults to true; only honoured when a screenshot URI exists. */
  includeScreenshot?: boolean;
}

export interface FeedbackAppInfo {
  appVersion: string;
  buildNumber: string;
  runtimeVersion: string;
  platform: string;
}

export interface SubmitFeedbackDeps {
  prepareScreenshot?: (uri: string) => Promise<string | null | undefined>;
  enqueue?: (payload: FeedbackReport) => Promise<void>;
  appInfo?: Partial<FeedbackAppInfo>;
  breadcrumbs?: Breadcrumb[];
  screen?: string;
  testerBuild?: boolean;
}

export interface SubmitFeedbackResult {
  ok: boolean;
  payload: FeedbackReport | null;
}

async function defaultPrepareScreenshot(uri: string): Promise<string | undefined> {
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
  const result = await manipulateAsync(uri, [{ resize: { width: 1080 } }], {
    compress: 0.6,
    format: SaveFormat.JPEG,
    base64: true,
  });
  return result.base64 ?? undefined;
}

function defaultAppInfo(): FeedbackAppInfo {
  let appVersion = '';
  let buildNumber = '';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Application = require('expo-application') as {
      nativeApplicationVersion?: string | null;
      nativeBuildVersion?: string | null;
    };
    appVersion = Application?.nativeApplicationVersion ?? '';
    buildNumber = Application?.nativeBuildVersion ?? '';
  } catch {
    // expo-application unavailable.
  }

  let runtimeVersion = '';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Updates = require('expo-updates') as { runtimeVersion?: string | null };
    runtimeVersion = Updates?.runtimeVersion ?? '';
  } catch {
    // expo-updates unavailable.
  }

  let platform = 'unknown';
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Platform } = require('react-native') as { Platform?: { OS?: string } };
    if (Platform?.OS === 'android' || Platform?.OS === 'ios') platform = Platform.OS;
  } catch {
    // Non-RN environment.
  }

  return { appVersion, buildNumber, runtimeVersion, platform };
}

/**
 * Validate, enrich and queue a feedback report. Returns ok:false without
 * queueing when the message or category is invalid; a screenshot that cannot
 * be prepared is dropped rather than blocking the report.
 */
export async function submitFeedback(
  input: FeedbackInput,
  deps: SubmitFeedbackDeps = {},
): Promise<SubmitFeedbackResult> {
  const message = typeof input?.message === 'string' ? input.message.trim() : '';
  const category = input?.category;
  if (!message || message.length > MAX_FEEDBACK_MESSAGE) {
    return { ok: false, payload: null };
  }
  if (category !== 'bug' && category !== 'confusing' && category !== 'idea') {
    return { ok: false, payload: null };
  }

  let screenshot: string | null = null;
  if (input.includeScreenshot !== false && input.screenshotUri) {
    try {
      const prepared = await (deps.prepareScreenshot ?? defaultPrepareScreenshot)(
        input.screenshotUri,
      );
      screenshot = typeof prepared === 'string' && prepared ? prepared : null;
      if (screenshot && Math.floor((screenshot.length * 3) / 4) > MAX_SCREENSHOT_BYTES) {
        screenshot = null;
      }
    } catch {
      screenshot = null;
    }
  }

  const app = deps.appInfo
    ? { appVersion: '', buildNumber: '', runtimeVersion: '', platform: 'unknown', ...deps.appInfo }
    : defaultAppInfo();

  const payload: FeedbackReport = {
    message,
    category,
    ...(screenshot ? { screenshot } : {}),
    appVersion: app.appVersion,
    buildNumber: app.buildNumber,
    runtimeVersion: app.runtimeVersion,
    platform: app.platform,
    testerBuild: deps.testerBuild ?? isTesterBuild(),
    screen: deps.screen ?? getScreen(),
    breadcrumbs: deps.breadcrumbs ?? snapshot(),
  };

  try {
    await (deps.enqueue ?? enqueueFeedback)(payload);
    return { ok: true, payload };
  } catch {
    return { ok: false, payload };
  }
}
