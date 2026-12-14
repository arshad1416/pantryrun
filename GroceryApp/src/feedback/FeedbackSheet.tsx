/**
 * Bottom sheet for tester feedback: a required message, a Bug / Confusing /
 * Idea category, and an optional screenshot captured by the feedback button.
 * Sending hands the report to submitFeedback, which queues and delivers it.
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import UndoToast from '../components/UndoToast';
import { themeColors } from '../components/groceryTheme';
import { fonts } from '../components/typography';
import { useActiveTheme } from '../state/useThemeStore';
import {
  FEEDBACK_CATEGORIES,
  MAX_FEEDBACK_MESSAGE,
  THANKS_MESSAGE,
  submitFeedback,
  type FeedbackCategory,
  type FeedbackInput,
  type SubmitFeedbackResult,
} from './submitFeedback';

interface FeedbackSheetProps {
  visible: boolean;
  screenshotUri?: string | null;
  onClose: () => void;
  onSubmit?: (input: FeedbackInput) => Promise<SubmitFeedbackResult>;
}

const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  bug: 'Bug',
  confusing: 'Confusing',
  idea: 'Idea',
};

export default function FeedbackSheet({
  visible,
  screenshotUri,
  onClose,
  onSubmit = submitFeedback,
}: FeedbackSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const theme = themeColors[useActiveTheme()];

  const [lift, setLift] = useState(0);
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [includeScreenshot, setIncludeScreenshot] = useState(true);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  // Edge-to-edge means adjustResize no longer shrinks the window, so lift the
  // sheet by the keyboard height ourselves on Android.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      const computed = Dimensions.get('screen').height - e.endCoordinates.screenY;
      setLift(
        Number.isFinite(computed) && computed > 0
          ? computed
          : e.endCoordinates.height + insets.bottom,
      );
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setLift(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [insets.bottom]);

  useEffect(() => {
    if (!visible) return;
    setMessage('');
    setCategory('bug');
    setIncludeScreenshot(true);
    setSending(false);
    setSent(false);
    setError('');
  }, [visible]);

  const trimmed = message.trim();
  const canSend = trimmed.length > 0 && !sending;

  const handleSend = async () => {
    if (!canSend) return;
    setSending(true);
    setError('');
    const result = await onSubmit({
      message: trimmed,
      category,
      screenshotUri,
      includeScreenshot: includeScreenshot && Boolean(screenshotUri),
    });
    setSending(false);
    if (result.ok) setSent(true);
    else setError('Could not send. Please try again.');
  };

  const finish = () => {
    setSent(false);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={[styles.overlay, { backgroundColor: theme.overlay, paddingBottom: lift }]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.avoider}
        >
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: theme.cardBg,
                paddingBottom: (lift > 0 ? 0 : insets.bottom) + 16,
                maxHeight: Math.max(0, windowHeight - lift - insets.top - 12),
              },
            ]}
          >
            <ScrollView keyboardShouldPersistTaps="handled">
              <View style={styles.header}>
                <Text style={[styles.title, { color: theme.text }]}>Send feedback</Text>
                <TouchableOpacity
                  onPress={onClose}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel feedback"
                >
                  <Text style={[styles.close, { color: theme.secondaryText }]}>✕</Text>
                </TouchableOpacity>
              </View>

              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.inputBg,
                    color: theme.text,
                    borderColor: theme.border,
                  },
                ]}
                value={message}
                onChangeText={setMessage}
                placeholder="What happened or what would you change?"
                placeholderTextColor={theme.secondaryText}
                multiline
                maxLength={MAX_FEEDBACK_MESSAGE}
                textAlignVertical="top"
                accessibilityLabel="Feedback message"
              />

              <View style={styles.categories}>
                {FEEDBACK_CATEGORIES.map((value) => {
                  const selected = category === value;
                  return (
                    <TouchableOpacity
                      key={value}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected ? theme.primary : theme.btnBg,
                          borderColor: selected ? theme.primary : theme.border,
                        },
                      ]}
                      onPress={() => setCategory(value)}
                      accessibilityRole="button"
                      accessibilityLabel={`${CATEGORY_LABELS[value]} category`}
                      accessibilityState={{ selected }}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: selected ? theme.primaryText : theme.btnText },
                        ]}
                      >
                        {CATEGORY_LABELS[value]}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {screenshotUri ? (
                <View style={styles.screenshotRow}>
                  <Image
                    source={{ uri: screenshotUri }}
                    style={[styles.thumbnail, { borderColor: theme.border }]}
                    accessibilityLabel="Screenshot thumbnail"
                  />
                  <View style={styles.switchLabel}>
                    <Text style={[styles.switchTitle, { color: theme.text }]}>
                      Include screenshot
                    </Text>
                    <Text style={[styles.switchHint, { color: theme.secondaryText }]}>
                      Shows the screen you were on
                    </Text>
                  </View>
                  <Switch
                    value={includeScreenshot}
                    onValueChange={setIncludeScreenshot}
                    accessibilityLabel="Include screenshot"
                  />
                </View>
              ) : null}

              {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}

              <View style={styles.actions}>
                <TouchableOpacity
                  style={[styles.button, { backgroundColor: theme.btnBg }]}
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel feedback"
                >
                  <Text style={[styles.buttonText, { color: theme.btnText }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.button,
                    styles.sendButton,
                    {
                      backgroundColor: theme.primary,
                      opacity: canSend ? 1 : 0.5,
                    },
                  ]}
                  onPress={handleSend}
                  disabled={!canSend}
                  accessibilityRole="button"
                  accessibilityLabel="Send feedback"
                  accessibilityState={{ disabled: !canSend }}
                >
                  {sending ? (
                    <ActivityIndicator color={theme.primaryText} />
                  ) : (
                    <Text style={[styles.buttonText, { color: theme.primaryText }]}>Send</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
        {sent ? (
          <UndoToast message={THANKS_MESSAGE} duration={1800} onDismiss={finish} />
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  avoider: { width: '100%' },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: { fontSize: 20, fontFamily: fonts.bold },
  close: { fontSize: 20, fontFamily: fonts.semibold },
  input: {
    minHeight: 110,
    maxHeight: 220,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    fontSize: 15,
    fontFamily: fonts.regular,
  },
  categories: { flexDirection: 'row', gap: 8, marginTop: 14 },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  chipText: { fontSize: 14, fontFamily: fonts.semibold },
  screenshotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    gap: 12,
  },
  thumbnail: { width: 52, height: 52, borderRadius: 8, borderWidth: 1 },
  switchLabel: { flex: 1 },
  switchTitle: { fontSize: 14, fontFamily: fonts.semibold },
  switchHint: { fontSize: 12, fontFamily: fonts.regular, marginTop: 2 },
  error: { fontSize: 13, fontFamily: fonts.regular, marginTop: 12 },
  actions: { flexDirection: 'row', gap: 12, marginTop: 18 },
  button: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButton: { flex: 1.4 },
  buttonText: { fontSize: 15, fontFamily: fonts.bold },
});
