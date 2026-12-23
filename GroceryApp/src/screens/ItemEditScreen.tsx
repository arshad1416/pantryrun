/**
 * ItemEditScreen — edit or create a grocery item.
 *
 * Name, amount and note stay in view. Aisle, brand, Smart Swap and price show
 * their current value on one row each and open when tapped.
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Alert } from '../components/dialog/dialogStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BUILT_IN_CATEGORIES } from '../types';
import type { GroceryItem, SwapMode } from '../types';
import { addListItem } from '../state/addListItem';
import { useGroceryStore } from '../state/useGroceryStore';
import { useFamilyStore } from '../state/useFamilyStore';
import type { RootStackParamList } from '../navigation/deepLinks';
import { usePriceStore } from '../pricing/price-store';
import { useListStore } from '../state/useListStore';
import { canHydrateField, createSubmitGate, dirtyItemChanges, parseTypedQuantity, requireEditTarget, stepItemQuantity, type EditableItemField } from '../utils/itemEditDraft';
import { storeIdFromName } from '../pricing/live-prices';
import { brandSuggestions, getItemBrand, setItemBrand } from '../pricing/item-brand';
import { useBrandPreferenceStore } from '../pricing/brand-preferences';
import { useEntitlementStore } from '../config/entitlements';
import { allowsFallback, normalizeSwapMode } from '../pricing/swap-mode';
import { useTrackedPress, reportPressError } from '../diagnostics/useTrackedPress';
import PlusPaywall from '../components/PlusPaywall';
import FormScrollView from '../components/FormScrollView';
import { Chip, FoldRow, PageButton, PageCard, PageInput, usePageTheme } from '../components/PageKit';
import { formatCents } from '../pricing/quantity';
import Segmented from '../components/Segmented';
import { fonts } from '../components/typography';
import { friendlyError } from '../utils/friendlyError';
import { aisleLabel } from '../utils/addItemDetail';
import { unitChoices } from '../utils/freshWeight';

// ─── Props ──────────────────────────────────────────────────────────────────

type Props = NativeStackScreenProps<RootStackParamList, 'ItemEdit'>;

// ─── Main Screen ─────────────────────────────────────────────────────────────

const SWAP_OPTIONS: { label: string; value: SwapMode | undefined }[] = [
  { label: 'Off', value: undefined },
  { label: 'Cheaper', value: 'cheaper' },
  { label: 'Backup', value: 'fallback' },
  { label: 'Both', value: 'both' },
];

const SWAP_HINTS: Record<SwapMode | 'off', string> = {
  off: 'Turn on to hear about a cheaper brand, or to keep a backup for when it\u2019s sold out.',
  cheaper: 'Suggests a cheaper brand of the same product and size.',
  fallback: 'If it\u2019s out of stock, offers your backup or a similar item.',
  both: 'Cheaper brand suggestions, plus a backup if it\u2019s out of stock.',
};

export default function ItemEditScreen({ route, navigation }: Props) {
  const { listId, itemId, planned } = route.params;
  const theme = usePageTheme();
  const insets = useSafeAreaInsets();
  const isEditing = !!itemId;

  // Store
  const items = useGroceryStore((s) => s.items);
  const updateItem = useGroceryStore((s) => s.updateItem);
  const activeMemberId = useFamilyStore((s) => s.activeMemberId);

  // Form state
  const existingItem: GroceryItem | undefined = itemId ? items[itemId] : undefined;

  const [name, setName] = useState(existingItem?.name ?? '');
  const [quantity, setQuantity] = useState(existingItem?.quantity ?? 1);
  const [unit, setUnit] = useState(existingItem?.unit ?? 'pcs');
  const [category, setCategory] = useState(existingItem?.category ?? 'other');
  const [notes, setNotes] = useState(existingItem?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const saveGate = useRef(createSubmitGate());
  const dirtyFields = useRef(new Set<EditableItemField>());
  const draftItemId = useRef(itemId);
  const markDirty = (field: EditableItemField) => { dirtyFields.current.add(field); };
  // The chosen brand lives as a "Brand: X" line in the notes (no schema
  // change); the Notes box shows the rest of the note.
  const learnedBrands = useBrandPreferenceStore((s) => s.preferences);
  const isPlus = useEntitlementStore((s) => s.isPlus);
  const [swapMode, setSwapMode] = useState<SwapMode | undefined>(normalizeSwapMode(existingItem?.swapMode));
  const [swapBackup, setSwapBackup] = useState(existingItem?.swapBackup ?? '');
  const [showPaywall, setShowPaywall] = useState(false);
  // Smart Swap is Plus-only: without Plus a tap opens the paywall.
  const chooseSwapMode = (next: SwapMode | undefined) => {
    if (!isPlus) {
      setShowPaywall(true);
      return;
    }
    markDirty('swapMode');
    setSwapMode(next);
  };
  const brand = getItemBrand(notes) ?? '';
  const notesBody = setItemBrand(notes, null);
  // Typed text is kept as-is (trailing spaces included) while typing.
  const [brandInput, setBrandInput] = useState(brand);
  // Smart Brand Preference Learning is Plus-only; catalog brands stay free.
  const suggestedBrands = brandSuggestions(name, isPlus ? learnedBrands : undefined).slice(0, 12);
  const changeBrand = (next: string | null) => {
    markDirty('notes');
    setBrandInput(next ?? '');
    setNotes(setItemBrand(notesBody, next));
  };
  // Price submission state
  const [showPriceForm, setShowPriceForm] = useState(false);
  const [priceInput, setPriceInput] = useState('');
  const [priceStoreInput, setPriceStoreInput] = useState('');
  const submitCrowdPrice = usePriceStore((s) => s.submitCrowdPrice);
  const loadSinglePrice = usePriceStore((s) => s.loadSinglePrice);
  const prices = usePriceStore((s) => s.prices);
  const itemPrice = itemId ? prices[itemId] : null;

  // Load price when item becomes available
  const editStorePref = useListStore((s) => s.lists[listId]?.storePreference);
  const editStoreId = editStorePref ?? 'default';
  useEffect(() => {
    if (existingItem && itemId) {
      loadSinglePrice(itemId, existingItem.name, editStoreId);
    }
  }, [existingItem?.id, itemId, editStoreId, loadSinglePrice]);

  // Rehydrate untouched fields, but never erase an in-progress local edit.
  useEffect(() => {
    if (draftItemId.current !== itemId) {
      dirtyFields.current.clear();
      draftItemId.current = itemId;
    }
    if (existingItem && !existingItem.isDeleted) {
      const dirty = dirtyFields.current;
      if (canHydrateField('name', dirty)) setName(existingItem.name);
      if (canHydrateField('quantity', dirty)) setQuantity(existingItem.quantity);
      if (canHydrateField('unit', dirty)) setUnit(existingItem.unit);
      if (canHydrateField('category', dirty)) setCategory(existingItem.category);
      if (canHydrateField('notes', dirty)) {
        setNotes(existingItem.notes ?? '');
        setBrandInput(getItemBrand(existingItem.notes) ?? '');
      }
      if (canHydrateField('swapMode', dirty)) setSwapMode(normalizeSwapMode(existingItem.swapMode));
      if (canHydrateField('swapBackup', dirty)) setSwapBackup(existingItem.swapBackup ?? '');
    }
  }, [existingItem, itemId]);

  // Save handler
  const saveInner = useCallback(async () => {
    if (!name.trim()) {
      Alert.alert('Name it first', 'Type what you need, then save.');
      return;
    }

    if (!saveGate.current.begin()) return;
    setSaving(true);
    try {
      if (isEditing) {
        // Read current state, not a stale render snapshot after remote deletion.
        const target = requireEditTarget(useGroceryStore.getState().items[itemId!], listId);
        await updateItem(target.id, dirtyItemChanges({
          name: name.trim(), quantity, unit, category, notes: notes.trim() || undefined,
          swapMode, swapBackup: swapBackup.trim() || undefined,
        }, dirtyFields.current));
      } else {
        await addListItem(listId, {
          name: name.trim(),
          quantity,
          unit,
          category,
          notes: notes.trim() || undefined,
          swapMode, swapBackup: swapBackup.trim() || undefined,
        });
      }
      if (navigation.isFocused()) navigation.goBack();
    } catch (err) {
      // The error is shown below instead of rethrown, so record it here.
      reportPressError('itemEdit.save', err);
      if (navigation.isFocused()) Alert.alert('Could not save', friendlyError(err));
    } finally {
      saveGate.current.end();
      setSaving(false);
    }
  }, [
    name,
    quantity,
    unit,
    category,
    notes,
    swapMode,
    swapBackup,
    isEditing,
    itemId,
    existingItem,
    listId,
    updateItem,
    navigation,
  ]);
  const handleSave = useTrackedPress('itemEdit.save', saveInner);

  // Quantity stepper. Typed text is kept while the box is in use, so "1." can become "1.5".
  const [quantityText, setQuantityText] = useState<string | null>(null);
  const incrementQty = useCallback(() => { dirtyFields.current.add('quantity'); setQuantityText(null); setQuantity((q) => stepItemQuantity(q, 1)); }, []);
  const decrementQty = useCallback(
    () => { dirtyFields.current.add('quantity'); setQuantityText(null); setQuantity((q) => stepItemQuantity(q, -1)); },
    [],
  );
  const handleQtyChange = useCallback((text: string) => {
    setQuantityText(text);
    const typed = parseTypedQuantity(text);
    if (typed !== null) { dirtyFields.current.add('quantity'); setQuantity(typed); }
  }, []);

  // Delete handler
  const handleDelete = useCallback(() => {
    if (!existingItem) return;
    Alert.alert('Delete this item?', `${existingItem.name} comes off the list for everyone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await useGroceryStore.getState().deleteItem(existingItem.id);
            if (navigation.isFocused()) navigation.goBack();
          } catch (err) {
            if (navigation.isFocused()) Alert.alert('Could not delete it', friendlyError(err));
          }
        },
      },
    ]);
  }, [existingItem, navigation]);

  const logPrice = useCallback(async () => {
    if (!existingItem) return;
    const price = parseFloat(priceInput.replace(',', '.'));
    if (!Number.isFinite(price) || price <= 0 || !priceStoreInput.trim()) {
      Alert.alert('Check the price', 'Enter what you paid, like 4.99, and the store name.');
      return;
    }
    try {
      await submitCrowdPrice({
        itemName: existingItem.name,
        storeId: storeIdFromName(priceStoreInput),
        storeName: priceStoreInput.trim(),
        price,
        unit: existingItem.unit,
        quantity: existingItem.quantity,
        submittedBy: activeMemberId ?? 'unknown',
      }, existingItem.id, existingItem.name);
      setShowPriceForm(false);
      setPriceInput('');
      setPriceStoreInput('');
    } catch (err) {
      Alert.alert('Could not save the price', friendlyError(err));
    }
  }, [activeMemberId, existingItem, priceInput, priceStoreInput, submitCrowdPrice]);

  const units = unitChoices(unit);

  // One detail open at a time keeps the page short.
  const [openRow, setOpenRow] = useState<'aisle' | 'brand' | 'swap' | 'price' | null>(null);
  const fold = (row: NonNullable<typeof openRow>) => ({
    open: openRow === row,
    onToggle: () => setOpenRow((current) => (current === row ? null : row)),
  });
  const shownPrice = planned
    ? { amount: formatCents(planned.costCents), store: planned.storeName }
    : itemPrice
      ? { amount: `$${itemPrice.price.toFixed(2)}`, store: itemPrice.source.storeName }
      : null;

  return (
    <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.close}
          onPress={() => { if (!saveGate.current.pending) navigation.goBack(); }}
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel="Close without saving"
        >
          <Ionicons name="close" size={28} color={theme.title} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.title }]} accessibilityRole="header">
          {isEditing ? 'Edit item' : 'New item'}
        </Text>
        <TouchableOpacity
          style={[styles.save, { backgroundColor: theme.primary }]}
          onPress={handleSave}
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel="Save"
          accessibilityState={{ busy: saving }}
        >
          {saving ? (
            <ActivityIndicator size="small" color={theme.onPrimary} />
          ) : (
            <Text style={[styles.saveText, { color: theme.onPrimary }]}>Save</Text>
          )}
        </TouchableOpacity>
      </View>
      <FormScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
        <PageCard>
          <PageInput
            style={styles.name}
            value={name}
            onChangeText={(v) => { markDirty('name'); setName(v); }}
            placeholder="Item name"
            accessibilityLabel="Item name"
            autoFocus={!isEditing}
            autoCapitalize="sentences"
          />
          <View style={styles.amount}>
            <Text style={[styles.amountLabel, { color: theme.text }]}>How much</Text>
            <TouchableOpacity
              style={[styles.step, { backgroundColor: theme.inputBg }]}
              onPress={decrementQty}
              accessibilityRole="button"
              accessibilityLabel="Less"
            >
              <Ionicons name="remove" size={24} color={theme.title} />
            </TouchableOpacity>
            <TextInput
              style={[styles.qty, { color: theme.text }]}
              value={quantityText ?? String(quantity)}
              onChangeText={handleQtyChange}
              onBlur={() => setQuantityText(null)}
              keyboardType="decimal-pad"
              selectTextOnFocus
              accessibilityLabel="Quantity"
            />
            <TouchableOpacity
              style={[styles.step, { backgroundColor: theme.inputBg }]}
              onPress={incrementQty}
              accessibilityRole="button"
              accessibilityLabel="More"
            >
              <Ionicons name="add" size={24} color={theme.title} />
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.units} contentContainerStyle={styles.unitsContent}>
            {units.map((u) => (
              <Chip key={u} label={u} active={unit === u} onPress={() => { markDirty('unit'); setUnit(u); }} />
            ))}
          </ScrollView>
        </PageCard>

        <PageCard title="Note">
          <PageInput
            style={styles.note}
            value={notesBody}
            onChangeText={(v) => { markDirty('notes'); setNotes(setItemBrand(v, brand || null)); }}
            placeholder="Ripe ones, or the big bag"
            autoCapitalize="sentences"
            autoCorrect
            accessibilityLabel="Note"
            multiline
            textAlignVertical="top"
          />
        </PageCard>

        <PageCard>
          <FoldRow label="Aisle" value={aisleLabel(category)} first {...fold('aisle')}>
            <View style={styles.chips}>
              {BUILT_IN_CATEGORIES.map((cat) => (
                <Chip
                  key={cat}
                  label={aisleLabel(cat)}
                  active={category === cat}
                  onPress={() => { markDirty('category'); setCategory(cat); }}
                />
              ))}
            </View>
          </FoldRow>

          <FoldRow label="Brand" value={brand || 'Any brand'} {...fold('brand')}>
            <PageInput
              style={suggestedBrands.length ? undefined : styles.lastInput}
              value={brandInput}
              onChangeText={(v) => changeBrand(v)}
              placeholder="Any brand"
              autoCapitalize="words"
              accessibilityLabel="Preferred brand"
            />
            {suggestedBrands.length > 0 ? <View style={styles.chips}>
              <Chip label="Any brand" active={!brand} onPress={() => changeBrand(null)} />
              {suggestedBrands.map((b) => {
                const active = brand.toLowerCase() === b.toLowerCase();
                return <Chip key={b} label={b} active={active} onPress={() => changeBrand(active ? null : b)} />;
              })}
            </View> : null}
            {brand ? (
              <Text style={[styles.hint, { color: theme.secondaryText }]}>Only {brand} prices are used for this item.</Text>
            ) : null}
          </FoldRow>

          <FoldRow
            label={isPlus ? 'Smart Swap' : 'Smart Swap \u00b7 Plus'}
            value={SWAP_OPTIONS.find((o) => o.value === swapMode)?.label ?? 'Off'}
            {...fold('swap')}
          >
            <Segmented<SwapMode | 'off'>
              options={SWAP_OPTIONS.map((o) => ({ label: o.label, value: o.value ?? 'off' }))}
              value={swapMode ?? 'off'}
              onChange={(v) => chooseSwapMode(v === 'off' ? undefined : v)}
            />
            <Text style={[styles.hint, { color: theme.secondaryText }]}>{SWAP_HINTS[swapMode ?? 'off']}</Text>
            {isPlus && allowsFallback(swapMode) ? (
              <PageInput
                style={styles.backup}
                value={swapBackup}
                onChangeText={(v) => { markDirty('swapBackup'); setSwapBackup(v); }}
                placeholder="Backup if it’s out of stock"
                autoCapitalize="sentences"
                accessibilityLabel="Backup if out of stock"
              />
            ) : null}
          </FoldRow>

          {isEditing ? (
            <FoldRow label="Price" value={shownPrice ? `${shownPrice.amount}, ${shownPrice.store}` : 'No price yet'} {...fold('price')}>
              {shownPrice ? (
                <Text style={[styles.price, { color: theme.text }]}>
                  {shownPrice.amount}
                  <Text style={[styles.priceStore, { color: theme.secondaryText }]}>  {shownPrice.store}</Text>
                </Text>
              ) : null}
              {showPriceForm ? (
                <>
                  <PageInput
                    value={priceInput}
                    onChangeText={setPriceInput}
                    placeholder="4.99"
                    keyboardType="decimal-pad"
                    accessibilityLabel="Price you paid"
                    autoFocus
                  />
                  <PageInput
                    value={priceStoreInput}
                    onChangeText={setPriceStoreInput}
                    placeholder="Store name"
                    autoCapitalize="words"
                    accessibilityLabel="Store name"
                  />
                  <PageButton label="Save price" kind="secondary" onPress={logPrice} />
                </>
              ) : (
                <PageButton label="Add a price I paid" kind="link" onPress={() => setShowPriceForm(true)} />
              )}
            </FoldRow>
          ) : null}
        </PageCard>

        {isEditing ? (
          <TouchableOpacity style={styles.delete} onPress={handleDelete} accessibilityRole="button">
            <Text style={[styles.deleteText, { color: theme.danger }]}>Delete item</Text>
          </TouchableOpacity>
        ) : null}
        <PlusPaywall visible={showPaywall} onClose={() => setShowPaywall(false)} />
      </FormScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 16, paddingVertical: 8 },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, fontFamily: fonts.extrabold, fontSize: 26, lineHeight: 34, letterSpacing: -0.3 },
  save: { minWidth: 84, minHeight: 48, borderRadius: 24, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontFamily: fonts.bold, fontSize: 17 },
  name: { fontFamily: fonts.bold, fontSize: 20 },
  amount: { flexDirection: 'row', alignItems: 'center' },
  amountLabel: { flex: 1, fontFamily: fonts.semibold, fontSize: 17 },
  step: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  qty: { minWidth: 64, paddingVertical: 6, fontFamily: fonts.bold, fontSize: 22, textAlign: 'center' },
  units: { marginTop: 14, marginHorizontal: -18, flexGrow: 0 },
  unitsContent: { gap: 8, paddingHorizontal: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  hint: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, marginTop: 10 },
  backup: { marginTop: 12, marginBottom: 0 },
  lastInput: { marginBottom: 0 },
  note: { minHeight: 84, marginBottom: 0 },
  price: { fontFamily: fonts.bold, fontSize: 24, marginBottom: 6 },
  priceStore: { fontFamily: fonts.regular, fontSize: 16 },
  delete: { minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  deleteText: { fontFamily: fonts.bold, fontSize: 17 },
});
