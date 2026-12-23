/**
 * AddItemSheet — add things to a list, quickly.
 *
 * One box takes anything typed or dictated ("milk", "2 dozen eggs", "milk,
 * bread and bananas"); Enter adds it and the sheet stays open for the next
 * thing. Under it: suggestions while typing, or common items by aisle. The
 * + adds an item as it's usually sold; tapping the item itself opens the
 * detail step (size, brand, aisle). Barcodes and pasted lists start here too.
 */

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Alert } from '../components/dialog/dialogStore';
import AddItemDetail from '../components/AddItemDetail';
import BarcodeScannerScreen from '../components/BarcodeScannerScreen';
import CategoryPill from '../components/CategoryPill';
import ItemIcon from '../components/ItemIcon';
import { themeColors } from '../components/groceryTheme';
import { fonts } from '../components/typography';
import { getSettings } from '../config/settings';
import { findCatalogItem, type CatalogItem } from '../data/groceryCatalog';
import { reportPressError, useTrackedPress } from '../diagnostics/useTrackedPress';
import { useKeyboardLift } from '../hooks/useKeyboardLift';
import { peekShelfPrices, type ShelfPriceRow } from '../pricing/live-prices';
import { ensureBarcodeLookupConsent } from '../services/barcodeConsent';
import { lookupProduct } from '../services/productLookup';
import { addListItem } from '../state/addListItem';
import { useGroceryStore } from '../state/useGroceryStore';
import { useActiveTheme } from '../state/useThemeStore';
import { BUILT_IN_CATEGORIES } from '../types';
import type { ProductInfo } from '../types/product';
import { aisleLabel, draftToItem, initialDraft, type AddItemDraft } from '../utils/addItemDetail';
import { friendlyError } from '../utils/friendlyError';
import { quantityLabel } from '../utils/quantityLabel';
import { catalogLine, parseQuickAdd, suggestItems, type QuickLine } from '../utils/quickAdd';

interface AddItemSheetProps {
  visible: boolean;
  listId: string;
  onClose: () => void;
  /** Open the sheet that adds a pasted list. */
  onImportList?: () => void;
  /** Opened from the mic: explain how to dictate. */
  startWithVoice?: boolean;
}

/** Common items per aisle, in the order people tend to reach for them. */
const COMMON_ITEMS: Record<string, CatalogItem[]> = Object.fromEntries(
  Object.entries({
    produce: ['Bananas', 'Apples', 'Tomatoes', 'Onions', 'Potatoes', 'Lettuce', 'Carrots', 'Avocados'],
    dairy: ['Milk', 'Eggs', 'Butter', 'Cheese', 'Yogurt', 'Cream'],
    meat: ['Chicken Breast', 'Ground Beef', 'Bacon', 'Salmon', 'Ground Turkey'],
    bakery: ['Bread', 'Bagels', 'Tortillas', 'Croissants'],
    frozen: ['Frozen Vegetables', 'Frozen Pizza', 'Ice Cream', 'Frozen Fruit'],
    pantry: ['Pasta', 'Rice', 'Olive Oil', 'Flour', 'Sugar', 'Salt', 'Black Pepper'],
    beverages: ['Coffee', 'Orange Juice', 'Tea', 'Water'],
    other: ['Toilet Paper', 'Paper Towels', 'Dish Soap', 'Trash Bags'],
  }).map(([aisle, names]) => [
    aisle,
    names.map(findCatalogItem).filter((i): i is CatalogItem => i !== null),
  ]),
);

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** "Neilson 2% Milk 4 L" → 4 L. */
function packFrom(product: ProductInfo): { quantity: number; unit: string } | undefined {
  const m = product.quantityLabel?.match(/(\d+(?:\.\d+)?)\s*([a-zA-Z]+)/);
  return m ? { quantity: parseFloat(m[1]), unit: m[2] } : undefined;
}

