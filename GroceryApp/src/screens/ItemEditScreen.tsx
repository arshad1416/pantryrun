/**
 * ItemEditScreen — edit or create a grocery item.
 *
 * Provides fields for: name, quantity stepper, unit/category pickers,
 * notes area, and save action. Used both for editing existing items
 * and as the detail view after quick-add.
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
import { Alert } from '../components/dialog/dialogStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BUILT_IN_CATEGORIES } from '../types';
import type { GroceryItem, SwapMode } from '../types';
import { useGroceryStore } from '../state/useGroceryStore';
import { useFamilyStore } from '../state/useFamilyStore';
import type { RootStackParamList } from '../navigation/deepLinks';
import { usePriceStore } from '../pricing/price-store';
import { useListStore } from '../state/useListStore';
import { crowdsourcedAdapter } from '../pricing/crowdsourced';
import { canHydrateField, createSubmitGate, dirtyItemChanges, requireEditTarget, stepItemQuantity, type EditableItemField } from '../utils/itemEditDraft';
import { storeIdFromName } from '../pricing/live-prices';
import { brandSuggestions, getItemBrand, setItemBrand } from '../pricing/item-brand';
import { useBrandPreferenceStore } from '../pricing/brand-preferences';
import { useEntitlementStore } from '../config/entitlements';
import { allowsFallback, normalizeSwapMode } from '../pricing/swap-mode';
import { useTrackedPress, reportPressError } from '../diagnostics/useTrackedPress';
import PlusPaywall from '../components/PlusPaywall';
import { fonts } from '../components/typography';

// ─── Props ──────────────────────────────────────────────────────────────────

type Props = NativeStackScreenProps<RootStackParamList, 'ItemEdit'>;

// ─── Common Units ────────────────────────────────────────────────────────────

const COMMON_UNITS = ['pcs', 'oz', 'lb', 'g', 'kg', 'ml', 'L', 'tsp', 'tbsp', 'cup', 'bunch', 'bag', 'box', 'jar'];

// ─── Main Screen ─────────────────────────────────────────────────────────────

const SWAP_OPTIONS: { label: string; value: SwapMode | undefined }[] = [
  { label: 'Off', value: undefined },
  { label: 'Cheaper', value: 'cheaper' },
  { label: 'Fallback', value: 'fallback' },
  { label: 'Both', value: 'both' },
];

const SWAP_HINTS: Record<SwapMode | 'off', string> = {
  off: 'No swaps for this item.',
  cheaper: 'Suggests a cheaper brand of the same product and size.',
  fallback: 'If it\u2019s out of stock, offers your backup or a similar item.',
  both: 'Cheaper brand suggestions, plus a backup if it\u2019s out of stock.',
};

export default function ItemEditScreen({ route, navigation }: Props) {
  const { listId, itemId } = route.params;
  const insets = useSafeAreaInsets();
  const isEditing = !!itemId;

  // Store
  const items = useGroceryStore((s) => s.items);
  const addItem = useGroceryStore((s) => s.addItem);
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
  const [showUnitPicker, setShowUnitPicker] = useState(false);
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
      Alert.alert('Required', 'Item name is required.');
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
        // Get max sort order from existing items
        const listItems = Object.values(items).filter(
          (i) => i.listId === listId && !i.isDeleted,
        );
        const maxSort = listItems.length > 0
          ? Math.max(...listItems.map((i) => i.sortOrder))
          : 0;

        // Resolve familyId using same logic as AddItemSheet
        const familyId =
          listItems.length > 0
            ? listItems[0].familyId
            : Object.values(useFamilyStore.getState().members).length > 0
              ? Object.values(useFamilyStore.getState().members)[0].familyId
              : '';

        await addItem({
          listId,
          familyId,
          name: name.trim(),
          quantity,
          unit,
          category,
          isChecked: false,
          addedBy: activeMemberId ?? 'unknown',
          notes: notes.trim() || undefined,
          swapMode, swapBackup: swapBackup.trim() || undefined,
          sortOrder: maxSort + 1,
        });
      }
      if (navigation.isFocused()) navigation.goBack();
    } catch (err) {
      // The error is shown below instead of rethrown, so record it here.
      reportPressError('itemEdit.save', err);
      const message = err instanceof Error ? err.message : 'Failed to save';
      if (navigation.isFocused()) Alert.alert('Error', message);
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
    items,
    listId,
    activeMemberId,
    addItem,
    updateItem,
    navigation,
  ]);
  const handleSave = useTrackedPress('itemEdit.save', saveInner);

  // Quantity stepper
  const incrementQty = useCallback(() => { dirtyFields.current.add('quantity'); setQuantity((q) => stepItemQuantity(q, 1)); }, []);
  const decrementQty = useCallback(
    () => { dirtyFields.current.add('quantity'); setQuantity((q) => stepItemQuantity(q, -1)); },
    [],
  );
  const handleQtyChange = useCallback((text: string) => {
    const num = parseInt(text, 10);
    if (Number.isSafeInteger(num) && num > 0) { dirtyFields.current.add('quantity'); setQuantity(num); }
  }, []);

  // Delete handler
  const handleDelete = useCallback(() => {
    if (!existingItem) return;
    Alert.alert('Delete Item', `Delete "${existingItem.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await useGroceryStore.getState().deleteItem(existingItem.id);
            if (navigation.isFocused()) navigation.goBack();
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to delete';
            if (navigation.isFocused()) Alert.alert('Error', message);
          }
        },
      },
    ]);
  }, [existingItem, navigation]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      keyboardShouldPersistTaps="handled"
    >
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => { if (!saveGate.current.pending) navigation.goBack(); }} disabled={saving}>
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {isEditing ? 'Edit Item' : 'New Item'}
        </Text>
        <TouchableOpacity onPress={handleSave} disabled={saving}>
          {saving ? (
            <ActivityIndicator size="small" color="#4CAF50" />
          ) : (
            <Text style={styles.saveText}>Save</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Name */}
      <View style={styles.section}>
        <Text style={styles.label}>Name</Text>
        <TextInput
          style={styles.nameInput}
          value={name}
          onChangeText={(v) => { markDirty('name'); setName(v); }}
          placeholder="Item name"
          placeholderTextColor="#bbb"
          autoFocus={!isEditing}
          autoCapitalize="sentences"
        />
      </View>

      {/* Quantity */}
      <View style={styles.section}>
        <Text style={styles.label}>Quantity</Text>
        <View style={styles.quantityRow}>
          <TouchableOpacity style={styles.qtyButton} onPress={decrementQty}>
            <Text style={styles.qtyButtonText}>−</Text>
          </TouchableOpacity>
          <TextInput
            style={styles.qtyInput}
            value={String(quantity)}
            onChangeText={handleQtyChange}
            keyboardType="numeric"
            selectTextOnFocus
          />
          <TouchableOpacity style={styles.qtyButton} onPress={incrementQty}>
            <Text style={styles.qtyButtonText}>+</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Unit */}
      <View style={styles.section}>
        <Text style={styles.label}>Unit</Text>
        <TouchableOpacity
          style={styles.pickerButton}
          onPress={() => setShowUnitPicker(!showUnitPicker)}
        >
          <Text style={styles.pickerButtonText}>{unit}</Text>
          <Text style={styles.pickerArrow}>{showUnitPicker ? '▲' : '▼'}</Text>
        </TouchableOpacity>
        {showUnitPicker && (
          <View style={styles.pickerGrid}>
            {COMMON_UNITS.map((u) => (
              <TouchableOpacity
                key={u}
                style={[
                  styles.unitChip,
                  unit === u && styles.unitChipActive,
                ]}
                onPress={() => {
                  markDirty('unit');
                  setUnit(u);
                  setShowUnitPicker(false);
                }}
              >
                <Text
                  style={[
                    styles.unitChipText,
                    unit === u && styles.unitChipTextActive,
                  ]}
                >
                  {u}
                </Text>
              </TouchableOpacity>
            ))}
            <TextInput
              style={styles.customUnitInput}
              value={!COMMON_UNITS.includes(unit) ? unit : ''}
              onChangeText={(v) => { markDirty('unit'); setUnit(v || 'pcs'); }}
              placeholder="Custom"
              placeholderTextColor="#bbb"
              autoCapitalize="none"
            />
          </View>
        )}
      </View>

      {/* Category */}
      <View style={styles.section}>
        <Text style={styles.label}>Category</Text>
        <View style={styles.categoryGrid}>
          {BUILT_IN_CATEGORIES.map((cat) => (
            <TouchableOpacity
              key={cat}
              style={[
                styles.categoryChip,
                category === cat && styles.categoryChipActive,
              ]}
              onPress={() => { markDirty('category'); setCategory(cat); }}
            >
              <Text
                style={[
                  styles.categoryChipText,
                  category === cat && styles.categoryChipTextActive,
                ]}
              >
                {cat.charAt(0).toUpperCase() + cat.slice(1)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Brand */}
      <View style={styles.section}>
        <Text style={styles.label}>Brand (optional)</Text>
        <TextInput
          style={styles.nameInput}
          value={brandInput}
          onChangeText={(v) => changeBrand(v)}
          placeholder="Any brand, or type one"
          placeholderTextColor="#bbb"
          autoCapitalize="words"
          accessibilityLabel="Preferred brand"
        />
        <View style={[styles.pickerGrid, styles.brandGrid]}>
          <TouchableOpacity
            style={[styles.unitChip, !brand && styles.unitChipActive]}
            onPress={() => changeBrand(null)}
            accessibilityRole="button"
            accessibilityState={{ selected: !brand }}
          >
            <Text style={[styles.unitChipText, !brand && styles.unitChipTextActive]}>Any brand</Text>
          </TouchableOpacity>
          {suggestedBrands.map((b) => {
            const active = brand.toLowerCase() === b.toLowerCase();
            return (
              <TouchableOpacity
                key={b}
                style={[styles.unitChip, active && styles.unitChipActive]}
                onPress={() => changeBrand(active ? null : b)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.unitChipText, active && styles.unitChipTextActive]}>{b}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {brand ? (
          <Text style={styles.brandHint}>Only {brand} prices are used for this item.</Text>
        ) : null}
      </View>

      {/* Smart Swap (Plus) */}
      <View style={styles.section}>
        <Text style={styles.label}>Smart Swap{isPlus ? '' : ' \u00b7 Plus'}</Text>
        <View style={styles.pickerGrid}>
          {SWAP_OPTIONS.map((opt) => {
            const active = swapMode === opt.value;
            return (
              <TouchableOpacity
                key={opt.label}
                style={[styles.unitChip, active && styles.unitChipActive]}
                onPress={() => chooseSwapMode(opt.value)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityHint={isPlus ? undefined : 'Smart Swap is part of PantryRun Plus'}
              >
                <Text style={[styles.unitChipText, active && styles.unitChipTextActive]}>{opt.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={styles.brandHint}>{SWAP_HINTS[swapMode ?? 'off']}</Text>
        {isPlus && allowsFallback(swapMode) ? (
          <TextInput
            style={styles.nameInput}
            value={swapBackup}
            onChangeText={(v) => { markDirty('swapBackup'); setSwapBackup(v); }}
            placeholder="Backup if out of stock (optional)"
            placeholderTextColor="#bbb"
            autoCapitalize="sentences"
            accessibilityLabel="Backup if out of stock"
          />
        ) : null}
      </View>

      {/* Notes */}
      <View style={styles.section}>
        <Text style={styles.label}>Notes</Text>
        <TextInput
          style={styles.notesInput}
          value={notesBody}
          onChangeText={(v) => { markDirty('notes'); setNotes(setItemBrand(v, brand || null)); }}
          placeholder="Add notes..."
          placeholderTextColor="#bbb"
          multiline
          numberOfLines={3}
          textAlignVertical="top"
        />
      </View>

      {/* Price History (edit mode only) */}
      {isEditing && (
        <>
          {/* Price section */}
          <View style={styles.section}>
            <Text style={styles.label}>Price</Text>
            {itemPrice ? (
              <View>
                <Text style={styles.priceValue}>
                  ${itemPrice.price.toFixed(2)}
                </Text>
                <Text style={styles.priceMeta}>
                  Source: {itemPrice.source.storeName} ·{' '}
                  {itemPrice.confidence}
                </Text>
              </View>
            ) : (
              <Text style={styles.priceEmpty}>No price data available</Text>
            )}

            {/* Log Price button */}
            <TouchableOpacity
              style={styles.logPriceBtn}
              onPress={() => setShowPriceForm(!showPriceForm)}
            >
              <Text style={styles.logPriceBtnText}>
                {showPriceForm ? 'Cancel' : 'Log Price'}
              </Text>
            </TouchableOpacity>

            {showPriceForm && (
              <View style={styles.priceForm}>
                <TextInput
                  style={styles.priceInputField}
                  value={priceInput}
                  onChangeText={setPriceInput}
                  placeholder="Price (e.g. 4.99)"
                  keyboardType="decimal-pad"
                  placeholderTextColor="#bbb"
                />
                <TextInput
                  style={styles.priceInputField}
                  value={priceStoreInput}
                  onChangeText={setPriceStoreInput}
                  placeholder="Store name"
                  placeholderTextColor="#bbb"
                />
                <TouchableOpacity
                  style={styles.submitPriceBtn}
                  onPress={async () => {
                    if (!priceInput || !priceStoreInput || !existingItem) return;
                    const price = parseFloat(priceInput);
                    if (isNaN(price) || price <= 0) {
                      Alert.alert('Invalid', 'Enter a valid price');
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
                      Alert.alert('Submitted', 'Price logged successfully!');
                      setShowPriceForm(false);
                      setPriceInput('');
                      setPriceStoreInput('');
                    } catch (err) {
                      Alert.alert('Error', 'Failed to submit price');
                    }
                  }}
                >
                  <Text style={styles.submitPriceBtnText}>Submit</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </>
      )}

      {/* Delete button (edit mode only) */}
      {isEditing && (
        <TouchableOpacity style={styles.deleteButton} onPress={handleDelete}>
          <Text style={styles.deleteText}>Delete Item</Text>
        </TouchableOpacity>
      )}

      <View style={{ height: 40 }} />
      <PlusPaywall visible={showPaywall} onClose={() => setShowPaywall(false)} />
    </ScrollView>
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  headerTitle: {
    fontSize: 16,
    fontFamily: fonts.semibold,
    color: '#333',
  },
  cancelText: {
    fontFamily: fonts.regular,
    fontSize: 16,
    color: '#666',
  },
  saveText: {
    fontSize: 16,
    fontFamily: fonts.semibold,
    color: '#4CAF50',
  },
  section: {
    margin: 12,
    marginTop: 8,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 1,
  },
  label: {
    fontSize: 13,
    color: '#666',
    fontFamily: fonts.semibold,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  nameInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: '#333',
    backgroundColor: '#fafafa',
  },
  quantityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  qtyButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  qtyButtonText: {
    fontSize: 20,
    color: '#333',
    fontFamily: fonts.semibold,
  },
  qtyInput: {
    width: 60,
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 8,
    fontFamily: fonts.regular,
    fontSize: 18,
    textAlign: 'center',
    color: '#333',
    backgroundColor: '#fafafa',
  },
  pickerButton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    backgroundColor: '#fafafa',
  },
  pickerButtonText: {
    fontFamily: fonts.regular,
    fontSize: 15,
    color: '#333',
  },
  pickerArrow: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: '#999',
  },
  brandGrid: {
    marginBottom: 4,
  },
  brandHint: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: '#666',
    marginTop: 6,
  },
  pickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  unitChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  unitChipActive: {
    backgroundColor: '#4CAF50',
    borderColor: '#4CAF50',
  },
  unitChipText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: '#555',
  },
  unitChipTextActive: {
    color: '#fff',
    fontFamily: fonts.semibold,
  },
  customUnitInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    fontFamily: fonts.regular,
    fontSize: 13,
    color: '#333',
    backgroundColor: '#fafafa',
    minWidth: 80,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  categoryChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  categoryChipActive: {
    backgroundColor: '#4CAF50',
    borderColor: '#4CAF50',
  },
  categoryChipText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: '#555',
  },
  categoryChipTextActive: {
    color: '#fff',
    fontFamily: fonts.semibold,
  },
  notesInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    fontFamily: fonts.regular,
    fontSize: 14,
    color: '#333',
    backgroundColor: '#fafafa',
    minHeight: 72,
  },
  deleteButton: {
    margin: 12,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#f44336',
  },
  deleteText: {
    fontSize: 15,
    color: '#f44336',
    fontFamily: fonts.semibold,
  },
  priceValue: {
    fontSize: 22,
    fontFamily: fonts.bold,
    color: '#333',
    marginBottom: 4,
  },
  priceMeta: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: '#999',
    marginBottom: 8,
  },
  priceEmpty: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: '#999',
    fontStyle: 'italic',
    marginBottom: 8,
  },
  logPriceBtn: {
    backgroundColor: '#4CAF50',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 4,
  },
  logPriceBtnText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
  priceForm: {
    marginTop: 12,
    gap: 8,
  },
  priceInputField: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    fontFamily: fonts.regular,
    fontSize: 14,
    color: '#333',
    backgroundColor: '#fafafa',
  },
  submitPriceBtn: {
    backgroundColor: '#2196F3',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  submitPriceBtnText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
});