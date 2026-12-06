/**
 * Pure rules for the first-run Welcome flow. Kept free of React and storage
 * so they can be unit-tested.
 */

export interface WelcomeInput {
  /** settings.hasCompletedWelcome (undefined on installs that predate it). */
  hasCompletedWelcome: boolean | undefined;
  /** Non-deleted lists on this device. */
  listCount: number;
  /** Members of this device's family (the user counts as one). */
  familyMemberCount: number;
}

/**
 * Show Welcome only to a genuinely new user. Anyone who already has a list or
 * belongs to a multi-member family is an existing user and never sees it.
 */
export function shouldShowWelcome(input: WelcomeInput): boolean {
  if (input.hasCompletedWelcome === true) return false;
  if (input.listCount > 0) return false;
  if (input.familyMemberCount > 1) return false;
  return true;
}

/** How long the recovery banner waits after Welcome if the list stays empty. */
export const RECOVERY_PROMPT_DEFER_MS = 24 * 60 * 60 * 1000;

export interface RecoveryDeferralInput {
  /** settings.welcomeCompletedAt (epoch ms); unset for existing users. */
  welcomeCompletedAt: number | undefined;
  /** True when any list holds at least one item. */
  hasAnyItem: boolean;
  now: number;
}

/**
 * True while the "back up your recovery words" banner should stay hidden:
 * only for a user who just finished Welcome, has added nothing yet, and is
 * within 24 hours. The words stay reachable from Settings at all times, and
 * the banner appears as soon as either condition ends.
 */
export function isRecoveryPromptDeferred(input: RecoveryDeferralInput): boolean {
  const { welcomeCompletedAt, hasAnyItem, now } = input;
  if (typeof welcomeCompletedAt !== 'number') return false;
  if (hasAnyItem) return false;
  return now - welcomeCompletedAt < RECOVERY_PROMPT_DEFER_MS;
}
