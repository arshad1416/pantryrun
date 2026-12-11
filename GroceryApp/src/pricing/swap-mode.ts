/**
 * Smart Swap modes — parsing and capability checks.
 *
 * No imports on purpose: the storage layer reads swap_mode from disk with
 * normalizeSwapMode, and must not pull in the pricing modules.
 */

import type { SwapMode } from '../types';

export const SWAP_MODES: readonly SwapMode[] = ['cheaper', 'fallback', 'both'];

/** The mode, or undefined for anything that is not exactly a known mode. */
export function normalizeSwapMode(value: unknown): SwapMode | undefined {
  return typeof value === 'string' && (SWAP_MODES as readonly string[]).includes(value)
    ? (value as SwapMode)
    : undefined;
}

/** True when the item may get cheaper-brand suggestions. */
export function allowsCheaper(mode: unknown): boolean {
  const m = normalizeSwapMode(mode);
  return m === 'cheaper' || m === 'both';
}

/** True when the item may get out-of-stock substitutes. */
export function allowsFallback(mode: unknown): boolean {
  const m = normalizeSwapMode(mode);
  return m === 'fallback' || m === 'both';
}
