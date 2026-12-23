/**
 * Palette for the redesigned list rows, derived from the shared theme so
 * rows match every other screen in light and dark mode.
 */

import { themeColors } from './groceryTheme';

export interface ListRowPalette {
  pageBg: string;
  cardBg: string;
  text: string;
  secondaryText: string;
  border: string;
  /** Filled controls: the checked circle, the swipe behind a row. */
  action: string;
  /** Green text and icons: prices, swaps. */
  accent: string;
  /** Outline of an empty check circle. */
  control: string;
  /** Text/icon colour on top of `action`. */
  onAction: string;
  /** Savings and sale labels. */
  savings: string;
  tileBg: string;
}

export function listRowPalette(isDark: boolean): ListRowPalette {
  const t = isDark ? themeColors.dark : themeColors.light;
  return {
    pageBg: t.bg,
    cardBg: t.cardBg,
    text: t.text,
    secondaryText: t.secondaryText,
    border: t.border,
    action: t.primary,
    accent: t.link,
    control: t.control,
    onAction: t.onPrimary,
    savings: t.coral,
    tileBg: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F3EEE5',
  };
}
