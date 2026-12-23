/**
 * The phone's "remove animations" setting, watched once for the whole app.
 */

import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

let reduceMotion: boolean | undefined;
const listeners = new Set<(v: boolean) => void>();
let started = false;

function startReduceMotionWatch(): void {
  if (started) return;
  started = true;
  const set = (v: boolean) => {
    reduceMotion = v;
    listeners.forEach((l) => l(v));
  };
  AccessibilityInfo.isReduceMotionEnabled()
    .then(set)
    .catch(() => set(false));
  AccessibilityInfo.addEventListener('reduceMotionChanged', set);
}

/**
 * The OS reduce-motion setting. True until it is known, so nobody sees an
 * animation they asked not to get.
 */
export function useReduceMotion(): boolean {
  startReduceMotionWatch();
  const [value, setValue] = useState<boolean>(reduceMotion ?? true);
  useEffect(() => {
    listeners.add(setValue);
    if (reduceMotion !== undefined) setValue(reduceMotion);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value;
}