export default function AddItemSheet({
  visible,
  listId,
  onClose,
  onImportList,
  startWithVoice = false,
}: AddItemSheetProps) {
  const items = useGroceryStore((s) => s.items);
  const deleteItem = useGroceryStore((s) => s.deleteItem);
  const isDark = useActiveTheme() === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;
  const insets = useSafeAreaInsets();
  const lift = useKeyboardLift();
  const input = useRef<TextInput>(null);

  const [text, setText] = useState('');
  const [aisle, setAisle] = useState('produce');
  const [adding, setAdding] = useState(false);
  /** The last thing added while the sheet is open, for the confirmation line. */
  const [added, setAdded] = useState<{ ids: string[]; label: string } | null>(null);

  // Detail step
  const [draft, setDraft] = useState<AddItemDraft | null>(null);
  const [shelfRows, setShelfRows] = useState<ShelfPriceRow[] | null>(null);
  const [scanned, setScanned] = useState<ProductInfo | null>(null);

  // Barcode
  const [scannerOpen, setScannerOpen] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);

  useEffect(() => {
    if (visible) return;
    setText('');
    setAisle('produce');
    setAdding(false);
    setAdded(null);
    setDraft(null);
    setScanned(null);
    setScannerOpen(false);
    setLookingUp(false);
    setScanNote(null);
  }, [visible]);

  // The rows below can fall a moment behind, so they never hold up the typing.
  const shownText = useDeferredValue(text);
  const lines = useMemo(() => parseQuickAdd(shownText), [shownText]);
  const suggestions = useMemo(
    () => suggestItems(shownText).filter((s) => !lines.some((l) => sameName(l.name, s.name))),
    [shownText, lines],
  );
  const onList = useMemo(
    () =>
      new Set(
        Object.values(items)
          .filter((i) => i.listId === listId && !i.isDeleted && !i.isChecked)
          .map((i) => i.name.trim().toLowerCase()),
      ),
    [items, listId],
  );

  const addInner = useCallback(
    async (toAdd: (QuickLine & { imageUrl?: string })[]): Promise<boolean> => {
      if (toAdd.length === 0) return false;
      setAdding(true);
      const ids: string[] = [];
      try {
        for (const line of toAdd) ids.push((await addListItem(listId, line)).id);
        return true;
      } catch (err) {
        // The error is shown below instead of rethrown, so record it here.
        reportPressError('list.addItem', err);
        Alert.alert('Could not add that', friendlyError(err));
        return false;
      } finally {
        if (ids.length > 0) {
          setAdded({ ids, label: ids.length === 1 ? toAdd[0].name : `${ids.length} items` });
        }
        setAdding(false);
      }
    },
    [listId],
  );
  const add = useTrackedPress('list.addItem', addInner);

  // Enter passes what the keyboard has: fast typing can be a few letters ahead
  // of the text on this side.
  const addTyped = useCallback(async (typed: string = text) => {
    const toAdd = parseQuickAdd(typed);
    if (toAdd.length === 0 || adding) return;
    setText('');
    if (!(await add(toAdd))) setText(typed);
  }, [add, adding, text]);

  const addSuggestion = useCallback(
    (item: CatalogItem) => {
      // Finishes the word being typed; anything before the last comma stays.
      setText((t) => t.replace(/[^,;\n]*$/, '').trimEnd());
      void add([catalogLine(item)]);
    },
    [add],
  );

  const undoAdded = useCallback(() => {
    if (!added) return;
    setAdded(null);
    Promise.all(added.ids.map((id) => deleteItem(id))).catch((err: Error) => {
      Alert.alert('Something went wrong', friendlyError(err));
    });
  }, [added, deleteItem]);

  // Prices for the detail step's hint come only from rows already on the
  // phone: opening it never starts a network request.
  const openDetail = useCallback(
    (name: string, given?: Parameters<typeof initialDraft>[1]) => {
      setDraft(initialDraft(name, given));
      try {
        setShelfRows(peekShelfPrices(getSettings().flippFsa));
      } catch {
        setShelfRows(null);
      }
    },
    [],
  );
  const closeDetail = useCallback(() => {
    setDraft(null);
    setScanned(null);
  }, []);

  const addDraft = useCallback(async () => {
    if (!draft) return;
    const line = draftToItem(draft);
    if (!(await add([{ ...line, imageUrl: scanned?.imageUrl }]))) return;
    if (scanned?.brand) {
      import('../pricing/brand-preferences')
        .then(({ learnBrandPreference }) => learnBrandPreference(line.name, scanned.brand, 3))
        .catch(() => {});
    }
    setText('');
    closeDetail();
  }, [add, closeDetail, draft, scanned]);

  // Barcode lookups send the scanned number to Open Food Facts, so the
  // consent prompt (kept as barcodeScanningEnabled) comes before the camera.
  const openScanner = useCallback(() => {
    void ensureBarcodeLookupConsent().then((granted) => {
      if (!granted) return;
      setScanNote(null);
      setScannerOpen(true);
    });
  }, []);

  const handleScanned = useCallback(
    async (barcode: string) => {
      setScannerOpen(false);
      setLookingUp(true);
      try {
        const result = await lookupProduct(barcode);
        if (result.status === 'found') {
          setScanned(result.product);
          openDetail(result.product.productName, { ...packFrom(result.product), brand: result.product.brand });
        } else {
          setScanNote("That barcode isn't in the product list yet. Type the name instead.");
          input.current?.focus();
        }
      } catch {
        setScanNote("Couldn't look that up. Check your connection, or type the name instead.");
      } finally {
        setLookingUp(false);
      }
    },
    [openDetail],
  );

  const renderRow = (key: string, line: QuickLine, onAdd: () => void) => {
    const already = onList.has(line.name.trim().toLowerCase());
    const amount = quantityLabel(line.quantity, line.unit);
    return (
      <View key={key} style={[styles.row, { backgroundColor: theme.cardBg }]}>
        <TouchableOpacity
          style={styles.rowMain}
          onPress={() => openDetail(line.name, line)}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={`${line.name}${amount ? `, ${amount}` : ''}`}
          accessibilityHint="Choose the size, brand and aisle"
        >
          <ItemIcon name={line.name} tileColor={theme.inputBg} />
          <View style={styles.rowText}>
            <Text style={[styles.rowName, { color: theme.text }]} numberOfLines={1}>
              {line.name}
            </Text>
            <Text style={[styles.rowMeta, { color: theme.secondaryText }]} numberOfLines={1}>
              {[amount, already ? 'On your list' : aisleLabel(line.category)].filter(Boolean).join('  ·  ')}
            </Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.rowAdd}
          onPress={onAdd}
          disabled={adding || already}
          accessibilityRole="button"
          accessibilityLabel={already ? `${line.name} is on your list` : `Add ${line.name}`}
        >
          <Ionicons
            name={already ? 'checkmark-circle' : 'add-circle-outline'}
            size={30}
            color={theme.link}
          />
        </TouchableOpacity>
      </View>
    );
  };

  const typing = text.trim().length > 0;
  const typedRows = lines.map((line, i) =>
    renderRow(`typed-${i}`, line, () => (lines.length === 1 ? void addTyped() : void add([line]))),
  );
  // "Mil" isn't a grocery yet: show Milk first, then what was typed.
  const halfTyped = lines.length === 1 && suggestions.length > 0 && !findCatalogItem(lines[0].name);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={draft ? closeDetail : onClose}
    >
      <KeyboardAvoidingView
        style={[styles.container, { backgroundColor: theme.bg, paddingBottom: lift }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {draft ? (
          <AddItemDetail
            draft={draft}
            onChange={setDraft}
            onAdd={addDraft}
            onClose={closeDetail}
            adding={adding}
            isDark={isDark}
            shelfRows={shelfRows}
            imageUrl={scanned?.imageUrl}
          />
        ) : (
          <>
            <View style={[styles.header, { paddingTop: (Platform.OS === 'ios' ? 0 : insets.top) + 12 }]}>
              <Text style={[styles.title, { color: theme.title }]} accessibilityRole="header">
                Add items
              </Text>
              <TouchableOpacity
                style={styles.done}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Done adding"
              >
                <Text style={[styles.doneText, { color: theme.link }]}>Done</Text>
              </TouchableOpacity>
            </View>

            <View style={[styles.inputBar, { backgroundColor: theme.cardBg, borderColor: theme.primary }]}>
              <TextInput
                ref={input}
                style={[styles.input, { color: theme.text }]}
                value={text}
                onChangeText={setText}
                placeholder={startWithVoice ? 'Say or type what you need' : 'Milk, 2 dozen eggs…'}
                placeholderTextColor={theme.secondaryText}
                autoFocus
                autoCapitalize="sentences"
                returnKeyType="done"
                submitBehavior="submit"
                onSubmitEditing={(e) => void addTyped(e.nativeEvent.text)}
                accessibilityLabel="What do you need?"
              />
              {typing && (
                <TouchableOpacity
                  style={[styles.addBtn, { backgroundColor: theme.primary }, lines.length === 0 && styles.dim]}
                  onPress={() => void addTyped()}
                  disabled={adding || lines.length === 0}
                  accessibilityRole="button"
                  accessibilityLabel={lines.length > 1 ? `Add ${lines.length} items` : 'Add'}
                >
                  <Text style={[styles.addBtnText, { color: theme.onPrimary }]}>
                    {lines.length > 1 ? `Add ${lines.length}` : 'Add'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* One line of feedback at a time, always in the same place. */}
            <View style={styles.status} accessibilityLiveRegion="polite">
              {lookingUp ? (
                <>
                  <ActivityIndicator size="small" color={theme.link} />
                  <Text style={[styles.statusText, { color: theme.secondaryText }]}>Looking up that barcode…</Text>
                </>
              ) : scanNote ? (
                <Text style={[styles.statusText, { color: theme.secondaryText }]}>{scanNote}</Text>
              ) : added ? (
                <>
                  <Ionicons name="checkmark-circle" size={18} color={theme.link} />
                  <Text style={[styles.statusText, { color: theme.text }]} numberOfLines={1}>
                    Added {added.label}
                  </Text>
                  <TouchableOpacity
                    onPress={undoAdded}
                    hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                    accessibilityRole="button"
                    accessibilityLabel={`Undo adding ${added.label}`}
                  >
                    <Text style={[styles.undo, { color: theme.link }]}>Undo</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <Text style={[styles.statusText, { color: theme.secondaryText }]}>
                  {startWithVoice
                    ? 'Tap the microphone on your keyboard and say it, like “milk, eggs and bread”.'
                    : 'Add several at once with commas.'}
                </Text>
              )}
            </View>

            <ScrollView
              contentContainerStyle={{ paddingBottom: 24 + (lift > 0 ? 0 : insets.bottom) }}
              keyboardShouldPersistTaps="handled"
            >
              {typing ? (
                <View style={styles.rows}>
                  {halfTyped ? null : typedRows}
                  {suggestions.map((s) => renderRow(s.name, catalogLine(s), () => addSuggestion(s)))}
                  {halfTyped ? typedRows : null}
                </View>
              ) : (
                <>
                  <View style={styles.tools}>
                    <TouchableOpacity
                      style={[styles.tool, { backgroundColor: theme.chipBg }]}
                      onPress={openScanner}
                      accessibilityRole="button"
                    >
                      <Ionicons name="barcode-outline" size={20} color={theme.link} />
                      <Text style={[styles.toolText, { color: theme.text }]}>Scan barcode</Text>
                    </TouchableOpacity>
                    {onImportList && (
                      <TouchableOpacity
                        style={[styles.tool, { backgroundColor: theme.chipBg }]}
                        onPress={onImportList}
                        accessibilityRole="button"
                        accessibilityHint="Paste a list from Google Keep or a message"
                      >
                        <Ionicons name="clipboard-outline" size={20} color={theme.link} />
                        <Text style={[styles.toolText, { color: theme.text }]}>Paste a list</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.aisles}
                  >
                    {BUILT_IN_CATEGORIES.map((cat) => (
                      <CategoryPill
                        key={cat}
                        label={aisleLabel(cat)}
                        isActive={aisle === cat}
                        onPress={() => setAisle(cat)}
                      />
                    ))}
                  </ScrollView>
                  <View style={styles.rows}>
                    {(COMMON_ITEMS[aisle] ?? []).map((c) => renderRow(c.name, catalogLine(c), () => void add([catalogLine(c)])))}
                  </View>
                </>
              )}
            </ScrollView>
          </>
        )}
      </KeyboardAvoidingView>

      {scannerOpen && (
        <View style={StyleSheet.absoluteFill}>
          <BarcodeScannerScreen onScan={handleScanned} onCancel={() => setScannerOpen(false)} />
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 20,
    paddingRight: 8,
    paddingBottom: 8,
  },
  title: { fontFamily: fonts.extrabold, fontSize: 28 },
  done: { minHeight: 48, minWidth: 64, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  doneText: { fontFamily: fonts.bold, fontSize: 17 },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    marginHorizontal: 16,
    borderRadius: 28,
    borderWidth: 2,
    paddingLeft: 18,
    paddingRight: 6,
  },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 18, paddingVertical: 10 },
  addBtn: { minHeight: 40, borderRadius: 20, paddingHorizontal: 18, justifyContent: 'center' },
  addBtnText: { fontFamily: fonts.bold, fontSize: 16 },
  dim: { opacity: 0.5 },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 20,
  },
  statusText: { flexShrink: 1, fontFamily: fonts.regular, fontSize: 14, lineHeight: 19 },
  undo: { fontFamily: fonts.bold, fontSize: 15 },
  tools: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingBottom: 14 },
  tool: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: 24,
  },
  toolText: { fontFamily: fonts.semibold, fontSize: 15 },
  aisles: { paddingLeft: 16, paddingRight: 8, paddingBottom: 12 },
  rows: { paddingHorizontal: 16, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 18, minHeight: 64 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 10, paddingVertical: 8 },
  rowText: { flex: 1 },
  rowName: { fontFamily: fonts.semibold, fontSize: 17 },
  rowMeta: { fontFamily: fonts.regular, fontSize: 14 },
  rowAdd: { width: 56, minHeight: 56, alignItems: 'center', justifyContent: 'center' },
});
