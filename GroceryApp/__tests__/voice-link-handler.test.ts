/**
 * One-tap Google Home deep-link parser & dedupe tests (`pantryrun://link-voice?code=XXXXXX`).
 */

import { describe, it, expect, beforeEach } from '@jest/globals';
import {
  parseVoiceLinkDeepLink,
  shouldProcessVoiceLinkUrl,
  resetVoiceLinkDedupeForTests,
} from '../src/voice/voiceLinkHandler';

describe('parseVoiceLinkDeepLink', () => {
  it('accepts valid 6-digit pantryrun://, groceryapp://, and https://pantryrun.app/link-voice links', () => {
    expect(parseVoiceLinkDeepLink('pantryrun://link-voice?code=123456')).toEqual({ code: '123456' });
    expect(parseVoiceLinkDeepLink('groceryapp://link-voice?code=000999')).toEqual({ code: '000999' });
    expect(parseVoiceLinkDeepLink('https://pantryrun.app/link-voice?code=654321')).toEqual({ code: '654321' });
    expect(parseVoiceLinkDeepLink('https://www.pantryrun.app/link-voice?code=112233')).toEqual({ code: '112233' });
  });

  it('rejects non-6-digit codes, untrusted schemes/hosts, and oversized URLs', () => {
    const rejected = [
      '',
      'not a url',
      'pantryrun://link-voice',
      'pantryrun://link-voice?code=',
      'pantryrun://link-voice?code=12345',
      'pantryrun://link-voice?code=1234567',
      'pantryrun://link-voice?code=12345a',
      'pantryrun://link-voice?code=abcdef',
      'pantryrun://add?item=milk&code=123456',
      'pantryrun://invite?token=abc&code=123456',
      'http://pantryrun.app/link-voice?code=123456',
      'https://evil.example/link-voice?code=123456',
      'https://pantryrun.app.evil.com/link-voice?code=123456',
      'javascript:alert(1)',
      `pantryrun://link-voice?code=123456&pad=${'x'.repeat(1200)}`,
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
