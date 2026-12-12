/**
 * persistItem's update branch must write every mutable field the create branch
 * writes. It used to omit assignedTo, sortOrder (and imageUrl, which neither
 * branch nor loadItemsFromDB handled), so reassigning, reordering or changing
 * an item's image never reached the DB and vanished on cold start.
 *
 * Run: npx jest __tests__/persist-item-update.test.ts
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import * as WatermelonDB from '@nozbe/watermelondb';

import { initCrypto } from '../src/crypto';
import { initDeviceIdentity, getDeviceKeypair } from '../src/identity/device';
import { ensureFamilyMembership, clearFamilyMembership } from '../src/identity/family';
import {
  persistItem,
  persistList,
  loadItemsFromDB,
} from '../src/storage/hydrate';
import type { GroceryItem, GroceryList } from '../src/types';

/** The device's current key, and the key a pre-join row was written under. */
const KEY_NOW = new Uint8Array(32).fill(4);
const KEY_OLD = new Uint8Array(32).fill(9);

const makeList = (id: string, familyId = 'default-family'): GroceryList => ({
  id,
  familyId,
  name: `list ${id}`,
  description: undefined,
  storePreference: undefined,
  isActive: true,
  isDeleted: false,
  deletedAt: null,
  version: 1,
  syncStatus: 'synced',
  createdAt: 1,
  updatedAt: 1,
});

const makeItem = (id: string, listId: string, familyId = ''): GroceryItem => ({
  id,
  listId,
  familyId,
  name: `item ${id}`,
  quantity: 1,
  unit: 'ea',
  category: 'other',
  isChecked: false,
  addedBy: 'dev',
  assignedTo: undefined,
  notes: undefined,
  sortOrder: 0,
  isDeleted: false,
  deletedAt: null,
  version: 1,
  syncStatus: 'synced',
  createdAt: 1,
  updatedAt: 1,
});

beforeEach(async () => {
  (SecureStore as any)._clearStore();
  await initCrypto();
  (WatermelonDB as any)._resetDB();
  await clearFamilyMembership();
  await initDeviceIdentity();
  await ensureFamilyMembership(getDeviceKeypair());
});

describe('persistItem update branch', () => {
  it('persists a changed assignee, order and image', async () => {
    await persistList(makeList('l1'), KEY_NOW);
    await persistItem(
      { ...makeItem('i1', 'l1'), assignedTo: 'alice', sortOrder: 1, imageUrl: 'https://img/a.png' },
      KEY_NOW,
    );
    await persistItem(
      { ...makeItem('i1', 'l1'), assignedTo: 'bob', sortOrder: 7, imageUrl: 'https://img/b.png', version: 2 },
      KEY_NOW,
    );

    const [item] = await loadItemsFromDB(KEY_NOW);
    expect(item.assignedTo).toBe('bob');
    expect(item.sortOrder).toBe(7);
    expect(item.imageUrl).toBe('https://img/b.png');
  });

  it('clears assignee and image when they are removed', async () => {
    await persistList(makeList('l1'), KEY_NOW);
    await persistItem(
      { ...makeItem('i1', 'l1'), assignedTo: 'alice', imageUrl: 'https://img/a.png' },
      KEY_NOW,
    );
    await persistItem({ ...makeItem('i1', 'l1'), assignedTo: undefined, imageUrl: undefined }, KEY_NOW);

    const [item] = await loadItemsFromDB(KEY_NOW);
    expect(item.assignedTo ?? null).toBeNull();
    expect(item.imageUrl ?? null).toBeNull();
  });
});
