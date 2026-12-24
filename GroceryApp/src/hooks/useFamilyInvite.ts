/**
 * useFamilyInvite — state + handlers for inviting someone to the family.
 *
 * Extracted from SettingsScreen (the old "Family Sharing & Invite" section) so
 * the Family tab owns it. Security behaviour is unchanged:
 *  - the key-bearing in-person QR token is ephemeral (never persisted, never
 *    used for remote Share Invite links);
 *  - the QR is never rendered automatically: it is revealed only after the
 *    trust warning, and hides itself again after 2 minutes;
 *  - the auto-hide timer is cleared on unmount.
 *
 * An invite works once and names one family, so every QR and every shared link
 * gets a new one. Keeping one in settings offered codes that had already been
 * used, or that led to a family this phone had since left.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from '../components/dialog/dialogStore';

import { inviteUrl } from '../setup/invite-url';
import { friendlyError } from '../utils/friendlyError';
import { useShareInvite } from './useShareInvite';

/** How long a revealed family QR stays on screen. */
export const FAMILY_QR_AUTO_HIDE_MS = 2 * 60 * 1000;

export const FAMILY_QR_WARNING_TITLE = 'Only show this in person';
export const FAMILY_QR_WARNING_BODY =
  "This QR code lets anyone who scans or photographs it read your family's lists. Only show it to people you trust, in person.";

export function useFamilyInvite() {
  const { shareInvite } = useShareInvite();
  // Carries the family master key for 1-scan in-person joins. In memory only:
  // never persisted, never shared through a remote link.
  const [inPersonQrToken, setInPersonQrToken] = useState<string | null>(null);
  const [showFamilyQr, setShowFamilyQr] = useState(false);
  const familyQrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hideFamilyQr = useCallback(() => {
    if (familyQrTimerRef.current) {
      clearTimeout(familyQrTimerRef.current);
      familyQrTimerRef.current = null;
    }
    setShowFamilyQr(false);
    setInPersonQrToken(null);
  }, []);

  /** A new single-use invite, or null (the reason is already on screen). */
  const createInvite = useCallback(async (): Promise<string | null> => {
    try {
      const { createFamilyInviteLink } = await import('../identity/invite-link');
      const { token, selfEnrollFailed } = await createFamilyInviteLink();
      if (!selfEnrollFailed) return token;
      // They would join, but this phone could not see them or share with them.
      Alert.alert("Couldn't reach PantryRun", 'Check your internet connection and try again.');
    } catch (err) {
      Alert.alert('Could not create invite', friendlyError(err, 'Please try again.'));
    }
    return null;
  }, []);

  const revealFamilyQr = useCallback(async () => {
    const token = await createInvite();
    if (!token) return;
    const { getMasterKey } = await import('../crypto');
    const { attachInPersonFamilyKey } = await import('../identity/invite-link');
    const masterKey = await getMasterKey().catch(() => null);
    setInPersonQrToken(masterKey ? attachInPersonFamilyKey(token, masterKey) : token);
    Alert.alert(FAMILY_QR_WARNING_TITLE, FAMILY_QR_WARNING_BODY, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Show',
        onPress: () => {
          if (familyQrTimerRef.current) clearTimeout(familyQrTimerRef.current);
          setShowFamilyQr(true);
          familyQrTimerRef.current = setTimeout(hideFamilyQr, FAMILY_QR_AUTO_HIDE_MS);
        },
      },
    ]);
  }, [createInvite, hideFamilyQr]);

  useEffect(
    () => () => {
      if (familyQrTimerRef.current) clearTimeout(familyQrTimerRef.current);
    },
    [],
  );

  /** Share a keyless link through the system share sheet. */
  const shareInviteLink = useCallback(async () => {
    const token = await createInvite();
    if (token) await shareInvite(inviteUrl(token));
  }, [createInvite, shareInvite]);

  return {
    showFamilyQr: showFamilyQr && inPersonQrToken !== null,
    qrData: inPersonQrToken ? inviteUrl(inPersonQrToken) : '',
    revealFamilyQr,
    hideFamilyQr,
    shareInviteLink,
  };
}
