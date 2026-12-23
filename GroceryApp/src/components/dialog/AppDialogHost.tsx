/**
 * Draws Alert.alert requests (from ./dialogStore) as in-app dialogs in the
 * PantryRun look. Mount once, near the root of the app.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { themeColors } from '../groceryTheme';
import { useActiveTheme } from '../../state/useThemeStore';
import {
  DialogButton,
  DialogRequest,
  registerDialogHost,
  resolveDialog,
  subscribeDialogs,
} from './dialogStore';
import {
  buttonColors,
  buttonVariant,
  dialogMetrics,
  dialogStyles,
  orderButtons,
} from './dialogStyles';

export default function AppDialogHost() {
  const [request, setRequest] = useState<DialogRequest | null>(null);
  const theme = themeColors[useActiveTheme()];
  const styles = useMemo(() => dialogStyles(theme), [theme]);
  const { height } = useWindowDimensions();

  useEffect(() => {
    const unregister = registerDialogHost();
    const unsubscribe = subscribeDialogs(setRequest);
    return () => {
      unsubscribe();
      unregister();
    };
  }, []);

  if (!request) return null;

  const { layout, ordered } = orderButtons(request.buttons);
  const cancelButton = request.buttons.find((b) => b.style === 'cancel');
  const cancelable = request.options.cancelable === true;

  const press = (button: DialogButton) => resolveDialog(request.id, button);
  const dismiss = () => resolveDialog(request.id, null);

  // Android back: acts like Cancel, or like the only button; else dismisses
  // only if allowed.
  const onRequestClose = () => {
    if (cancelButton) press(cancelButton);
    else if (request.buttons.length === 1) press(request.buttons[0]);
    else if (cancelable) dismiss();
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onRequestClose}
    >
      <Pressable
        style={styles.overlay}
        onPress={cancelable ? dismiss : undefined}
        accessible={false}
      >
        <Pressable
          style={styles.card}
          onPress={() => {}}
          accessibilityViewIsModal
          accessible={false}
        >
          <Text style={styles.title} accessibilityRole="header">
            {request.title}
          </Text>
          {request.message ? (
            <ScrollView style={{ maxHeight: height * 0.6 }} bounces={false}>
              <Text style={styles.message}>{request.message}</Text>
            </ScrollView>
          ) : null}
          <View
            style={{
              flexDirection: layout === 'row' ? 'row' : 'column',
              gap: layout === 'row' ? dialogMetrics.buttonGap : 10,
              marginTop: 24,
            }}
          >
            {ordered.map((button, index) => {
              const colors = buttonColors(theme, buttonVariant(button, index, ordered));
              const label = button.text ?? 'OK';
              return (
                <Pressable
                  key={`${index}-${label}`}
                  onPress={() => press(button)}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  style={({ pressed }) => [
                    styles.button,
                    layout === 'row' ? { flex: 1 } : null,
                    { backgroundColor: colors.backgroundColor, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Text style={[styles.buttonText, { color: colors.color }]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
