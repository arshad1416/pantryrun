/**
 * Rage-tap detection. Kept free of React Native imports so it can be tested
 * without a renderer; `TouchObserver` feeds it real touches.
 *
 * Three or more taps on the same screen, within 1.5 s and 40 px of the latest
 * tap, fire one `rage-tap` event and clear the burst so a fourth tap does not
 * immediately fire again.
 */

export const RAGE_TAP_COUNT = 3;
export const RAGE_TAP_WINDOW_MS = 1_500;
export const RAGE_TAP_DISTANCE_PX = 40;

export interface TapPoint {
  t: number;
  x: number;
  y: number;
  screen: string;
}

export interface RageTapDetectorOptions {
  now?: () => number;
  onRageTap: (screen: string, x: number, y: number) => void;
}

export interface RageTapDetector {
  tap: (screen: string, x: number, y: number) => void;
  reset: () => void;
  size: () => number;
}

/**
 * Always false: the observer watches touches but never claims the responder,
 * so the app's own buttons keep working exactly as before.
 */
export function shouldCaptureTap(): boolean {
  return false;
}

export function isNear(a: TapPoint, b: Pick<TapPoint, 'x' | 'y'>): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= RAGE_TAP_DISTANCE_PX;
}

export function createRageTapDetector(options: RageTapDetectorOptions): RageTapDetector {
  let taps: TapPoint[] = [];

  return {
    tap(screen, x, y) {
      const now = options.now?.() ?? Date.now();
      taps = taps.filter(
        (point) => point.screen === screen && now - point.t <= RAGE_TAP_WINDOW_MS,
      );
      const next: TapPoint = { t: now, x, y, screen };
      const cluster = taps.filter((point) => isNear(point, next));
      cluster.push(next);
      if (cluster.length >= RAGE_TAP_COUNT) {
        taps = [];
        options.onRageTap(screen, Math.round(x), Math.round(y));
        return;
      }
      taps.push(next);
    },
    reset() {
      taps = [];
    },
    size() {
      return taps.length;
    },
  };
}
