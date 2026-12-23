/**
 * useVoiceAssistantLink — state + handlers for linking a voice assistant
 * (Alexa / Home Assistant).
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
      // What the assistant adds reaches this phone only while its lists sync.
      const { connectToServer } = await import('../identity/serverConnection');
      await connectToServer();
      const { linkVoiceAssistantWithCode } = await import('../voice/voiceLinkHandler');
      // Shared helper: appends the port only when the URL carries none.
      const result = await linkVoiceAssistantWithCode(voicePairingCode, getRelayHttpBaseUrl() ?? '');
      if (!result.ok) {
        console.warn('[useVoiceAssistantLink:LinkVoice] link failed:', result.error);
        Alert.alert(
          "Couldn't link it",
          "Check the code and try again." + SUPPORT_HINT,
        );
        return;
      }
      Alert.alert(
        'Voice assistant linked',
        'What you ask Alexa or Home Assistant to add will show up on everyone\'s phone.',
        [{ text: 'OK', onPress: () => setVoicePairingCodeState('') }],
      );
    } catch (err) {
      console.error('[useVoiceAssistantLink:LinkVoice]', err);
      Alert.alert(
        "Couldn't link it",
        "Please try again." + SUPPORT_HINT,
      );
    } finally {
      setLinkingVoice(false);
    }
  }, [voicePairingCode]);

  const handleLinkVoice = useCallback(() => {
    if (!voicePairingCode || voicePairingCode.length < 6) {
      Alert.alert('Check the code', 'It should be at least 6 letters and numbers.');
      return;
    }

    Alert.alert(
      'Link your voice assistant?',
      'To add what you say, PantryRun\'s voice service gets a copy of your family\'s key. It is used only for that.\n\nTo stop it later, leave the family and start a new one, or write to support.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Link',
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
