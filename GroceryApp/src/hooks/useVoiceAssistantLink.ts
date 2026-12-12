/**
 * useVoiceAssistantLink — state + handlers for linking a voice assistant
 * (Alexa / Home Assistant). Extracted from SettingsScreen; the privacy notice
 * alert is unchanged.
 *
 * The relay never holds the assistant private key (sealed RSA-OAEP custody;
 * see assistant-keygen.js). Linking shows an explicit in-app privacy
 * disclosure and requires user confirmation before sealing the family key
 * for the voice assistant webhook.
 */

import { useCallback, useState } from 'react';
import { Alert } from '../components/dialog/dialogStore';

import { getRelayHttpBaseUrl } from '../pricing/relay-client';
import { SUPPORT_HINT } from '../content/supportHint';

export const VOICE_ASSISTANT_LINKING_ENABLED = true;

export function useVoiceAssistantLink() {
  const [voicePairingCode, setVoicePairingCodeState] = useState('');
  const [linkingVoice, setLinkingVoice] = useState(false);

  const setVoicePairingCode = useCallback((v: string) => {
    setVoicePairingCodeState(v.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 16));
  }, []);

  const performVoiceLink = useCallback(async () => {
    setLinkingVoice(true);
    try {
      const { linkVoiceAssistantWithCode } = await import('../voice/voiceLinkHandler');
      // Shared helper: appends the port only when the URL carries none.
      const result = await linkVoiceAssistantWithCode(voicePairingCode, getRelayHttpBaseUrl() ?? '');
      if (!result.ok) {
        console.warn('[useVoiceAssistantLink:LinkVoice] link failed:', result.error);
        Alert.alert(
          'Error Linking Assistant',
          "We couldn't link your voice assistant. Check the pairing code and try again." + SUPPORT_HINT,
        );
        return;
      }
      Alert.alert(
        'Voice Assistant Linked',
        'Alexa or Home Assistant is securely linked. Items it adds will sync to every connected family device.',
        [{ text: 'OK', onPress: () => setVoicePairingCodeState('') }],
      );
    } catch (err) {
      console.error('[useVoiceAssistantLink:LinkVoice]', err);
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
      'Link Voice Assistant?',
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

  return {
    voicePairingCode,
    setVoicePairingCode,
    linkingVoice,
    handleLinkVoice,
  };
}
