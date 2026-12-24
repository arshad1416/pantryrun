/**
 * One-tap voice-assistant deep-link parser & dedupe tests (`pantryrun://link-voice?code=XXXXXX`).
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

jest.mock('../src/identity/family', () => ({
  getFamilyId: jest.fn(async () => 'fam-1'),
}));
jest.mock('../src/crypto', () => ({
  getMasterKey: jest.fn(async () => new Uint8Array(32)),
  encryptMasterKeyWithAssistantPublicKey: jest.fn(async () => 'sealed-b64'),
}));
const mockConnect = jest.fn(async () => 'connected');
jest.mock('../src/identity/serverConnection', () => ({ connectToServer: () => mockConnect() }));

import {
  linkVoiceAssistantWithCode,
  parseVoiceLinkDeepLink,
  shouldProcessVoiceLinkUrl,
  resetVoiceLinkDedupeForTests,
} from '../src/voice/voiceLinkHandler';

describe('parseVoiceLinkDeepLink', () => {
  it('accepts valid 8-char alphanumeric and 6-digit pantryrun://, groceryapp://, and https://pantryrun.app/link-voice links', () => {
    expect(parseVoiceLinkDeepLink('pantryrun://link-voice?code=K7M9P2X4')).toEqual({ code: 'K7M9P2X4' });
    expect(parseVoiceLinkDeepLink('pantryrun://link-voice?code=k7m9p2x4')).toEqual({ code: 'K7M9P2X4' });
    expect(parseVoiceLinkDeepLink('groceryapp://link-voice?code=000999')).toEqual({ code: '000999' });
    expect(parseVoiceLinkDeepLink('https://pantryrun.app/link-voice?code=ABCD2345')).toEqual({ code: 'ABCD2345' });
    expect(parseVoiceLinkDeepLink('https://www.pantryrun.app/link-voice?code=112233')).toEqual({ code: '112233' });
  });

  it('rejects too-short, too-long, non-alphanumeric codes, untrusted schemes/hosts, and oversized URLs', () => {
    const rejected = [
      '',
      'not a url',
      'pantryrun://link-voice',
      'pantryrun://link-voice?code=',
      'pantryrun://link-voice?code=12345',
      `pantryrun://link-voice?code=${'A'.repeat(33)}`,
      'pantryrun://link-voice?code=K7M9-P2X4',
      'pantryrun://link-voice?code=K7M9%20P2X4',
      'pantryrun://add?item=milk&code=K7M9P2X4',
      'pantryrun://invite?token=abc&code=K7M9P2X4',
      'http://pantryrun.app/link-voice?code=K7M9P2X4',
      'https://evil.example/link-voice?code=K7M9P2X4',
      'https://pantryrun.app.evil.com/link-voice?code=K7M9P2X4',
      'javascript:alert(1)',
      `pantryrun://link-voice?code=K7M9P2X4&pad=${'x'.repeat(1200)}`,
      null as unknown as string,
    ];
    for (const url of rejected) {
      expect(parseVoiceLinkDeepLink(url)).toBeNull();
    }
  });
});

describe('shouldProcessVoiceLinkUrl', () => {
  beforeEach(() => {
    resetVoiceLinkDedupeForTests();
  });

  it('deduplicates identical deep links within 5 seconds and allows new codes immediately', () => {
    const u1 = 'pantryrun://link-voice?code=123456';
    const u2 = 'pantryrun://link-voice?code=654321';
    expect(shouldProcessVoiceLinkUrl(u1, 10_000)).toBe(true);
    expect(shouldProcessVoiceLinkUrl(u1, 10_500)).toBe(false);
    expect(shouldProcessVoiceLinkUrl(u1, 14_999)).toBe(false);
    expect(shouldProcessVoiceLinkUrl(u1, 15_000)).toBe(true);
    expect(shouldProcessVoiceLinkUrl(u2, 15_100)).toBe(true);
  });
});

describe('linkVoiceAssistantWithCode', () => {
  it('asks the relay for the key of this pairing session (?code=), then pairs', async () => {
    const calls: string[] = [];
    const realFetch = global.fetch;
    global.fetch = jest.fn(async (url: any) => {
      calls.push(String(url));
      return String(url).includes('/api/assistant/public-key')
        ? new Response('-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----', { status: 200 })
        : new Response('{"success":true}', { status: 200 });
    }) as any;
    try {
      await expect(linkVoiceAssistantWithCode('k7m9p2x4', 'https://relay.example')).resolves.toEqual({ ok: true });
    } finally {
      global.fetch = realFetch;
    }
    expect(calls).toEqual([
      'https://relay.example/api/assistant/public-key?code=K7M9P2X4',
      'https://relay.example/api/oauth/pair',
    ]);
    expect(mockConnect).toHaveBeenCalledTimes(1);
  });

  it('hands over no key when the lists cannot sync, because nothing said would arrive', async () => {
    mockConnect.mockResolvedValueOnce('offline');
    const realFetch = global.fetch;
    global.fetch = jest.fn() as any;
    try {
      await expect(linkVoiceAssistantWithCode('k7m9p2x4', 'https://relay.example')).resolves.toMatchObject({ ok: false });
      expect(global.fetch).not.toHaveBeenCalled();
    } finally {
      global.fetch = realFetch;
    }
  });
});
