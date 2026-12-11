/**
 * Smart Swap settings survive a restart: schema v7 columns, the v6 → v7
 * migration, and an encrypted round trip of swapBackup through
 * persistItem / loadItemsFromDB.
 *
 * Run: npx jest __tests__/smart-swap-storage.test.ts
 */
import { describe, it, expect, beforeEach } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import { Q } from '@nozbe/watermelondb';
import * as WatermelonDB from '@nozbe/watermelondb';

import { initCrypto } from '../src/crypto';
import { initDeviceIdentity, getDeviceKeypair } from '../src/identity/device';
import { ensureFamilyMembership, clearFamilyMembership } from '../src/identity/family';
import { persistItem, persistList, loadItemsFromDB } from '../src/storage/hydrate';
import { getDatabase } from '../src/storage/database';
import { schema } from '../src/storage/schema';
import { migrations } from '../src/storage/migrations';
import { FIELD_CONTEXTS, type GroceryItem, type GroceryList } from '../src/types';

const KEY = new Uint8Array(32).fill(4);

const list: GroceryList = {
  id: 'l1', familyId: 'default-family', name: 'list', description: undefined, storePreference: undefined,
  isActive: true, isDeleted: false, deletedAt: null, version: 1, syncStatus: 'synced', createdAt: 1, updatedAt: 1,
};

const makeItem = (id: string, extra: Partial<GroceryItem> = {}): GroceryItem => ({
  id, listId: 'l1', familyId: '', name: `item ${id}`, quantity: 1, unit: 'ea', category: 'dairy',
  isChecked: false, addedBy: 'dev', assignedTo: undefined, notes: undefined, sortOrder: 0,
  isDeleted: false, deletedAt: null, version: 1, syncStatus: 'synced', createdAt: 1, updatedAt: 1,
  ...extra,
});

const getRecord = async (id: string) =>
  (await getDatabase().get('grocery_items').query(Q.where('id', id)).fetch())[0] as any;

beforeEach(async () => {
  (SecureStore as any)._clearStore();
  await initCrypto();
  (WatermelonDB as any)._resetDB();
  await clearFamilyMembership();
  await initDeviceIdentity();
  await ensureFamilyMembership(getDeviceKeypair());
  await persistList(list, KEY);
});

describe('schema v7', () => {
  it('adds swap_mode and swap_backup to grocery_items', () => {
    expect(schema.version).toBe(7);
    const items = (schema as any).tables.find((t: any) => t.name === 'grocery_items');
    const names = items.columns.map((c: any) => c.name);
    expect(names).toContain('swap_mode');
    expect(names).toContain('swap_backup');
  });

  it('migrates v6 → v7 with an addColumns step on grocery_items', () => {
    const all = (migrations as any).migrations;
    const last = all[all.length - 1];
    expect(last.toVersion).toBe(7);
    expect(last.steps[0].table).toBe('grocery_items');
    expect(last.steps[0].columns.map((c: any) => c.name)).toEqual(['swap_mode', 'swap_backup']);
    expect(last.steps[0].columns.every((c: any) => c.isOptional === true)).toBe(true);
  });

  it('has a dedicated encryption context for the backup name', () => {
    expect(FIELD_CONTEXTS.GROCERY_ITEM_SWAP_BACKUP).toBe('grocery_item.swap_backup');
  });
});

describe('round trip', () => {
  it('keeps swapMode and swapBackup across a reload', async () => {
    await persistItem(makeItem('a', { swapMode: 'both', swapBackup: 'Plain yogurt' }), KEY);
    const [loaded] = await loadItemsFromDB(KEY);
    expect(loaded.swapMode).toBe('both');
    expect(loaded.swapBackup).toBe('Plain yogurt');
  });

  it('stores the backup name encrypted, never as plaintext', async () => {
    await persistItem(makeItem('a', { swapMode: 'fallback', swapBackup: 'Plain yogurt' }), KEY);
    const record = await getRecord('a');
    expect(typeof record.swapBackup).toBe('string');
    expect(record.swapBackup).not.toContain('Plain yogurt');
    expect(JSON.parse(record.swapBackup).ciphertext).toBeTruthy();
    expect(record.swapMode).toBe('fallback');
  });

  it('reads items without swap settings as unset', async () => {
    await persistItem(makeItem('a'), KEY);
    const [loaded] = await loadItemsFromDB(KEY);
    expect(loaded.swapMode).toBeUndefined();
    expect(loaded.swapBackup).toBeUndefined();
  });

  it('clears the settings when an item is saved without them', async () => {
    await persistItem(makeItem('a', { swapMode: 'both', swapBackup: 'Plain yogurt' }), KEY);
    await persistItem(makeItem('a', { version: 2 }), KEY);
    const [loaded] = await loadItemsFromDB(KEY);
    expect(loaded.swapMode).toBeUndefined();
    expect(loaded.swapBackup).toBeUndefined();
  });

  it('reads an unknown stored mode as unset', async () => {
    await persistItem(makeItem('a', { swapMode: 'both' }), KEY);
    const record = await getRecord('a');
    await getDatabase().write(async () => {
      await record.update((r: any) => { r.swapMode = 'turbo'; });
    });
    const [loaded] = await loadItemsFromDB(KEY);
    expect(loaded.swapMode).toBeUndefined();
  });
});
