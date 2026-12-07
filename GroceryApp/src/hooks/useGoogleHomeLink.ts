/**
 * useGoogleHomeLink — state + handlers for linking Google Home / a voice
 * assistant. Extracted from SettingsScreen; the privacy notice alert is
 * unchanged.
 *
 * The relay never holds the assistant private key (sealed RSA-OAEP custody;
 * see assistant-keygen.js). Linking shows an explicit in-app privacy
 * disclosure and requires user confirmation before sealing the family key
 * for the voice assistant webhook.
 */

import { useCallback, useState } from 'react';
import { Linking, Platform } from 'react-native';
import { Alert } from '../components/dialog/dialogStore';

import { getRelayHttpBaseUrl } from '../pricing/relay-client';
import { SUPPORT_HINT } from '../content/supportHint';

export const VOICE_ASSISTANT_LINKING_ENABLED = true;

export function useGoogleHomeLink() {
  const [voicePairingCode, setVoicePairingCodeState] = useState('');
  const [linkingVoice, setLinkingVoice] = useState(false);

  const setVoicePairingCode = useCallback((v: string) => {
    setVoicePairingCodeState(v.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 16));
  }, []);

  const performVoiceLink = useCallback(async () => {
    setLinkingVoice(true);
    try {
      const { linkGoogleHomeWithCode } = await import('../voice/voiceLinkHandler');
      // Shared helper: appends the port only when the URL carries none.
      const result = await linkGoogleHomeWithCode(voicePairingCode, getRelayHttpBaseUrl() ?? '');
      if (!result.ok) {
        console.warn('[useGoogleHomeLink:LinkVoice] link failed:', result.error);
        Alert.alert(
          'Error Linking Assistant',
          "We couldn't link your voice assistant. Check the pairing code and try again." + SUPPORT_HINT,
        );
        return;
      }
      Alert.alert(
        'Google Home Linked',
        'Your smart-home voice assistant is securely linked. Items you add by voice will automatically sync to every connected family device.',
        [{ text: 'OK', onPress: () => setVoicePairingCodeState('') }],
      );
    } catch (err) {
      console.error('[useGoogleHomeLink:LinkVoice]', err);
      Alert.alert(
        'Error Linking Assistant',
        "We couldn't link your voice assistant. Please try again." + SUPPORT_HINT,
      );
    } finally {
      setLinkingVoice(false);
    }
  }, [voicePairingCode]);

  const handleLinkVoice = useCallback(() => {
    if (!voicePairingCode || voicePairingCode.length < 6) {
      Alert.alert('Error', 'Please enter a valid pairing code.');
      return;
    }

    Alert.alert(
      'Link Google Home / Voice Assistant?',
      'Privacy notice: linking a cloud voice assistant seals a copy of your family encryption key for the voice assistant webhook so it can decrypt and add items to your shared list. The relay still cannot decrypt your lists. To stop voice access later, leave the family and set up a new one, or contact support.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'I Understand, Link',
          onPress: () => {
            void performVoiceLink();
          },
        },
      ],
    );
  }, [voicePairingCode, performVoiceLink]);

  const handleOpenGoogleHome = useCallback(async () => {
    const primaryUrl = 'googlehome://';
    const fallbackUrl =
      Platform.OS === 'android'
        ? 'https://play.google.com/store/apps/details?id=com.google.android.apps.chromecast.app'
        : 'https://home.google.com/';
    try {
      const canOpen = await Linking.canOpenURL(primaryUrl);
      await Linking.openURL(canOpen ? primaryUrl : fallbackUrl);
    } catch {
      try {
        await Linking.openURL('https://home.google.com/');
      } catch {
        Alert.alert(
          'Open Google Home',
          'Open the Google Home app on your phone, tap + → Works with Google, search PantryRun and pick it to get your pairing code.',
        );
      }
    }
  }, []);

  return {
    voicePairingCode,
    setVoicePairingCode,
    linkingVoice,
    handleLinkVoice,
    handleOpenGoogleHome,
  };
}
