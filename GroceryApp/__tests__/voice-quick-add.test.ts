/**
 * Google Assistant App Actions & Google Home Routine quick-add tests.
 */

import { describe, it, expect } from '@jest/globals';
import { splitSpokenItems, parseAddDeepLink } from '../src/voice/quickAddHandler';

describe('splitSpokenItems', () => {
  it('splits multi-item spoken phrases cleanly', () => {
    expect(splitSpokenItems('add milk and organic eggs to my grocery list')).toEqual([
      'milk',
      'organic eggs',
    ]);
    expect(splitSpokenItems('2 loaves of bread, butter, and bananas')).toEqual([
      '2 loaves of bread',
      'butter',
      'bananas',
    ]);
  });

  it('returns empty array for blank input', () => {
    expect(splitSpokenItems('   ')).toEqual([]);
  });
});

describe('parseAddDeepLink', () => {
  it('parses pantryrun://add?item=... URLs from Google Assistant App Actions', () => {
    const req = parseAddDeepLink('pantryrun://add?item=2%20litres%20of%20milk%20and%20eggs&list=Weekly');
    expect(req).not.toBeNull();
    expect(req?.listName).toBe('Weekly');
    expect(req?.items.length).toBe(2);
    expect(req?.items[0].name.toLowerCase()).toContain('milk');
    expect(req?.items[0].quantity).toBe(2);
    expect(req?.items[1].name.toLowerCase()).toContain('eggs');
  });

  it('supports groceryapp://add and https://pantryrun.app/add', () => {
    expect(parseAddDeepLink('groceryapp://add?item=bananas')?.items[0].name.toLowerCase()).toBe('bananas');
    expect(parseAddDeepLink('https://pantryrun.app/add?item=coffee')?.items[0].name.toLowerCase()).toBe('coffee');
  });

  it('ignores non-add URLs such as invite links', () => {
    expect(parseAddDeepLink('pantryrun://invite?token=abc')).toBeNull();
    expect(parseAddDeepLink('pantryrun://add')).toBeNull();
  });
});
