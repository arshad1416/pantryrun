/**
 * Palette for the redesigned list rows. Scoped to the list screen's new
 * components rather than added to themeColors, so other screens keep their
 * look. Dark mode reuses the existing dark theme.
 */

import { themeColors } from './groceryTheme';

export interface ListRowPalette {
  pageBg: string;
  cardBg: string;
  text: string;
  secondaryText: string;
  border: string;
  /** Actions: check-off, prices. */
  action: string;
  /** Text/icon colour on top of `action`. */
  onAction: string;
  /** Savings and sale labels. */
  savings: string;
  tileBg: string;
}

export function listRowPalette(isDark: boolean): ListRowPalette {
  if (isDark) {
    const d = themeColors.dark;
    return {
      pageBg: d.bg,
      cardBg: d.cardBg,
      text: d.text,
      secondaryText: d.secondaryText,
      border: d.border,
      action: d.primary,
      onAction: d.bg,
      savings: '#FB8F80',
      tileBg: 'rgba(255, 255, 255, 0.08)',
    };
  }
  return {
    pageBg: '#FAF7F2',
    cardBg: '#FFFFFF',
    text: '#1C2E24',
    secondaryText: '#5F6F66',
    border: '#E6DFD3',
    action: '#15803D',
    onAction: '#FFFFFF',
    savings: '#F97362',
    tileBg: '#F3EEE5',
  };
}
