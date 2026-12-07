/**
 * AddItemDetail — the "Add item" step from mockup s3: pick a size, how many,
 * a brand and the aisle for one item, then "Add to list".
 *
 * Shown inside AddItemSheet once an item is chosen (quick-add chip, typed
 * name, voice or a barcode scan). Pure UI; the maths lives in
 * utils/addItemDetail.ts.
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Image,
} from 'react-native';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BUILT_IN_CATEGORIES } from '../types';
import ItemIcon from './ItemIcon';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';
import { brandSuggestions } from '../pricing/item-brand';
import { useBrandPreferenceStore } from '../pricing/brand-preferences';
import {
  aisleLabel,
  formatAmount,
  formatPriceHint,
  priceHint,
  sizeLabel,
  sizeOptions,
  stepCount,
  type AddItemDraft,
} from '../utils/addItemDetail';
import type { ShelfPriceRow } from '../pricing/live-prices';

type Theme = (typeof themeColors)['light'];

interface AddItemDetailProps {
  draft: AddItemDraft;
  onChange: (draft: AddItemDraft) => void;
  onAdd: () => void;
  onClose: () => void;
  adding: boolean;
  isDark: boolean;
  /** Shelf rows already on the phone (never fetched here), or null. */
  shelfRows: ShelfPriceRow[] | null;
  imageUrl?: string;
}

/** Brand chips shown before "Type your own…" (mockup shows three). */
const BRAND_CHIPS = 3;

