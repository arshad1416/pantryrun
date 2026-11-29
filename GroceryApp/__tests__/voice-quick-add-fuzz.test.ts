/**
 * Fix-and-fuzz suite for Voice NLP, Google Assistant App Actions deep-link
 * parsing, compound grocery splitting, intra-batch duplicate aggregation,
 * and cold-start deep-link deduplication.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { parseVoiceText } from '../src/voice/nlp';
import {
  splitSpokenItems,
  parseAddDeepLink,
  shouldProcessAddDeepLink,
  resetAddDeepLinkDedupeForTests,
  MAX_ITEMS_PER_REQUEST,
  MAX_ITEM_NAME_LEN,
  MAX_LIST_NAME_LEN,
  MAX_VOICE_ITEM_QUANTITY,
} from '../src/voice/quickAddHandler';

describe('voice NLP prototype & numeric overflow fuzz', () => {
  const protoKeys = ['__proto__', 'prototype', ...Object.getOwnPropertyNames(Object.prototype)];

  it.each(protoKeys)('never resolves Object.prototype key %s as number word or unit', (key) => {
    const r1 = parseVoiceText(`${key} milk`);
    expect(typeof r1.quantity).toBe('number');
    expect(Number.isFinite(r1.quantity)).toBe(true);
    expect(r1.quantity).toBeGreaterThan(0);

    const r2 = parseVoiceText(`2 ${key} milk`);
    expect(typeof r2.quantity).toBe('number');
    expect(Number.isFinite(r2.quantity)).toBe(true);
    expect(typeof r2.unit).toBe('string');

    const r3 = parseVoiceText(`2 x 500 ${key} milk`);
    expect(typeof r3.quantity).toBe('number');
    expect(Number.isFinite(r3.quantity)).toBe(true);
    expect(typeof r3.unit).toBe('string');
  });

  it('never emits Infinity, NaN, or non-positive quantities for extreme numeric phrases', () => {
    const huge = '9'.repeat(350);
    const inputs = [
      `${huge} milk`,
      `milk x${huge}`,
      `${huge} x ${huge} ml milk`,
      `9999999999 dozen eggs`,
      `1/0 milk`,
      `0/0 eggs`,
      `0 milk`,
      `0.000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001 milk`,
      `milk\u0000\u0007\u001b`,
      null as unknown as string,
      undefined as unknown as string,
      12345 as unknown as string,
    ];

    for (const input of inputs) {
      const parsed = parseVoiceText(input);
      expect(typeof parsed.quantity).toBe('number');
      expect(Number.isFinite(parsed.quantity)).toBe(true);
      expect(parsed.quantity).toBeGreaterThan(0);
      expect(parsed.quantity).toBeLessThanOrEqual(10_000);
      expect(typeof parsed.name).toBe('string');
      expect(typeof parsed.unit).toBe('string');
    }
  });
});

describe('splitSpokenItems & parseAddDeepLink security and boundary fuzz', () => {
  it('preserves common compound grocery items and fractional "and a half" phrases', () => {
    expect(splitSpokenItems('mac and cheese and milk')).toEqual(['mac and cheese', 'milk']);
    expect(splitSpokenItems('half and half, salt and pepper, and bananas')).toEqual([
      'half and half',
      'salt and pepper',
      'bananas',
    ]);
    expect(splitSpokenItems('peanut butter and jelly and bread')).toEqual([
      'peanut butter and jelly',
      'bread',
    ]);
    expect(splitSpokenItems('one and a half litres of milk and eggs')).toEqual([
      'one and a half litres of milk',
      'eggs',
    ]);
  });

  it('rejects untrusted schemes and hosts on deep links', () => {
    const rejected = [
      'http://pantryrun.app/add?item=milk',
      'https://evil.example/add?item=milk',
      'https://pantryrun.app.evil.com/add?item=milk',
      'javascript:alert(1)',
      'file:///add?item=milk',
      'ftp://add?item=milk',
      'data:text/html,/add?item=milk',
      'pantryrun://invite?token=secret',
      'not a url at all',
      '',
      null as unknown as string,
      `pantryrun://add?item=${'a'.repeat(5000)}`,
    ];
    for (const url of rejected) {
      expect(parseAddDeepLink(url)).toBeNull();
    }
  });

  it('bounds item count, name length, list name length, and strips control characters', () => {
    const flood = Array.from({ length: 80 }, (_, i) => `item${i}`).join(',');
    const req = parseAddDeepLink(`pantryrun://add?item=${encodeURIComponent(flood)}`);
    expect(req).not.toBeNull();
    expect(req!.items.length).toBe(MAX_ITEMS_PER_REQUEST);

    const longName = 'x'.repeat(300);
    const longList = 'L'.repeat(200);
    const req2 = parseAddDeepLink(
      `pantryrun://add?item=${encodeURIComponent(`milk\x00\x07 ${longName}`)}&list=${encodeURIComponent(longList)}`,
    );
    expect(req2).not.toBeNull();
    expect(req2!.items[0].name.length).toBeLessThanOrEqual(MAX_ITEM_NAME_LEN);
    expect(req2!.items[0].name).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(req2!.listName!.length).toBeLessThanOrEqual(MAX_LIST_NAME_LEN);
  });

  it('deduplicates identical cold-start deep links within the 3-second window', () => {
    resetAddDeepLinkDedupeForTests();
    const url = 'pantryrun://add?item=milk';
    expect(shouldProcessAddDeepLink(url, 10_000)).toBe(true);
    expect(shouldProcessAddDeepLink(url, 10_200)).toBe(false);
    expect(shouldProcessAddDeepLink(url, 12_999)).toBe(false);
    expect(shouldProcessAddDeepLink(url, 13_000)).toBe(true);
    expect(shouldProcessAddDeepLink('pantryrun://add?item=eggs', 13_100)).toBe(true);
  });
});

describe('executeVoiceQuickAdd intra-batch dedupe, bounds & concurrency', () => {
  const mockAddItem = jest.fn<any>();
  const mockUpdateItem = jest.fn<any>();
  const mockLoadItems = jest.fn<any>();
  const mockLoadLists = jest.fn<any>();
  const mockCreateList = jest.fn<any>();

  const listState = {
    lists: {
      l1: { id: 'l1', name: 'Weekly Groceries', familyId: 'fam1', isDeleted: false, updatedAt: 100 },
    },
    loadLists: mockLoadLists,
    createList: mockCreateList,
  };

  let groceryItems: Record<string, any> = {};

  beforeEach(() => {
    jest.resetModules();
    mockAddItem.mockReset().mockResolvedValue(undefined);
    mockUpdateItem.mockReset().mockResolvedValue(undefined);
    mockLoadItems.mockReset().mockResolvedValue(undefined);
    mockLoadLists.mockReset().mockResolvedValue(undefined);
    mockCreateList.mockReset().mockResolvedValue(listState.lists.l1);
    groceryItems = {};

    jest.doMock('../src/state/useListStore', () => ({
      useListStore: { getState: () => listState },
    }));
    jest.doMock('../src/state/useGroceryStore', () => ({
      useGroceryStore: {
        getState: () => ({
          items: groceryItems,
          loadItems: mockLoadItems,
          addItem: mockAddItem,
          updateItem: mockUpdateItem,
        }),
      },
    }));
    jest.doMock('../src/state/useFamilyStore', () => ({
      useFamilyStore: { getState: () => ({ activeMemberId: 'member-1' }) },
    }));
  });

  it('aggregates duplicate items within one phrase instead of creating duplicates', async () => {
    const { executeVoiceQuickAdd: exec } = await import('../src/voice/quickAddHandler');
    const result = await exec({
      items: [
        { name: 'Milk', quantity: 1, unit: '', confidence: 0.8 },
        { name: 'milk', quantity: 2, unit: '', confidence: 0.8 },
      ],
    });
    expect(result?.addedItems).toEqual(['Milk']);
    expect(mockAddItem).toHaveBeenCalledTimes(1);
    const addedCall = mockAddItem.mock.calls[0][0] as { quantity: number; sortOrder: number };
    expect(addedCall.quantity).toBe(3);
  });

  it('merges intra-batch duplicates into an existing unchecked item without lost updates and caps quantity', async () => {
    groceryItems = {
      item1: {
        id: 'item1',
        listId: 'l1',
        name: 'Milk',
        quantity: 9995,
        isChecked: false,
        isDeleted: false,
        sortOrder: NaN,
      },
    };
    const { executeVoiceQuickAdd: exec } = await import('../src/voice/quickAddHandler');
    const result = await exec({
      items: [
        { name: 'milk', quantity: 3, unit: '', confidence: 0.8 },
        { name: 'Milk', quantity: 10, unit: '', confidence: 0.8 },
        { name: 'Eggs', quantity: 12, unit: 'each', confidence: 0.9 },
      ],
    });

    expect(result?.mergedItems).toEqual(['milk']);
    expect(result?.addedItems).toEqual(['Eggs']);
    expect(mockUpdateItem).toHaveBeenCalledTimes(1);
    expect(mockUpdateItem).toHaveBeenCalledWith('item1', { quantity: MAX_VOICE_ITEM_QUANTITY });
    expect(mockAddItem).toHaveBeenCalledTimes(1);
    const addedCall = mockAddItem.mock.calls[0][0] as { quantity: number; sortOrder: number };
    expect(Number.isFinite(addedCall.sortOrder)).toBe(true);
    expect(addedCall.sortOrder).toBe(1);
  });
});
