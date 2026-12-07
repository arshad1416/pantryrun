/**
 * DeleteConfirmationModal — "Are you sure?" dialog for list deletion.
 *
 * Shows the list name in the title with a warning about family-wide impact.
 * Cancel dismisses; Delete proceeds with the deletion. Uses the shared popup
 * look from ./dialog/dialogStyles.
 */

import React from 'react';
import { View, Text, Pressable, Modal } from 'react-native';
import type { ThemeColors } from './groceryTheme';
import { buttonColors, dialogMetrics, dialogStyles } from './dialog/dialogStyles';

// ─── Props ──────────────────────────────────────────────────────────────────

export interface DeleteConfirmationModalProps {
  visible: boolean;
  listName: string;
  onCancel: () => void;
  onConfirm: () => void;
  theme: ThemeColors;
}

// ─── Component ──────────────────────────────────────────────────────────────

export default function DeleteConfirmationModal({
  visible,
  listName,
  onCancel,
  onConfirm,
  theme,
}: DeleteConfirmationModalProps) {
  if (!visible) return null;

  const styles = dialogStyles(theme);
  const cancel = buttonColors(theme, 'secondary');
  const destroy = buttonColors(theme, 'destructive');

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
      statusBarTranslucent
    >
      <Pressable style={styles.overlay} onPress={onCancel} accessible={false}>
        <Pressable style={styles.card} onPress={() => {}} accessibilityViewIsModal accessible={false}>
          <Text style={styles.title} accessibilityRole="header">
            Delete "{listName}"?
          </Text>
          <Text style={styles.message}>
            This will remove the list for all family members.
          </Text>
          <View style={{ flexDirection: 'row', gap: dialogMetrics.buttonGap, marginTop: 24 }}>
            <Pressable
              style={({ pressed }) => [
                styles.button,
                { flex: 1, backgroundColor: cancel.backgroundColor, opacity: pressed ? 0.8 : 1 },
              ]}
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <Text style={[styles.buttonText, { color: cancel.color }]}>Cancel</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.button,
                { flex: 1, backgroundColor: destroy.backgroundColor, opacity: pressed ? 0.8 : 1 },
              ]}
              onPress={onConfirm}
              accessibilityRole="button"
              accessibilityLabel="Delete"
            >
              <Text style={[styles.buttonText, { color: destroy.color }]}>Delete</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