export default function AddItemDetail({
  draft,
  onChange,
  onAdd,
  onClose,
  adding,
  isDark,
  shelfRows,
  imageUrl,
}: AddItemDetailProps) {
  const theme: Theme = isDark ? themeColors.dark : themeColors.light;
  // The sheet fills the screen on Android (edge-to-edge): keep it clear of the
  // status bar and the gesture bar.
  const insets = useSafeAreaInsets();
  const learned = useBrandPreferenceStore((s) => s.preferences);
  const [brandText, setBrandText] = useState(draft.brand ?? '');
  const [aisleOpen, setAisleOpen] = useState(false);
  const brandInput = useRef<TextInput>(null);

  const sizes = useMemo(() => sizeOptions(draft), [draft]);
  const brands = useMemo(() => brandSuggestions(draft.name, learned), [draft.name, learned]);
  const hint = useMemo(() => priceHint(draft, shelfRows), [draft, shelfRows]);

  const set = (patch: Partial<AddItemDraft>) => onChange({ ...draft, ...patch });
  const pickBrand = (b: string | null) => {
    setBrandText(b ?? '');
    set({ brand: b });
  };

  const tile = isDark ? '#1F3A2B' : '#E3F1E6';
  const soft = isDark ? theme.chipBg : '#E8F1EA';
  const lockedName = draft.name;

  return (
    <View style={[styles.wrap, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <View style={styles.grabber}>
        <View style={[styles.grabberBar, { backgroundColor: theme.border }]} />
      </View>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.title }]}>Add item</Text>
        <TouchableOpacity
          onPress={onClose}
          disabled={adding}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Back to all items"
        >
          <Feather name="x" size={26} color={theme.text} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* ── Picture, name, size and qty ─────────────────────────── */}
        <View style={styles.topRow}>
          <View style={[styles.pictureTile, { backgroundColor: tile }]}>
            {imageUrl ? (
              <Image source={{ uri: imageUrl }} style={styles.picture} resizeMode="contain" />
            ) : (
              <View style={styles.iconScale}>
                <ItemIcon name={lockedName} tileColor="transparent" />
              </View>
            )}
          </View>
          <View style={styles.topRight}>
            <Text
              style={[styles.itemName, { color: theme.title }]}
              numberOfLines={2}
              adjustsFontSizeToFit
              accessibilityRole="header"
            >
              {lockedName}
            </Text>
            <View style={styles.sizeQtyRow}>
              {sizes.length > 0 && (
                <View style={styles.sizeCol}>
                  <Text style={[styles.smallLabel, { color: theme.text }]}>Size</Text>
                  <View style={styles.sizeChips}>
                    {sizes.map((s) => {
                      const on = draft.size !== null && Math.abs(draft.size - s) < 1e-6;
                      return (
                        <TouchableOpacity
                          key={s}
                          onPress={() => set({ size: s })}
                          style={[
                            styles.sizeChip,
                            on
                              ? { backgroundColor: theme.primary, borderColor: theme.primary }
                              : { backgroundColor: theme.cardBg, borderColor: theme.border },
                          ]}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: on }}
                          accessibilityLabel={`Size ${sizeLabel(s, draft.unit)}`}
                        >
                          <Text
                            style={[styles.sizeChipText, { color: on ? theme.onPrimary : theme.text }]}
                            numberOfLines={1}
                          >
                            {sizeLabel(s, draft.unit)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}
              {sizes.length > 0 && <View style={[styles.vDivider, { backgroundColor: theme.border }]} />}
              <View>
                <Text style={[styles.smallLabel, { color: theme.text }]}>
                  {sizes.length > 0 ? 'Qty' : `Qty (${draft.unit})`}
                </Text>
                <View style={[styles.stepper, { borderColor: theme.border, backgroundColor: theme.cardBg }]}>
                  <TouchableOpacity
                    onPress={() => set({ count: stepCount(draft.count, -1) })}
                    disabled={draft.count <= 1}
                    style={styles.stepBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Less"
                  >
                    <Feather name="minus" size={22} color={draft.count <= 1 ? theme.border : theme.primary} />
                  </TouchableOpacity>
                  <Text style={[styles.stepValue, { color: theme.text }]} accessibilityLabel={`Quantity ${formatAmount(draft.count)}`}>
                    {formatAmount(draft.count)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => set({ count: stepCount(draft.count, 1) })}
                    style={styles.stepBtn}
                    accessibilityRole="button"
                    accessibilityLabel="More"
                  >
                    <Feather name="plus" size={22} color={theme.primary} />
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>
        </View>

        {/* ── Brand ───────────────────────────────────────────────── */}
        <Text style={[styles.sectionLabel, { color: theme.title }]}>Brand</Text>
        <View style={[styles.search, { borderColor: theme.border, backgroundColor: theme.cardBg }]}>
          <Feather name="search" size={20} color={theme.text} />
          <TextInput
            ref={brandInput}
            style={[styles.searchInput, { color: theme.text }]}
            value={brandText}
            onChangeText={(t) => {
              setBrandText(t);
              set({ brand: t.trim() ? t.trim() : null });
            }}
            placeholder="Any brand"
            placeholderTextColor={theme.secondaryText}
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="done"
            accessibilityLabel="Brand"
          />
          {brandText ? (
            <TouchableOpacity onPress={() => pickBrand(null)} accessibilityRole="button" accessibilityLabel="Any brand">
              <Feather name="x-circle" size={18} color={theme.secondaryText} />
            </TouchableOpacity>
          ) : null}
        </View>
        <View style={styles.brandChips}>
          {brands.slice(0, BRAND_CHIPS).map((b) => {
            const on = (draft.brand ?? '').toLowerCase() === b.toLowerCase();
            return (
              <TouchableOpacity
                key={b}
                onPress={() => pickBrand(on ? null : b)}
                style={[styles.brandChip, { backgroundColor: on ? theme.primary : soft }]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.brandChipText, { color: on ? theme.onPrimary : theme.text }]} numberOfLines={1}>
                  {b}
                </Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            onPress={() => brandInput.current?.focus()}
            style={[styles.brandChip, { backgroundColor: soft }]}
            accessibilityRole="button"
          >
            <Text style={[styles.brandChipText, { color: theme.text }]} numberOfLines={1}>Type your own…</Text>
          </TouchableOpacity>
        </View>

        {/* ── Aisle ───────────────────────────────────────────────── */}
        <Text style={[styles.sectionLabel, { color: theme.title }]}>Aisle</Text>
        <TouchableOpacity
          onPress={() => setAisleOpen((v) => !v)}
          style={[styles.aisleRow, { backgroundColor: isDark ? theme.cardBg : '#EFEBE3' }]}
          accessibilityRole="button"
          accessibilityLabel={`Aisle ${aisleLabel(draft.category)}, change`}
          accessibilityState={{ expanded: aisleOpen }}
        >
          <MaterialCommunityIcons name="bottle-soda-outline" size={24} color={theme.primary} />
          <Text style={[styles.aisleText, { color: theme.text }]}>{aisleLabel(draft.category)}</Text>
          <Feather name={aisleOpen ? 'chevron-up' : 'edit-2'} size={20} color={theme.primary} />
        </TouchableOpacity>
        {aisleOpen && (
          <View style={styles.aisleChips}>
            {BUILT_IN_CATEGORIES.map((cat) => {
              const on = draft.category === cat;
              return (
                <TouchableOpacity
                  key={cat}
                  onPress={() => {
                    set({ category: cat });
                    setAisleOpen(false);
                  }}
                  style={[styles.brandChip, { backgroundColor: on ? theme.primary : soft }]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.brandChipText, { color: on ? theme.onPrimary : theme.text }]}>
                    {aisleLabel(cat)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* ── Price hint (only from prices already on the phone) ─── */}
        {hint && (
          <View style={[styles.hint, { backgroundColor: isDark ? '#3A2420' : '#FDE3DD' }]} accessibilityRole="text">
            <Ionicons name="pricetag-outline" size={22} color={theme.coral} />
            <Text style={[styles.hintText, { color: isDark ? theme.coral : '#B3402A' }]}>{formatPriceHint(hint)}</Text>
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: 16 + insets.bottom }]}>
        <TouchableOpacity
          style={[styles.addBtn, { backgroundColor: theme.primary }, adding && { opacity: 0.6 }]}
          onPress={onAdd}
          disabled={adding}
          accessibilityRole="button"
          accessibilityLabel="Add to list"
        >
          {adding ? (
            <ActivityIndicator color={theme.onPrimary} />
          ) : (
            <Text style={[styles.addBtnText, { color: theme.onPrimary }]}>Add to list</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  grabber: { alignItems: 'center', paddingTop: 10 },
  grabberBar: { width: 48, height: 5, borderRadius: 3 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 14,
    paddingBottom: 8,
  },
  title: { fontFamily: fonts.bold, fontSize: 28 },
  scroll: { paddingHorizontal: 20, paddingBottom: 24 },
  topRow: { flexDirection: 'row', gap: 14, marginTop: 8 },
  pictureTile: {
    width: 100,
    height: 124,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  picture: { width: 84, height: 104 },
  iconScale: { transform: [{ scale: 1.7 }] },
  topRight: { flex: 1 },
  itemName: { fontFamily: fonts.bold, fontSize: 34, marginBottom: 8 },
  sizeQtyRow: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', rowGap: 10 },
  sizeCol: { flexShrink: 1 },
  smallLabel: { fontFamily: fonts.semibold, fontSize: 15, marginBottom: 8 },
  sizeChips: { flexDirection: 'row', gap: 5 },
  sizeChip: {
    minWidth: 40,
    height: 38,
    paddingHorizontal: 7,
    borderRadius: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sizeChipText: { fontFamily: fonts.semibold, fontSize: 14 },
  vDivider: { width: 1, alignSelf: 'stretch', marginHorizontal: 7 },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 22,
    height: 40,
  },
  stepBtn: { width: 30, height: 40, alignItems: 'center', justifyContent: 'center' },
  stepValue: { fontFamily: fonts.bold, fontSize: 17, minWidth: 22, textAlign: 'center' },
  sectionLabel: { fontFamily: fonts.bold, fontSize: 20, marginTop: 22, marginBottom: 10 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 52,
  },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 17, paddingVertical: 0 },
  brandChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  brandChip: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 9 },
  brandChipText: { fontFamily: fonts.semibold, fontSize: 15 },
  aisleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    paddingHorizontal: 16,
    height: 56,
  },
  aisleText: { flex: 1, fontFamily: fonts.semibold, fontSize: 17 },
  aisleChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 16,
    marginTop: 18,
  },
  hintText: { flex: 1, fontFamily: fonts.bold, fontSize: 17 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  addBtn: { height: 58, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  addBtnText: { fontFamily: fonts.bold, fontSize: 20 },
});
