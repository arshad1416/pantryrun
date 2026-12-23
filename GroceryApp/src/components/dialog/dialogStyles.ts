/**
 * The shared popup look: cream card, deep-green Nunito title, pill buttons.
 * Used by AppDialogHost and by the app's custom confirm modals, so every
 * popup reads as part of the same app.
 */

import type { ThemeColors } from '../groceryTheme';
import { fonts } from '../typography';
import type { DialogButton } from './dialogStore';

export type ButtonVariant = 'primary' | 'destructive' | 'quietDestructive' | 'secondary';

export const dialogMetrics = {
  cardRadius: 24,
  cardPadding: 24,
  cardMaxWidth: 400,
  buttonHeight: 48,
  buttonGap: 12,
} as const;

/** Colours and type for one popup, from the active theme. */
export function dialogStyles(theme: ThemeColors) {
  return {
    overlay: {
      flex: 1,
      backgroundColor: theme.modalOverlay,
      justifyContent: 'center' as const,
      alignItems: 'center' as const,
      paddingHorizontal: 24,
    },
    card: {
      width: '100%' as const,
      maxWidth: dialogMetrics.cardMaxWidth,
      backgroundColor: theme.cardBg,
      borderRadius: dialogMetrics.cardRadius,
      padding: dialogMetrics.cardPadding,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: 0.15,
      shadowRadius: 24,
      elevation: 12,
    },
    title: {
      fontFamily: fonts.extrabold,
      fontSize: 20,
      lineHeight: 26,
      color: theme.title,
    },
    message: {
      fontFamily: fonts.regular,
      fontSize: 15,
      lineHeight: 21,
      color: theme.secondaryText,
      marginTop: 8,
    },
    button: {
      minHeight: dialogMetrics.buttonHeight,
      borderRadius: 999,
      paddingHorizontal: 20,
      paddingVertical: 12,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
    },
    buttonText: {
      fontFamily: fonts.bold,
      fontSize: 16,
      textAlign: 'center' as const,
    },
  };
}

export function buttonColors(
  theme: ThemeColors,
  variant: ButtonVariant,
): { backgroundColor: string; color: string } {
  switch (variant) {
    case 'primary':
      return { backgroundColor: theme.primary, color: theme.onPrimary };
    case 'destructive':
      return { backgroundColor: theme.dangerFill, color: '#FFFFFF' };
    case 'quietDestructive':
      return { backgroundColor: theme.btnBg, color: theme.danger };
    default:
      return { backgroundColor: theme.btnBg, color: theme.btnText };
  }
}

/**
 * Destructive buttons are red, cancel buttons quiet, and the last plain
 * button is the green primary action; any other plain button is quiet.
 */
export function buttonVariant(
  button: DialogButton,
  index: number,
  buttons: DialogButton[],
): ButtonVariant {
  // Four or more is a menu of equals: nothing shouts, and delete is just red text.
  if (buttons.length >= 4) return button.style === 'destructive' ? 'quietDestructive' : 'secondary';
  if (button.style === 'destructive') return 'destructive';
  if (button.style === 'cancel') return 'secondary';
  let lastPlain = -1;
  buttons.forEach((b, i) => {
    if (b.style !== 'cancel' && b.style !== 'destructive') lastPlain = i;
  });
  return index === lastPlain ? 'primary' : 'secondary';
}

/**
 * Layout: one or two buttons sit in a row with the cancel button on the
 * left; three or more stack full width with the cancel button last.
 */
export function orderButtons(buttons: DialogButton[]): {
  layout: 'row' | 'stack';
  ordered: DialogButton[];
} {
  const cancel = buttons.filter((b) => b.style === 'cancel');
  const rest = buttons.filter((b) => b.style !== 'cancel');
  if (buttons.length <= 2) return { layout: 'row', ordered: [...cancel, ...rest] };
  return { layout: 'stack', ordered: [...rest, ...cancel] };
}
