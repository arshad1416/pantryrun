/**
 * Recovery Screen — BIP39 recovery phrase display and recovery.
 *
 * Two modes:
 *  - 'show': Displays the 12-word recovery phrase for the family creator
 *  - 'recover': Allows entering a recovery phrase to restore the master key
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Clipboard,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  generateRecoveryPhrase,
  recoverFromPhrase,
  verifyRecoveryPhrase,
  getStoredRecoveryPhrase,
  RecoveryOverwriteError,
} from '../identity/recovery';
import { getMasterKey } from '../crypto/index';
import { pickWordPositions, wrongWordPositions } from '../identity/wordCheck';
import { afterFamilyKeyRecovered, rejoinAfterRecovery, restoreOutcomeCopy } from '../identity/postRecovery';
import { confirmKeyReplacement } from './confirmKeyReplacement';
import { updateSettings } from '../config/settings';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/deepLinks';
import FormScrollView from '../components/FormScrollView';
import { PageButton, PageCard, PageHeader, PageInput, PageText, usePageTheme } from '../components/PageKit';
import { fonts } from '../components/typography';

// ─── Props ──────────────────────────────────────────────────────────────────

type Props = NativeStackScreenProps<RootStackParamList, 'Recovery'>;

// ─── Main Screen ─────────────────────────────────────────────────────────────

export default function RecoveryScreen({ navigation, route }: Props) {
  // Determine mode from route params
  const mode = (route.params as any)?.mode ?? 'show';
  const insets = useSafeAreaInsets();
  const theme = usePageTheme();

  const [phrase, setPhrase] = useState('');
  const [phraseInput, setPhraseInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [recovering, setRecovering] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [validationError, setValidationError] = useState('');
  /** Words being asked back; null while the words are shown. */
  const [asked, setAsked] = useState<number[] | null>(null);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [wrong, setWrong] = useState<number[]>([]);

  /**
   * Run recovery, surfacing the one failure that is NOT safe to retry blindly.
   *
   * A wrong phrase whose 4-bit checksum happens to pass decodes to wrong
   * entropy and a wrong key, and writing that key orphans everything already
   * encrypted under the real one — while showing "Recovery Successful".
   * recoverFromPhrase refuses that overwrite; here we ask, once, explicitly.
   *
   * Returns null when the user declines, which is a cancellation rather than
   * a failure and must not be reported as one.
   */
  const runRecovery = useCallback(
    async (trimmed: string, allowOverwrite: boolean): Promise<Uint8Array | null> => {
      try {
        return await recoverFromPhrase(trimmed, { allowOverwrite });
      } catch (err) {
        if (err instanceof RecoveryOverwriteError && !allowOverwrite) {
          const confirmed = await confirmKeyReplacement(err.message);
          if (!confirmed) return null;
          return await recoverFromPhrase(trimmed, { allowOverwrite: true });
        }
        throw err;
      }
    },
    [],
  );

  // Load phrase on mount (show mode)
  useEffect(() => {
    (async () => {
      try {
        if (mode === 'show') {
          // Check if we already have a stored phrase
          const existing = await getStoredRecoveryPhrase();
          if (existing) {
            setPhrase(existing);
          } else if (!(await getMasterKey())) {
            // No key yet (initial setup) — mint the phrase and key together.
            const newPhrase = await generateRecoveryPhrase();
            setPhrase(newPhrase);
          } else {
            // A master key exists but no phrase is stored on this device.
            // recoverFromPhrase() now persists the phrase on join, so this is
            // only reachable on devices that joined before that fix. Raise an
            // actionable error instead of letting generateRecoveryPhrase()
            // throw its opaque "after data has been encrypted" guard.
            throw new Error(
              'No recovery phrase is stored on this device. Re-enter your ' +
              "family's 12 words to keep a copy here.",
            );
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to load recovery phrase';
        Alert.alert("Can't show your words", message);
      } finally {
        setLoading(false);
      }
    })();
  }, [mode]);

  // Handle paste from clipboard
  const handlePaste = useCallback(async () => {
    try {
      const text = await Clipboard.getString();
      if (text) {
        setPhraseInput(text);
        // Auto-validate
        setValidationError('');
      }
    } catch {
      Alert.alert("Couldn't paste", 'Type the words instead.');
    }
  }, []);

  // Handle phrase input change with validation
  const handlePhraseChange = useCallback((text: string) => {
    setPhraseInput(text);
    setValidationError('');

    const words = text.trim().toLowerCase().split(/\s+/);
    if (words.length === 12 && text.trim().length > 0) {
      const valid = verifyRecoveryPhrase(text);
      if (!valid) {
        setValidationError('Those words don\'t match. Check the spelling and the order.');
      }
    }
  }, []);

  // Handle recovery
  const handleRecover = useCallback(async () => {
    const trimmed = phraseInput.trim().toLowerCase();
    if (!trimmed) {
      Alert.alert('Words missing', 'Type your 12 recovery words.');
      return;
    }

    setRecovering(true);
    setValidationError('');

    try {
      const masterKey = await runRecovery(trimmed, false);
      if (!masterKey) {
        // Cancelled at the overwrite confirmation — not an error, not a success.
        return;
      }

      // Rejoin the same family on the server when this phone can tell which
      // family the words belong to (the Apple / Google account backup holds
      // the same phrase). Finishes first, so sync connects with it.
      const outcome = await rejoinAfterRecovery(trimmed);

      // Now that the key exists, hydrate/connect sync immediately (also runs
      // on every app start) and back the restored family's words up to the
      // phone's Apple / Google account. Both fire-and-forget so recovery UX
      // isn't blocked; shared with Welcome's restore (identity/postRecovery).
      afterFamilyKeyRecovered();

      const copy = restoreOutcomeCopy(outcome, 'recovery');
      Alert.alert(copy.title, copy.message, [
        {
          text: 'Continue',
          onPress: () => navigation.navigate('Home'),
        },
      ]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Recovery failed';
      setValidationError(message);
      Alert.alert("Couldn't bring your lists back", message);
    } finally {
      setRecovering(false);
    }
  }, [phraseInput, navigation]);

  // Handle confirmed safe storage — the ONLY place the first-run backup
  // acknowledgement is persisted. Dismissing this screen (back button,
  // backgrounding) must NOT set it, so the Home banner re-surfaces until the
  // user explicitly confirms.
  const handleConfirmed = useCallback(() => {
    setConfirmed(true);
    updateSettings({ recoveryPhraseAcknowledged: true }).catch(() => {
      // Persistence failure just means the banner shows again next launch.
    });
    Alert.alert(
      'All set',
      'Keep the paper somewhere safe. You can see the words again any time under Family.',
      [
        {
          text: 'OK',
          onPress: () => navigation.goBack(),
        },
      ],
    );
  }, [navigation]);

  const startCheck = useCallback(() => {
    setAnswers({});
    setWrong([]);
    setAsked(pickWordPositions(phrase.split(/\s+/).length));
  }, [phrase]);

  const checkWords = useCallback(() => {
    if (!asked) return;
    const missed = wrongWordPositions(phrase, asked, answers);
    setWrong(missed);
    if (missed.length === 0) handleConfirmed();
  }, [asked, answers, phrase, handleConfirmed]);

  // Handle copy to clipboard (with warning)
  const handleCopy = useCallback(async () => {
    Alert.alert(
      'Copy your recovery words?',
      'Other apps on this phone may be able to read what you copy. Paper is safer.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Copy',
          style: 'destructive',
          onPress: async () => {
            try {
              await Clipboard.setString(phrase);
            } catch {
              Alert.alert("Couldn't copy", 'Write the words down instead.');
            }
          },
        },
      ],
    );
  }, [phrase]);

  const title = mode === 'show' ? 'Recovery words' : 'Bring back your lists';

  if (loading) {
    return (
      <View style={[styles.container, styles.loading, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.link} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
    <PageHeader title={title} onBack={() => navigation.goBack()} />
    <FormScrollView style={styles.container} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      {mode === 'show' && asked ? (
        <PageCard title="Check your copy">
          <PageText>Type these words from what you wrote down, to be sure they'll work when you need them.</PageText>
          {asked.map((i) => (
            <View key={i}>
              <Text style={[styles.askLabel, { color: theme.text }]}>Word {i + 1}</Text>
              <PageInput
                value={answers[i] ?? ''}
                onChangeText={(text) => {
                  setAnswers((current) => ({ ...current, [i]: text }));
                  setWrong((current) => current.filter((n) => n !== i));
                }}
                accessibilityLabel={`Word ${i + 1}`}
                autoComplete="off"
                invalid={wrong.includes(i)}
              />
            </View>
          ))}
          {wrong.length > 0 ? (
            <PageText tone="danger">
              {wrong.length === 1
                ? `Word ${wrong[0] + 1} doesn't match. Check what you wrote down.`
                : `Words ${wrong.map((i) => i + 1).join(' and ')} don't match. Check what you wrote down.`}
            </PageText>
          ) : null}
          <PageButton
            label={confirmed ? 'Saved' : 'Check my words'}
            icon={confirmed ? 'checkmark' : undefined}
            onPress={checkWords}
            disabled={confirmed || asked.some((i) => !answers[i]?.trim())}
          />
          <PageButton label="Show the words again" kind="link" onPress={() => setAsked(null)} />
        </PageCard>
      ) : mode === 'show' ? (
        <PageCard title="Write these down">
          <PageText>
            These 12 words, in this order, open your lists on a new phone. Keep them on paper somewhere safe. Nobody at
            PantryRun can reset them for you.
          </PageText>
          {phrase ? (
            <>
              <View style={[styles.words, { backgroundColor: theme.sectionBg }]}>
                {phrase.split(/\s+/).map((word, i) => (
                  <View key={i} style={styles.word} accessible accessibilityLabel={`${i + 1}, ${word}`}>
                    <Text style={[styles.wordNumber, { color: theme.secondaryText }]}>{i + 1}</Text>
                    <Text style={[styles.wordText, { color: theme.text }]}>{word}</Text>
                  </View>
                ))}
              </View>
              <PageText tone="quiet">Anyone with these words can read your lists, so only share them with your family.</PageText>
              <PageButton label="I've written them down" onPress={startCheck} />
              <PageButton label="Copy instead" kind="link" onPress={handleCopy} />
            </>
          ) : (
            <PageButton
              label="Enter my family's words"
              kind="secondary"
              onPress={() => navigation.navigate('Recovery', { mode: 'recover' })}
            />
          )}
        </PageCard>
      ) : (
        <>
          <PageCard title="Type your 12 words">
            <PageText>
              Use the recovery words you wrote down, or ask someone in your family. On their phone they are under Family.
            </PageText>
            <PageInput
              value={phraseInput}
              onChangeText={handlePhraseChange}
              placeholder="First word, second word…"
              accessibilityLabel="Recovery words"
              invalid={!!validationError}
              multiline
              style={styles.phraseInput}
            />
            {validationError ? <PageText tone="danger">{validationError}</PageText> : null}
            <PageButton
              label={recovering ? 'One moment…' : 'Bring back my lists'}
              onPress={handleRecover}
              disabled={!phraseInput.trim()}
              busy={recovering}
            />
            <PageButton label="Paste" kind="link" onPress={handlePaste} />
          </PageCard>
          <PageCard title="Don't have the words?">
            <PageText>Ask a family member to open PantryRun, go to Family and show you their QR code. Scanning it needs no words.</PageText>
            <PageButton label="Get help" kind="link" onPress={() => navigation.navigate('Help')} />
          </PageCard>
        </>
      )}
    </FormScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  loading: { alignItems: 'center', justifyContent: 'center' },
  words: { flexDirection: 'row', flexWrap: 'wrap', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, marginBottom: 12 },
  word: { width: '50%', flexDirection: 'row', alignItems: 'baseline', paddingVertical: 7 },
  wordNumber: { width: 28, fontFamily: fonts.semibold, fontSize: 14 },
  wordText: { flexShrink: 1, fontFamily: fonts.bold, fontSize: 18, lineHeight: 24 },
  askLabel: { fontFamily: fonts.semibold, fontSize: 16, marginBottom: 6 },
  phraseInput: { minHeight: 112, textAlignVertical: 'top' },
});
