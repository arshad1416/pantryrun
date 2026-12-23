/**
 * Holds the launch screen until the first real screen has something to show,
 * so opening the app goes straight from the basket to the list with no blank
 * or "Loading" screen in between.
 */

let settled = false;
const waiting = new Set<() => void>();

/** The first screen is ready to be seen. Later calls do nothing. */
export function launchSettled(): void {
  if (settled) return;
  settled = true;
  waiting.forEach((fn) => fn());
  waiting.clear();
}

/** Runs fn once the first screen is ready, or after maxMs whatever happens. */
export function whenLaunchSettled(fn: () => void, maxMs: number): () => void {
  if (settled) {
    fn();
    return () => {};
  }
  const timer = setTimeout(launchSettled, maxMs);
  waiting.add(fn);
  return () => {
    clearTimeout(timer);
    waiting.delete(fn);
  };
}
