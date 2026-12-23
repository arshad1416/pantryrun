/**
 * Shared theme colours for every screen. Light follows the redesign mockups
 * (cream, deep green, coral); dark is a warm charcoal version of the same.
 */

export const themeColors = {
  light: {
    // Core brand & background colors
    bg: '#FAF7F2',
    cardBg: '#FFFFFF',
    text: '#1C2E24',
    secondaryText: '#56665D',
    border: '#E6DFD3',
    primary: '#15803D',
    link: '#11703A',             // Green for text and icons
    sale: '#B3402A',             // Sale prices
    control: '#8A8073',          // Empty check circles and switches
    disabledBg: '#E3E1DB',       // Buttons that can't be pressed yet
    headerBg: '#FAF7F2',
    inputBg: '#EEF3EB',
    divider: '#E6DFD3',
    accent: '#F97362',
    danger: '#B91C1C',
    dangerFill: '#DC2626',       // Behind white text
    warning: '#F59E0B',
    info: '#3B82F6',
    btnBg: '#EEF3EB',
    btnText: '#14532D',
    segmentedBg: '#EEF3EB',
    segmentActiveBg: '#15803D',

    tabActiveBg: '#15803D',
    tabInactiveBg: '#EEF3EB',
    tabActiveText: '#FFFFFF',
    tabInactiveText: '#56665D',
    modalOverlay: 'rgba(28, 46, 36, 0.4)',
    voiceBtnBg: '#15803D',
    savingsBg: '#DCFCE7',
    savingsText: '#14532D',
    bestValueBorder: '#15803D',
    bestValueBg: '#DCFCE7',
    bestValueText: '#14532D',
    overlay: 'rgba(28, 46, 36, 0.4)',
    stopBg: '#EEF3EB',
    subtotalBg: '#E4EDE1',
    unassignedBg: '#FEF3C7',
    unassignedBorder: '#F59E0B',
    unassignedText: '#92400E',
    activeBg: '#15803D',
    activeText: '#FFFFFF',
    inactiveBg: '#EEF3EB',
    disabledText: '#A3B3A9',
    card: '#FFFFFF',
    primaryText: '#FFFFFF',
    noteBg: '#F0FDF4',
    noteBorder: '#BBF7D0',
    pillUnselectedBg: '#FFFFFF',
    pillUnselectedBorder: '#DCE5D7',
    pillSelectedBg: '#15803D',
    pillCheapestBg: '#DCFCE7',
    pillCheapestBorder: '#15803D',
    title: '#14532D',            // Deep green for screen titles
    coral: '#F97362',            // Logo sparkles, sale labels
    sectionBg: '#E4EDE1',        // Aisle header pills
    chipBg: '#E8EFE6',           // Store chips
    onPrimary: '#FFFFFF',
  },
  dark: {
    // Core brand & background colors
    bg: '#161412',
    cardBg: '#221F1B',
    text: '#F4EFE7',
    secondaryText: '#A8A196',
    border: '#36322C',
    primary: '#15803D',
    link: '#4ADE80',
    sale: '#FB8F80',
    control: '#8F877B',
    disabledBg: '#36322C',
    headerBg: '#161412',
    inputBg: '#2A2722',
    divider: '#36322C',
    accent: '#FB8F80',
    danger: '#F87171',
    dangerFill: '#DC2626',
    warning: '#FBBF24',
    info: '#3B82F6',
    btnBg: '#2A2722',
    btnText: '#F4EFE7',
    segmentedBg: '#2A2722',
    segmentActiveBg: '#15803D',

    tabActiveBg: '#15803D',
    tabInactiveBg: '#2A2722',
    tabActiveText: '#FFFFFF',
    tabInactiveText: '#A8A196',
    modalOverlay: 'rgba(0, 0, 0, 0.7)',
    voiceBtnBg: '#15803D',
    savingsBg: '#1D3324',
    savingsText: '#86EFAC',
    bestValueBorder: '#16A34A',
    bestValueBg: '#1D3324',
    bestValueText: '#86EFAC',
    overlay: 'rgba(0, 0, 0, 0.7)',
    stopBg: '#2A2722',
    subtotalBg: '#2F3A30',
    unassignedBg: '#422006',
    unassignedBorder: '#F59E0B',
    unassignedText: '#FCD34D',
    activeBg: '#15803D',
    activeText: '#FFFFFF',
    inactiveBg: '#2A2722',
    disabledText: '#5C564D',
    card: '#221F1B',
    primaryText: '#FFFFFF',
    noteBg: '#1D3324',
    noteBorder: '#2F5A3A',
    pillUnselectedBg: '#221F1B',
    pillUnselectedBorder: '#36322C',
    pillSelectedBg: '#15803D',
    pillCheapestBg: '#1D3324',
    pillCheapestBorder: '#16A34A',
    title: '#BBF7D0',
    coral: '#FB8F80',
    sectionBg: '#24302A',
    chipBg: '#2A2722',
    onPrimary: '#FFFFFF',
  },
};

export type ThemeColors = typeof themeColors.light;

export const CATEGORY_COLORS: Record<string, string> = {
  produce: '#16A34A',    // Leaf green for produce
  dairy: '#2563EB',      // Blue for milk/dairy
  meat: '#DC2626',       // Red for meat
  bakery: '#D97706',     // Amber for bakery
  frozen: '#06B6D4',     // Cyan for frozen
  pantry: '#7C3AED',     // Purple for pantry
  beverages: '#B45309',  // Brown for drinks
  other: '#4B5563',      // Gray for other
};

export function getCategoryColor(category: string): string {
  if (category.toLowerCase().startsWith('stop ')) {
    return '#16A34A';
  }
  return CATEGORY_COLORS[category.toLowerCase()] ?? '#4B5563';
}
