/**
 * Pure gesture math for bidirectional swipe actions on grocery list items:
 *   - Swipe right → Check / Uncheck ('toggle')
 *   - Swipe left  → Delete ('delete')
 *
 * Kept UI-free so gesture thresholds, scroll arbitration, rubber-band
 * clamping, and flick velocity rules are deterministic and unit-testable.
 */

export const SWIPE_ACTIVATE_DX = 12;
export const SWIPE_DIRECTION_RATIO = 1.5;
export const SWIPE_ACTION_THRESHOLD = 80;
export const SWIPE_FLICK_VELOCITY = 0.65;
export const SWIPE_FLICK_MIN_DX = 45;
export const SWIPE_RESISTANCE_START = 110;
export const SWIPE_MAX_RIGHT = 140;
export const SWIPE_MAX_LEFT = 160;

export interface SwipeCapabilities {
  canSwipeLeft: boolean;
  canSwipeRight: boolean;
}

export type SwipeOutcome = 'delete' | 'toggle' | 'cancel';

/**
 * Determine whether a touch movement should claim horizontal swipe control
 * instead of letting the parent vertical SectionList scroll.
 */
export function shouldClaimHorizontalSwipe(
  dx: number,
  dy: number,
  caps: SwipeCapabilities,
): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDx < SWIPE_ACTIVATE_DX || absDx <= absDy * SWIPE_DIRECTION_RATIO) {
    return false;
  }
  return dx < 0 ? caps.canSwipeLeft : caps.canSwipeRight;
}

/**
 * Clamp horizontal translation to enabled swipe directions and apply gentle
 * rubber-band resistance beyond SWIPE_RESISTANCE_START.
 */
export function clampSwipeTranslation(
  dx: number,
  caps: SwipeCapabilities,
): number {
  if (!Number.isFinite(dx) || dx === 0) return 0;
  if (dx > 0) {
    if (!caps.canSwipeRight) return 0;
    if (dx <= SWIPE_RESISTANCE_START) return dx;
    return Math.min(
      SWIPE_MAX_RIGHT,
      SWIPE_RESISTANCE_START + (dx - SWIPE_RESISTANCE_START) * 0.35,
    );
  }
  if (!caps.canSwipeLeft) return 0;
  const abs = -dx;
  if (abs <= SWIPE_RESISTANCE_START) return dx;
  return -Math.min(
    SWIPE_MAX_LEFT,
    SWIPE_RESISTANCE_START + (abs - SWIPE_RESISTANCE_START) * 0.35,
  );
}

/**
 * Resolve what action (if any) should fire on gesture release based on distance
 * or flick velocity.
 */
export function resolveSwipeOutcome(
  dx: number,
  vx: number,
  caps: SwipeCapabilities,
): SwipeOutcome {
  if (!Number.isFinite(dx) || !Number.isFinite(vx)) return 'cancel';
  if (
    caps.canSwipeRight &&
    (dx >= SWIPE_ACTION_THRESHOLD ||
      (dx >= SWIPE_FLICK_MIN_DX && vx >= SWIPE_FLICK_VELOCITY))
  ) {
    return 'toggle';
  }
  if (
    caps.canSwipeLeft &&
    (dx <= -SWIPE_ACTION_THRESHOLD ||
      (dx <= -SWIPE_FLICK_MIN_DX && vx <= -SWIPE_FLICK_VELOCITY))
  ) {
    return 'delete';
  }
  return 'cancel';
}

export const TOAST_SWIPE_ACTIVATE_DY = 12;

/**
 * Require a clear vertical swipe before claiming gestures on UndoToast so taps
 * (and slight thumb drift) on the Undo button are never stolen.
 */
export function shouldClaimToastVerticalSwipe(dx: number, dy: number): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const absDy = Math.abs(dy);
  const absDx = Math.abs(dx);
  return (
    absDy >= TOAST_SWIPE_ACTIVATE_DY && absDy > absDx * SWIPE_DIRECTION_RATIO
  );
}
