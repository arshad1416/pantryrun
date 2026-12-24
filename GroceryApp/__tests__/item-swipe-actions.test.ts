/**
 * Regression & unit tests for bidirectional item swipe actions:
 *   - Swipe right → Check / Uncheck ('toggle')
 *   - Swipe left  → Delete ('delete') + Undo restore
 *
 * Run: npx jest __tests__/item-swipe-actions.test.ts
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import {
  SWIPE_ACTIVATE_DX,
  SWIPE_ACTION_THRESHOLD,
  SWIPE_FLICK_MIN_DX,
  SWIPE_FLICK_VELOCITY,
  SWIPE_MAX_LEFT,
  SWIPE_MAX_RIGHT,
  SWIPE_RESISTANCE_START,
  TOAST_SWIPE_ACTIVATE_DY,
  clampSwipeTranslation,
  resolveSwipeOutcome,
  shouldClaimHorizontalSwipe,
  shouldClaimToastVerticalSwipe,
} from '../src/components/swipeGesture';
import { destroyAllDocs, extractItems, getListMeta } from '../src/sync/yjs-adapter';

const mockSendFamilyNotification = jest.fn(async () => {});
jest.mock('../src/notifications/NotificationManager', () => ({
  sendFamilyNotification: mockSendFamilyNotification,
}));
jest.mock('../src/sync/sync-manager', () => ({
  syncManager: {
    getEncryptionKey: () => new Uint8Array(32),
    registerList: jest.fn(),
  },
}));
jest.mock('../src/identity/device', () => ({
  getDeviceId: () => 'device-test-1',
}));
jest.mock('../src/crypto', () => {
  let seq = 0;
  return {
    generateUUID: async () => `item-uuid-${++seq}`,
  };
});

describe('swipeGesture helpers', () => {
  const bothEnabled = { canSwipeLeft: true, canSwipeRight: true };

  describe('shouldClaimHorizontalSwipe', () => {
    it('rejects vertical scroll gestures and tiny horizontal jitters', () => {
      expect(shouldClaimHorizontalSwipe(8, 40, bothEnabled)).toBe(false);
      expect(shouldClaimHorizontalSwipe(20, 25, bothEnabled)).toBe(false);
      expect(shouldClaimHorizontalSwipe(5, 0, bothEnabled)).toBe(false);
      expect(shouldClaimHorizontalSwipe(-5, 0, bothEnabled)).toBe(false);
      expect(shouldClaimHorizontalSwipe(SWIPE_ACTIVATE_DX - 1, 0, bothEnabled)).toBe(false);
      expect(shouldClaimHorizontalSwipe(Number.NaN, 0, bothEnabled)).toBe(false);
      expect(shouldClaimHorizontalSwipe(20, Number.POSITIVE_INFINITY, bothEnabled)).toBe(false);
    });

    it('claims clear right and left swipes when respective capabilities are enabled', () => {
      expect(shouldClaimHorizontalSwipe(20, 4, bothEnabled)).toBe(true);
      expect(shouldClaimHorizontalSwipe(-20, 4, bothEnabled)).toBe(true);
      expect(
        shouldClaimHorizontalSwipe(20, 4, { canSwipeLeft: true, canSwipeRight: false }),
      ).toBe(false);
      expect(
        shouldClaimHorizontalSwipe(-20, 4, { canSwipeLeft: false, canSwipeRight: true }),
      ).toBe(false);
    });
  });

  describe('clampSwipeTranslation', () => {
    it('clamps disabled swipe directions to 0', () => {
      expect(
        clampSwipeTranslation(40, { canSwipeLeft: true, canSwipeRight: false }),
      ).toBe(0);
      expect(
        clampSwipeTranslation(-40, { canSwipeLeft: false, canSwipeRight: true }),
      ).toBe(0);
      expect(clampSwipeTranslation(0, bothEnabled)).toBe(0);
      expect(clampSwipeTranslation(Number.NaN, bothEnabled)).toBe(0);
    });

    it('tracks linearly up to resistance start, then applies rubber-band cap', () => {
      expect(clampSwipeTranslation(60, bothEnabled)).toBe(60);
      expect(clampSwipeTranslation(-60, bothEnabled)).toBe(-60);
      expect(clampSwipeTranslation(SWIPE_RESISTANCE_START, bothEnabled)).toBe(
        SWIPE_RESISTANCE_START,
      );
      expect(clampSwipeTranslation(-SWIPE_RESISTANCE_START, bothEnabled)).toBe(
        -SWIPE_RESISTANCE_START,
      );

      const dampedRight = clampSwipeTranslation(SWIPE_RESISTANCE_START + 20, bothEnabled);
      expect(dampedRight).toBeGreaterThan(SWIPE_RESISTANCE_START);
      expect(dampedRight).toBeLessThan(SWIPE_RESISTANCE_START + 20);
      expect(clampSwipeTranslation(500, bothEnabled)).toBe(SWIPE_MAX_RIGHT);

      const dampedLeft = clampSwipeTranslation(-(SWIPE_RESISTANCE_START + 20), bothEnabled);
      expect(dampedLeft).toBeLessThan(-SWIPE_RESISTANCE_START);
      expect(dampedLeft).toBeGreaterThan(-(SWIPE_RESISTANCE_START + 20));
      expect(clampSwipeTranslation(-500, bothEnabled)).toBe(-SWIPE_MAX_LEFT);
    });
  });

  describe('resolveSwipeOutcome', () => {
    it('resolves distance threshold right → toggle and left → delete', () => {
      expect(resolveSwipeOutcome(SWIPE_ACTION_THRESHOLD, 0, bothEnabled)).toBe('toggle');
      expect(resolveSwipeOutcome(115, 0.1, bothEnabled)).toBe('toggle');
      expect(resolveSwipeOutcome(-SWIPE_ACTION_THRESHOLD, 0, bothEnabled)).toBe('delete');
      expect(resolveSwipeOutcome(-120, -0.1, bothEnabled)).toBe('delete');
    });

    it('resolves fast flick gestures beyond minimum distance', () => {
      expect(
        resolveSwipeOutcome(SWIPE_FLICK_MIN_DX + 5, SWIPE_FLICK_VELOCITY + 0.15, bothEnabled),
      ).toBe('toggle');
      expect(
        resolveSwipeOutcome(-(SWIPE_FLICK_MIN_DX + 5), -(SWIPE_FLICK_VELOCITY + 0.15), bothEnabled),
      ).toBe('delete');
    });

    it('cancels short drags, micro-jitters, non-finite inputs, and disabled sides', () => {
      expect(resolveSwipeOutcome(40, 0.2, bothEnabled)).toBe('cancel');
      expect(resolveSwipeOutcome(-40, -0.2, bothEnabled)).toBe('cancel');
      expect(resolveSwipeOutcome(20, 1.5, bothEnabled)).toBe('cancel');
      expect(resolveSwipeOutcome(-20, -1.5, bothEnabled)).toBe('cancel');
      expect(resolveSwipeOutcome(Number.NaN, 1.0, bothEnabled)).toBe('cancel');
      expect(resolveSwipeOutcome(100, Number.NaN, bothEnabled)).toBe('cancel');
      expect(
        resolveSwipeOutcome(100, 1.0, { canSwipeLeft: true, canSwipeRight: false }),
      ).toBe('cancel');
      expect(
        resolveSwipeOutcome(-100, -1.0, { canSwipeLeft: false, canSwipeRight: true }),
      ).toBe('cancel');
    });
  });
});

describe('useGroceryStore swipe toggle, delete, and undo restore round-trip', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSendFamilyNotification.mockClear();
  });

  afterEach(async () => {
    jest.clearAllTimers();
    jest.useRealTimers();
    const { useGroceryStore } = await import('../src/state/useGroceryStore');
    useGroceryStore.setState({ items: {}, activeListId: null });
    destroyAllDocs();
  });

  it('toggles checked/unchecked, soft-deletes, and restores item in Zustand and Yjs', async () => {
    const { useGroceryStore } = await import('../src/state/useGroceryStore');
    const listId = 'list-swipe-1';
    const meta = getListMeta(listId);
    meta.set('name', 'Weekly Groceries');
    meta.set('version', 1);

    const added = await useGroceryStore.getState().addItem({
      listId,
      familyId: 'fam-1',
      name: 'Bananas',
      quantity: 1,
      unit: 'bunch',
      category: 'produce',
      isChecked: false,
      addedBy: 'device-test-1',
      sortOrder: 1,
    });

    expect(useGroceryStore.getState().items[added.id]?.isChecked).toBe(false);

    // Swipe right → Check
    await useGroceryStore.getState().toggleChecked(added.id);
    expect(useGroceryStore.getState().items[added.id]?.isChecked).toBe(true);
    expect(extractItems(listId).find((i) => i.id === added.id)?.isChecked).toBe(true);

    // Swipe right again → Uncheck
    await useGroceryStore.getState().toggleChecked(added.id);
    expect(useGroceryStore.getState().items[added.id]?.isChecked).toBe(false);
    expect(extractItems(listId).find((i) => i.id === added.id)?.isChecked).toBe(false);

    // Swipe left → Soft-delete
    await useGroceryStore.getState().deleteItem(added.id);
    const deletedStoreItem = useGroceryStore.getState().items[added.id];
    const deletedYjsItem = extractItems(listId).find((i) => i.id === added.id);
    expect(deletedStoreItem?.isDeleted).toBe(true);
    expect(deletedStoreItem?.deletedAt).not.toBeNull();
    expect(deletedYjsItem?.isDeleted).toBe(true);

    // Undo toast → restoreItem
    await useGroceryStore.getState().restoreItem(added.id);
    const restoredStoreItem = useGroceryStore.getState().items[added.id];
    const restoredYjsItem = extractItems(listId).find((i) => i.id === added.id);
    expect(restoredStoreItem?.isDeleted).toBe(false);
    expect(restoredStoreItem?.deletedAt).toBeNull();
    expect(restoredStoreItem?.syncStatus).toBe('updated');
    expect(restoredYjsItem?.isDeleted).toBe(false);
    expect(restoredYjsItem?.deletedAt).toBeNull();
  });

  it('a late check leaves an item alone that someone else already checked', async () => {
    const { useGroceryStore } = await import('../src/state/useGroceryStore');
    const store = useGroceryStore.getState();
    const listId = 'list-late-check';
    const milk = await store.addItem({
      listId, name: 'Milk', quantity: 1, unit: 'pcs', category: 'dairy', isChecked: false, sortOrder: 0, addedBy: 'me',
    } as never);
    const checked = () => extractItems(listId).find((i) => i.id === milk.id)?.isChecked;

    await store.toggleChecked(milk.id); // the other person's check
    mockSendFamilyNotification.mockClear();
    await store.toggleChecked(milk.id, true); // this phone's, after the tick hold
    expect(checked()).toBe(true);
    expect(mockSendFamilyNotification).not.toHaveBeenCalled();

    await store.toggleChecked(milk.id, false);
    expect(checked()).toBe(false);
  });

  it('clears bought items together, on this list only, and each can come back', async () => {
    const { useGroceryStore } = await import('../src/state/useGroceryStore');
    const store = useGroceryStore.getState();
    const here = 'list-clear';
    const base = { quantity: 1, unit: 'pcs', category: 'dairy', isChecked: true, sortOrder: 0, addedBy: 'me' };
    const milk = await store.addItem({ ...base, name: 'Milk', listId: here } as never);
    const eggs = await store.addItem({ ...base, name: 'Eggs', listId: here } as never);
    const other = await store.addItem({ ...base, name: 'Rope', listId: 'list-other' } as never);

    store.clearItems(here, [milk.id, eggs.id, other.id]);
    const after = useGroceryStore.getState().items;
    expect([after[milk.id].isDeleted, after[eggs.id].isDeleted, after[other.id].isDeleted]).toEqual([true, true, false]);
    expect(extractItems(here).filter((i) => !i.isDeleted)).toHaveLength(0);

    await store.restoreItem(milk.id);
    expect(extractItems(here).filter((i) => !i.isDeleted).map((i) => i.name)).toEqual(['Milk']);
  });

  it('restoreItem is a safe no-op for non-deleted or unknown items', async () => {
    const { useGroceryStore } = await import('../src/state/useGroceryStore');
    const listId = 'list-swipe-2';
    const meta = getListMeta(listId);
    meta.set('name', 'Weekly Groceries');
    meta.set('version', 1);

    const added = await useGroceryStore.getState().addItem({
      listId,
      familyId: 'fam-1',
      name: 'Apples',
      quantity: 6,
      unit: 'pcs',
      category: 'produce',
      isChecked: false,
      addedBy: 'device-test-1',
      sortOrder: 1,
    });
    const beforeVersion = useGroceryStore.getState().items[added.id]?.version;

    await useGroceryStore.getState().restoreItem(added.id);
    await useGroceryStore.getState().restoreItem('does-not-exist');

    expect(useGroceryStore.getState().items[added.id]?.version).toBe(beforeVersion);
    expect(useGroceryStore.getState().items['does-not-exist']).toBeUndefined();
  });
});

describe('shouldClaimToastVerticalSwipe', () => {
  it('rejects taps, thumb jitters, horizontal drags, and non-finite inputs', () => {
    expect(shouldClaimToastVerticalSwipe(0, 0)).toBe(false);
    expect(shouldClaimToastVerticalSwipe(2, 3)).toBe(false);
    expect(shouldClaimToastVerticalSwipe(4, -6)).toBe(false);
    expect(shouldClaimToastVerticalSwipe(0, TOAST_SWIPE_ACTIVATE_DY - 1)).toBe(false);
    expect(shouldClaimToastVerticalSwipe(30, 5)).toBe(false);
    expect(shouldClaimToastVerticalSwipe(Number.NaN, -20)).toBe(false);
    expect(shouldClaimToastVerticalSwipe(0, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('claims deliberate vertical swipes to dismiss UndoToast', () => {
    expect(shouldClaimToastVerticalSwipe(0, -20)).toBe(true);
    expect(shouldClaimToastVerticalSwipe(4, 24)).toBe(true);
    expect(shouldClaimToastVerticalSwipe(3, -15)).toBe(true);
  });
});

describe('ItemRow, UndoToast, and GroceryListScreen swipe/undo wiring', () => {
  const itemRowSrc = fs.readFileSync(
    path.join(__dirname, '../src/components/ItemRow.tsx'),
    'utf8',
  );
  const undoToastSrc = fs.readFileSync(
    path.join(__dirname, '../src/components/UndoToast.tsx'),
    'utf8',
  );
  const screenSrc = fs.readFileSync(
    path.join(__dirname, '../src/screens/GroceryListScreen.tsx'),
    'utf8',
  );

  it('ItemRow wires PanResponder + swipeGesture helpers with opaque foreground and Check/Uncheck & Delete backdrops', () => {
    expect(itemRowSrc).toContain('PanResponder');
    expect(itemRowSrc).toContain('shouldClaimHorizontalSwipe');
    expect(itemRowSrc).toContain('clampSwipeTranslation');
    expect(itemRowSrc).toContain('resolveSwipeOutcome');
    expect(itemRowSrc).toContain('backgroundColor: palette.cardBg');
    expect(itemRowSrc).toContain('itemRowInner');
    expect(itemRowSrc).toContain("item.isChecked ? 'Uncheck' : 'Check'");
    expect(itemRowSrc).toContain('>Delete<');
  });

  it('ItemRow and the screen pass on what the person meant, not a flip', () => {
    expect(itemRowSrc).toContain('onToggleRef.current(itemRef.current.id, true)');
    expect(screenSrc).toContain('toggleChecked(id, checked)');
  });

  it('UndoToast avoids stealing Undo taps, nests no TouchableOpacity, guards settle/mount, and sits above the FAB', () => {
    expect(undoToastSrc).toContain('shouldClaimToastVerticalSwipe');
    expect(undoToastSrc).not.toMatch(/onMoveShouldSetPanResponder:\s*\(\)\s*=>\s*true/);
    expect(undoToastSrc).toContain('settledRef');
    expect(undoToastSrc).toContain('mountedRef');
    expect(undoToastSrc).toContain('<View style={styles.toastBar}>');
    expect(undoToastSrc).toContain('styles.messageTouch');
    expect(undoToastSrc).not.toContain('styles.toastTouchable');
    expect(undoToastSrc).toMatch(/bottom:\s*156/);
    // Elevation on a fading view flashes a hollow grey box on Android.
    expect(undoToastSrc).not.toMatch(/elevation:\s*\d/);
  });

  it('GroceryListScreen passes onDelete={handleSwipeDelete}, renders UndoToast after the AddBar, and applies idempotent undoAction', () => {
    const matches = screenSrc.match(/onDelete=\{handleSwipeDelete\}/g) ?? [];
    expect(matches.length).toBe(1);
    expect(screenSrc).toContain('action.itemIds.map((id) => restoreItem(id))');
    expect(screenSrc).toContain("action.kind === 'restoreDeleted'");
    expect(screenSrc).toContain('current.isChecked !== action.targetChecked');
    expect(screenSrc).toContain('key={toastState.toastKey}');

    const addBarIdx = screenSrc.indexOf('<AddBar');
    const undoToastIdx = screenSrc.indexOf('<UndoToast');
    expect(addBarIdx).toBeGreaterThan(-1);
    expect(undoToastIdx).toBeGreaterThan(addBarIdx);
  });
});
