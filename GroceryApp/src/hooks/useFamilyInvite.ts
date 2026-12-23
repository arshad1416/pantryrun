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
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from '../components/dialog/dialogStore';

import { initSettings, getSettings, updateSettings } from '../config/settings';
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
  const [loaded, setLoaded] = useState(false);
  const [pairingCode, setPairingCode] = useState('');
  const [isSelfHosted, setIsSelfHosted] = useState(false);
  // Ephemeral QR token including the family master key for 1-scan in-person joins
  // (never persisted to settings or shared via remote SMS/WhatsApp links).
  const [inPersonQrToken, setInPersonQrToken] = useState<string | null>(null);
  const [showFamilyQr, setShowFamilyQr] = useState(false);
  const familyQrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      await initSettings();
      const s = getSettings();
      if (!active) return;
      setPairingCode(s.pairingCode ?? '');
      setIsSelfHosted(s.hostingTier === 'self_hosted');
      setLoaded(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  const hideFamilyQr = useCallback(() => {
    if (familyQrTimerRef.current) {
      clearTimeout(familyQrTimerRef.current);
      familyQrTimerRef.current = null;
    }
    setShowFamilyQr(false);
  }, []);

  const revealFamilyQr = useCallback(() => {
    Alert.alert(FAMILY_QR_WARNING_TITLE, FAMILY_QR_WARNING_BODY, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Show',
        onPress: () => {
          if (familyQrTimerRef.current) clearTimeout(familyQrTimerRef.current);
          setShowFamilyQr(true);
          familyQrTimerRef.current = setTimeout(() => {
            familyQrTimerRef.current = null;
            setShowFamilyQr(false);
          }, FAMILY_QR_AUTO_HIDE_MS);
        },
      },
    ]);
  }, []);

  useEffect(
    () => () => {
      if (familyQrTimerRef.current) clearTimeout(familyQrTimerRef.current);
    },
    [],
  );

  // Always attach the family master key to the ephemeral on-screen QR token
  // whenever an invite code exists so navigating back never renders a keyless
  // QR code (remote Share Invite links stay keyless).
  useEffect(() => {
    if (!pairingCode) {
      setInPersonQrToken(null);
      return;
    }
    let active = true;
    (async () => {
      try {
        const [{ getMasterKey }, { attachInPersonFamilyKey }] = await Promise.all([
          import('../crypto'),
          import('../identity/invite-link'),
        ]);
        const masterKey = await getMasterKey();
        if (!active) return;
        setInPersonQrToken(masterKey ? attachInPersonFamilyKey(pairingCode, masterKey) : pairingCode);
      } catch {
        if (active) setInPersonQrToken(pairingCode);
      }
    })();
    return () => {
      active = false;
    };
  }, [pairingCode]);

  /**
   * Create a fresh invite. Returns its token, or null on failure. `quiet`
   * skips the "Invite ready" explainer when the caller goes straight on to
   * show the QR or the share sheet (a sync warning is still shown).
   */
  const generateInvite = useCallback(async (opts?: { quiet?: boolean }): Promise<string | null> => {
    try {
      const { createFamilyInviteLink, attachInPersonFamilyKey } = await import('../identity/invite-link');
      const { getMasterKey } = await import('../crypto');
      const { token, selfEnrollFailed } = await createFamilyInviteLink();
      await updateSettings({ pairingCode: token });
      setPairingCode(token);
      const masterKey = await getMasterKey();
      setInPersonQrToken(masterKey ? attachInPersonFamilyKey(token, masterKey) : token);
      if (opts?.quiet && !selfEnrollFailed) return token;
      Alert.alert(
        'Invite ready',
        'On their phone, open PantryRun, go to Family → Join a family and scan the code. It works once, for 7 days.' +
          (selfEnrollFailed
            ? "\n\nThis phone couldn't reach PantryRun just now, so your own changes won't be shared yet. Make a new invite when you're back online."
            : ''),
        [{ text: 'OK' }],
      );
      return token;
    } catch (err) {
      Alert.alert('Could not create invite', friendlyError(err, 'Please try again.'));
      return null;
    }
  }, []);

  /** QR payload: the in-person token (carries the family key) when available. */
  const qrData = pairingCode ? inviteUrl(inPersonQrToken ?? pairingCode) : '';

  /** Share the keyless remote link through the system share sheet. */
  const shareInviteLink = useCallback((freshToken?: string) => {
    if (freshToken) return shareInvite(inviteUrl(freshToken));
    if (!pairingCode) return Promise.resolve();
    return shareInvite(inviteUrl(pairingCode));
  }, [pairingCode, shareInvite]);

  return {
    loaded,
    isSelfHosted,
    hasInvite: pairingCode.length > 0,
    showFamilyQr,
    qrData,
    generateInvite,
    revealFamilyQr,
    hideFamilyQr,
    shareInviteLink,
  };
}
