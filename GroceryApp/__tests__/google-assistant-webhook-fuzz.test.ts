/**
 * Fix-and-fuzz suite for google-assistant-webhook/index.js pure command,
 * compound-item splitting, and quantity boundary parsers.
 */

import { describe, it, expect } from '@jest/globals';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const webhook = require('../../google-assistant-webhook/index.js');

describe('google-assistant-webhook parser fuzz', () => {
  it('parses modern Smart Home JSON payloads and legacy Dialogflow payloads', () => {
    expect(
      webhook.parseIncomingCommand({ action: 'add', item: 'milk and eggs', listName: 'Costco', quantity: 2 }),
    ).toEqual({
      format: 'smart-home',
      intent: 'AddItemIntent',
      parameters: { ItemName: 'milk and eggs', Quantity: 2, Unit: undefined, ListName: 'Costco' },
    });

    expect(webhook.parseIncomingCommand({ action: 'list' })).toEqual({
      format: 'smart-home',
      intent: 'GetListIntent',
      parameters: {},
    });

    expect(webhook.parseIncomingCommand({ action: 'check', item: 'milk' })).toEqual({
      format: 'smart-home',
      intent: 'CheckOffIntent',
      parameters: { ItemName: 'milk' },
    });

    expect(
      webhook.parseIncomingCommand({
        queryResult: { intent: { displayName: 'AddItemIntent' }, parameters: { ItemName: 'eggs' } },
      }),
    ).toEqual({
      format: 'dialogflow',
      intent: 'AddItemIntent',
      parameters: { ItemName: 'eggs' },
    });
  });

  it('rejects hostile, non-object, array, and non-string webhook payloads safely', () => {
    const hostile = [
      null,
      undefined,
      'string',
      42,
      [],
      [{ action: 'add', item: 'milk' }],
      { action: ['add'], item: { toString: null } },
      { action: { nested: true }, item: 12345 },
      { queryResult: { intent: { displayName: 123 } } },
      { queryResult: { intent: { displayName: 'AddItemIntent' }, parameters: ['bad'] } },
    ];
    for (const payload of hostile) {
      expect(() => webhook.parseIncomingCommand(payload)).not.toThrow();
    }
    expect(webhook.parseIncomingCommand([])).toBeNull();
    expect(webhook.parseIncomingCommand({ action: ['add'], item: { toString: null } })).toBeNull();

    // Non-finite quantities are dropped (undefined), never passed as Infinity/NaN
    const infCmd = webhook.parseIncomingCommand({ action: 'add', item: 'milk', quantity: Infinity });
    expect(infCmd.parameters.Quantity).toBeUndefined();
    const negCmd = webhook.parseIncomingCommand({ action: 'add', item: 'milk', quantity: -5 });
    expect(negCmd.parameters.Quantity).toBeUndefined();
  });

  it('preserves compound grocery items and caps flood payloads in splitSpokenItems', () => {
    expect(webhook.splitSpokenItems('add mac and cheese and half and half to my grocery list')).toEqual([
      'mac and cheese',
      'half and half',
    ]);
    expect(webhook.splitSpokenItems(null)).toEqual([]);
    expect(webhook.splitSpokenItems({ bad: true })).toEqual([]);

    const flood = Array.from({ length: 100 }, (_, i) => `item${i}`).join(', ');
    expect(webhook.splitSpokenItems(flood).length).toBe(20);
  });

  it('bounds numeric overflow and strips control chars in parseSpokenItem', () => {
    const huge = `${'9'.repeat(350)} cartons of milk`;
    const parsed = webhook.parseSpokenItem(huge);
    expect(Number.isFinite(parsed.quantity)).toBe(true);
    expect(parsed.quantity).toBeGreaterThan(0);
    expect(parsed.quantity).toBeLessThanOrEqual(9999);
    expect(parsed.name.length).toBeLessThanOrEqual(120);

    const ctrl = webhook.parseSpokenItem('2 kg\u0000\u0007 chicken');
    expect(ctrl.name).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(webhook.inferItemCategory(null)).toBe('other');
    expect(webhook.inferItemCategory('2% organic milk')).toBe('dairy');
  });

  it('parses Google Home Cloud-to-cloud Smart Home SYNC/QUERY/DISCONNECT intents and builds a valid SYNC response', () => {
    expect(
      webhook.parseIncomingCommand({
        requestId: 'req-123',
        inputs: [{ intent: 'action.devices.SYNC' }],
      }),
    ).toEqual({
      format: 'google-smart-home',
      requestId: 'req-123',
      intent: 'action.devices.SYNC',
      payload: {},
      parameters: {},
    });

    const syncResp = webhook.buildSmartHomeSyncResponse('req-123', 'fam-abc');
    expect(syncResp.requestId).toBe('req-123');
    expect(syncResp.payload.agentUserId).toBe('fam-abc');
    expect(syncResp.payload.devices[0].id).toBe('pantryrun-shopping-list');
    expect(syncResp.payload.devices[0].type).toBe('action.devices.types.SCENE');
  });
});
