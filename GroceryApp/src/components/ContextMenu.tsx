/**
 * ContextMenu — the list actions popup (Rename, Share, Delete List).
 *
 * Opened from a list card's ⋯ button or by long-pressing the card. The menu
 * is anchored to the button (or touch point), measured once it lays out, and
 * then placed so it always sits fully on screen.
 *
 * Styled to match the app's themed popups (dialog/dialogStyles.ts).
 * Tap outside dismisses.
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  StyleSheet,
  TouchableWithoutFeedback,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { ThemeColors } from './groceryTheme';
import { fonts } from './typography';
import { computeMenuPosition, SCREEN_MARGIN, type MenuAnchor } from './menuPosition';

export type { MenuAnchor };

// ─── Props ──────────────────────────────────────────────────────────────────

export interface ContextMenuProps {
  visible: boolean;
  listName: string;
  onDelete: () => void;
  onShare: () => void;
  onRename?: () => void;
  onClose: () => void;
  theme: ThemeColors;
  /** Where the menu opens from (centered if not provided). */
  anchor?: MenuAnchor;
}

const MENU_WIDTH = 200;

// ─── Component ──────────────────────────────────────────────────────────────

export default function ContextMenu({
  visible,
  listName,
  onDelete,
  onShare,
  onRename,
  onClose,
  theme,
  anchor,
}: ContextMenuProps) {
  const screen = useWindowDimensions();
  const [menuSize, setMenuSize] = useState<{ width: number; height: number } | null>(null);

  // Re-measure each time the menu opens (list names differ in width).
  useEffect(() => {
    if (!visible) setMenuSize(null);
  }, [visible]);

  if (!visible) return null;

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!menuSize || menuSize.width !== width || menuSize.height !== height) {
      setMenuSize({ width, height });
    }
  };

  const placement = menuSize
    ? anchor
      ? computeMenuPosition(anchor, menuSize, screen)
      : {
          left: (screen.width - menuSize.width) / 2,
          top: (screen.height - menuSize.height) / 2,
        }
    : { left: 0, top: 0 };

  const runAfterClose = (action: () => void) => () => {
    onClose();
    // Small delay so the modal closes before the next popup or share sheet.
    setTimeout(action, 200);
  };

  const items: Array<{
    key: string;
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    color: string;
    onPress: () => void;
  }> = [
    ...(onRename
      ? [{ key: 'rename', label: 'Rename', icon: 'create-outline' as const, color: theme.text, onPress: onRename }]
      : []),
    { key: 'share', label: 'Share', icon: 'share-social-outline', color: theme.text, onPress: onShare },
    { key: 'delete', label: 'Delete List', icon: 'trash-outline', color: theme.danger, onPress: onDelete },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <TouchableWithoutFeedback onPress={onClose}>
        <View style={[styles.overlay, { backgroundColor: theme.modalOverlay }]}>
          <TouchableWithoutFeedback>
            <View
              onLayout={handleLayout}
              style={[
                styles.menu,
                {
                  backgroundColor: theme.cardBg,
                  maxWidth: screen.width - SCREEN_MARGIN * 2,
                  opacity: menuSize ? 1 : 0,
                },
                placement,
              ]}
            >
              <View style={[styles.menuHeader, { borderBottomColor: theme.border }]}>
                <Text style={[styles.menuHeaderText, { color: theme.title }]} numberOfLines={1}>
                  {listName}
                </Text>
              </View>

              {items.map((item, i) => (
                <React.Fragment key={item.key}>
                  {i > 0 ? <View style={[styles.divider, { backgroundColor: theme.border }]} /> : null}
                  <TouchableOpacity
                    style={styles.menuItem}
                    onPress={runAfterClose(item.onPress)}
                    activeOpacity={0.6}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.label} ${listName}`}
                  >
                    <Ionicons name={item.icon} size={20} color={item.color} />
                    <Text style={[styles.menuItemText, { color: item.color }]}>{item.label}</Text>
                  </TouchableOpacity>
                </React.Fragment>
              ))}
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </Modal>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
  },
  menu: {
    position: 'absolute',
    minWidth: MENU_WIDTH,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 12,
    overflow: 'hidden',
  },
  menuHeader: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  menuHeaderText: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  menuItemText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
});
