/**
 * ImportListSheet — paste a Google Keep list and add its items.
 *
 * Keep has no consumer API, so the flow is: in Keep, ⋮ → Send → Copy to
 * clipboard; paste here. The preview shows what will be added, which store
 * heading each item was under, which items are a different variant of
 * another line or of something already on the list, and what was skipped
 * (ticked in Keep — named, so they can be added as checked — duplicates,
 * already on this list) before anything is written.
 */

import React, { useMemo, useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Modal,
  KeyboardAvoidingView,
  Platform,
  Switch,
  ActivityIndicator,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import { useGroceryStore } from '../state/useGroceryStore';
import { useFamilyStore } from '../state/useFamilyStore';
import { useActiveTheme } from '../state/useThemeStore';
import { themeColors } from '../components/groceryTheme';
import { parseKeepList, type SkipReason } from '../import/keep';
import { selectBasketItems } from '../pricing/basket';
import { inferCategory } from '../utils/inferCategory';
import { friendlyError } from '../utils/friendlyError';
import type { GroceryCategory } from '../types';
import { fonts } from '../components/typography';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface ImportListSheetProps {
  visible: boolean;
  listId: string;
  onClose: () => void;
  /** Called with the IDs of the items added (for undo) */
  onImported?: (itemIds: string[]) => void;
}

const SKIP_LABELS: Record<SkipReason, string> = {
  ticked: 'ticked in Keep',
  duplicate: 'listed twice',
  already_on_list: 'already on this list',
  not_an_item: 'not an item',
};

export default function ImportListSheet({ visible, listId, onClose, onImported }: ImportListSheetProps) {
  const addItem = useGroceryStore((s) => s.addItem);
  const items = useGroceryStore((s) => s.items);
  const activeMemberId = useFamilyStore((s) => s.activeMemberId);
  const familyMembers = useFamilyStore((s) => s.members);
  const activeTheme = useActiveTheme();
  const theme = themeColors[activeTheme];
  const insets = useSafeAreaInsets();

  const [text, setText] = useState('');
  const [includeChecked, setIncludeChecked] = useState(false);
  const [importing, setImporting] = useState(false);

  const existingItems = useMemo(
    () => selectBasketItems(items, listId).map((i) => ({ name: i.name, notes: i.notes })),
    [items, listId],
  );
  const result = useMemo(
    () => parseKeepList(text, { includeChecked, existingItems }),
    [text, includeChecked, existingItems],
  );

  // Ticked lines are named (not just counted) so the person can see what
  // the switch below would add as already-checked items.
  const tickedLines = useMemo(
    () => result.skipped.filter((s) => s.reason === 'ticked').map((s) => s.text),
    [result.skipped],
  );
  const skippedSummary = useMemo(() => {
    const counts = new Map<SkipReason, number>();
    for (const s of result.skipped) {
      if (s.reason !== 'ticked') counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
    }
    return Array.from(counts, ([reason, n]) => `${n} ${SKIP_LABELS[reason]}`).join(' · ');
  }, [result.skipped]);
  const conflictCount = result.items.filter((i) => i.variantConflicts?.length).length;

  const handleClose = useCallback(() => {
    setText('');
    setIncludeChecked(false);
    onClose();
  }, [onClose]);

  const handleImport = useCallback(async () => {
    if (result.items.length === 0) return;
    setImporting(true);
    try {
      const listItems = Object.values(items).filter((i) => i.listId === listId);
      const familyId =
        listItems[0]?.familyId ?? Object.values(familyMembers)[0]?.familyId ?? '';
      let sortOrder = listItems.length > 0 ? Math.max(...listItems.map((i) => i.sortOrder)) : 0;

      const added: string[] = [];
      for (const item of result.items) {
        sortOrder += 1;
        const created = await addItem(
          {
            listId,
            familyId,
            name: item.name,
            quantity: item.quantity,
            unit: item.unit,
            category: inferCategory(item.name) as GroceryCategory,
            isChecked: item.checked,
            addedBy: activeMemberId ?? 'import',
            sortOrder,
            ...(item.notes ? { notes: item.notes } : {}),
          },
          { silent: true },
        );
        added.push(created.id);
      }
      setText('');
      setIncludeChecked(false);
      onImported?.(added);
    } catch (err) {
      Alert.alert('Import stopped', `${friendlyError(err as Error)}\n\nItems added before the error stay on the list.`);
    } finally {
      setImporting(false);
    }
  }, [result.items, items, listId, familyMembers, addItem, activeMemberId, onImported]);

  const count = result.items.length;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={handleClose}>
      <KeyboardAvoidingView
        style={[styles.container, { backgroundColor: theme.bg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Text style={[styles.title, { color: theme.title }]} accessibilityRole="header">
            Paste a list
          </Text>
          <TouchableOpacity style={styles.close} onPress={handleClose} disabled={importing} accessibilityRole="button">
            <Text style={[styles.closeText, { color: theme.link }]}>Cancel</Text>
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <Text style={[styles.hint, { color: theme.secondaryText }]}>
            In Google Keep, open the list, tap ⋮, Send, then Copy to clipboard. Any list with one item per line works.
            A store heading like "Costco:" becomes a note on the items under it.
          </Text>

          <TextInput
            style={[styles.input, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
            value={text}
            onChangeText={setText}
            placeholder={'Groceries\n☐ green grapes\n☐ 2L milk (lactose free)\nCostco:\n☐ paper towels'}
            placeholderTextColor={theme.secondaryText}
            multiline
            autoCorrect={false}
            autoCapitalize="none"
            textAlignVertical="top"
            accessibilityLabel="Your list"
          />

          <View style={[styles.toggleRow, { borderColor: theme.border }]}>
            <Text style={[styles.toggleLabel, { color: theme.text }]}>Include ticked items</Text>
            <Switch
              value={includeChecked}
              onValueChange={setIncludeChecked}
              trackColor={{ false: theme.control, true: theme.primary }}
              thumbColor="#fff"
              accessibilityLabel="Include ticked items"
            />
          </View>

          {text.trim().length > 0 && (
            <View style={[styles.preview, { backgroundColor: theme.cardBg }]}>
              <Text style={[styles.previewTitle, { color: theme.text }]}>
                {count === 0 ? 'Nothing to add' : `${count} item${count === 1 ? '' : 's'} to add`}
                {result.title ? ` from "${result.title}"` : ''}
              </Text>
              {conflictCount > 0 && (
                <Text style={[styles.warning, { color: theme.unassignedText }]}>
                  {conflictCount === 1 ? '1 item is' : `${conflictCount} items are`} close to something else here or on your list, and will be
                  added separately.
                </Text>
              )}
              {result.items.map((item, idx) => (
                <View key={`${item.name}-${idx}`} style={[styles.previewRow, { borderTopColor: theme.divider }]}>
                  <Text style={[styles.previewName, { color: theme.text }]} numberOfLines={1}>
                    {item.checked ? '☑ ' : ''}
                    {item.name}
                    {item.quantity !== 1 || (item.unit && item.unit !== 'each') ? `  ×${item.quantity}${item.unit && item.unit !== 'each' ? ` ${item.unit}` : ''}` : ''}
                  </Text>
                  {item.notes ? (
                    <Text style={[styles.previewNote, { color: theme.secondaryText }]} numberOfLines={1}>
                      {item.notes}
                    </Text>
                  ) : null}
                  {item.checked ? (
                    <Text style={[styles.previewNote, { color: theme.secondaryText }]}>
                      Added as already checked
                    </Text>
                  ) : null}
                  {item.variantConflicts?.length ? (
                    <Text style={[styles.previewNote, { color: theme.unassignedText }]} numberOfLines={2}>
                      Close to: {item.variantConflicts.join(', ')}
                    </Text>
                  ) : null}
                </View>
              ))}
              {tickedLines.length > 0 ? (
                <Text style={[styles.skipped, { color: theme.secondaryText }]}>
                  Ticked, so not added: {tickedLines.join(', ')}. Turn on "Include ticked items" to add
                  {tickedLines.length === 1 ? ' it' : ' them'} as already checked.
                </Text>
              ) : null}
              {skippedSummary ? (
                <Text style={[styles.skipped, { color: theme.secondaryText }]}>Skipped: {skippedSummary}</Text>
              ) : null}
            </View>
          )}
        </ScrollView>

        <TouchableOpacity
          style={[styles.importBtn, { backgroundColor: theme.primary, marginBottom: 12 + insets.bottom }, count === 0 && { backgroundColor: theme.disabledBg }]}
          onPress={handleImport}
          disabled={count === 0 || importing}
          accessibilityRole="button"
        >
          {importing ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={[styles.importBtnText, count === 0 && { color: theme.secondaryText }]}>
              {count === 0 ? 'Add items' : `Add ${count} item${count === 1 ? '' : 's'}`}
            </Text>
          )}
        </TouchableOpacity>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: 8 },
  title: { fontSize: 26, lineHeight: 34, fontFamily: fonts.extrabold, letterSpacing: -0.3 },
  close: { minHeight: 48, paddingHorizontal: 12, justifyContent: 'center' },
  closeText: { fontSize: 17, fontFamily: fonts.bold },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24 },
  hint: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 23, marginBottom: 14 },
  input: {
    minHeight: 160,
    borderRadius: 14,
    borderWidth: 1.5,
    padding: 14,
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 24,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    marginTop: 4,
  },
  toggleLabel: { fontFamily: fonts.semibold, fontSize: 16 },
  preview: { borderRadius: 20, padding: 16, marginTop: 8 },
  previewTitle: { fontSize: 18, fontFamily: fonts.bold, marginBottom: 6 },
  previewRow: { paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  previewName: { fontFamily: fonts.semibold, fontSize: 16 },
  previewNote: { fontFamily: fonts.regular, fontSize: 14, marginTop: 1 },
  skipped: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginTop: 8 },
  warning: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginBottom: 6 },
  importBtn: { marginHorizontal: 20, marginTop: 12, minHeight: 56, borderRadius: 28, justifyContent: 'center', alignItems: 'center' },
  importBtnText: { color: '#fff', fontSize: 18, fontFamily: fonts.bold},
});
