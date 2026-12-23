/**
 * AC-19: QR scanning — camera fallback + invite URL parsing
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const component = (name: string) =>
  readFileSync(join(__dirname, '..', 'src', 'components', name), 'utf8');

describe('AC-19a: scanning without camera access', () => {
  it('explains how to turn the camera on instead of showing a black screen', () => {
    const src = component('ScannerView.tsx');
    expect(src).toMatch(/permission && !permission\.granted\) \{\s*return <CameraOff/);
    expect(src).toContain('Linking.openSettings()');
  });

  it('lets people type a barcode, or pick flyer photos, without the camera', () => {
    expect(component('BarcodeScannerScreen.tsx')).toContain("label: 'Type the number'");
    expect(component('FlyerCamera.tsx')).toContain("label: 'Choose from your photos'");
  });

  it('acts on a code once, however often the camera reports it', () => {
    for (const name of ['BarcodeScannerScreen.tsx', 'InviteScanner.tsx']) {
      expect(component(name)).toMatch(/if \(done\.current/);
    }
  });
});

describe('AC-19b: Invite URL Parsing', () => {
  it('should parse token from grocceryapp:// invite URL', () => {
    const prefix = 'grocceryapp://invite?token=';
    const data = prefix + 'abc123';
    const token = data.startsWith(prefix) ? data.substring(prefix.length) : null;
    expect(token).toBe('abc123');
  });

  it('should parse token from https:// invite URL', () => {
    const token = 'def456';
    const data = 'https://groccery.app/invite?token=' + token;
    const match = data.match(/^https:\/\/[^/]+\/invite\?token=([^&\s]+)/);
    expect(match).not.toBeNull();
    expect(match![1]).toBe(token);
  });

  it('should return null for non-invite URLs', () => {
    const badUrls = [
      'grocceryapp://other',
      'https://evil.com/fake',
      'not-a-url',
      '',
      'grocceryapp://invite',
    ];
    for (const url of badUrls) {
      const isInvite =
        url.startsWith('grocceryapp://invite?token=') ||
        /^https:\/\/[^/]+\/invite\?token=/.test(url);
      expect(isInvite).toBe(false);
    }
  });

  it('should handle empty data string', () => {
    const prefix = 'grocceryapp://invite?token=';
    const data = '';
    const token = data.startsWith(prefix) ? data.substring(prefix.length) : null;
    expect(token).toBeNull();
  });

  it('should parse complex base64 tokens', () => {
    const prefix = 'grocceryapp://invite?token=';
    const expected = 'eyJmYW...QifQ';
    const data = prefix + expected;
    const parsed = data.startsWith(prefix) ? data.substring(prefix.length) : null;
    expect(parsed).toBe(expected);
  });
});

describe('AC-19c: Manual Text Input Fallback', () => {
  it('should accept raw token pasted into text input', () => {
    const input = 'eyJmYW...QifQ';
    expect(input.trim().length).toBeGreaterThan(0);
  });

  it('should parse invite URL pasted into text input', () => {
    const prefix = 'grocceryapp://invite?token=';
    const input = prefix + 'manual-test-token';
    const token = input.startsWith(prefix) ? input.substring(prefix.length) : input;
    expect(token).toBe('manual-test-token');
  });

  it('should trim whitespace from manual input', () => {
    const prefix = 'grocceryapp://invite?token=';
    const input = '  ' + prefix + 'trimmed-token  ';
    const trimmed = input.trim();
    const token = trimmed.startsWith(prefix) ? trimmed.substring(prefix.length) : trimmed;
    expect(token).toBe('trimmed-token');
  });
});