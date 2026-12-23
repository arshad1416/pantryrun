/**
 * Android draws edge-to-edge (targetSdk 36): screens must keep their own
 * content out from under the status bar and the navigation bar.
 *
 * Source-level checks, like welcome.test.ts.
 */

import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

const PUSHED_WITH_OWN_HEADER = [
  'src/screens/ItemEditScreen.tsx',
  'src/screens/HelpScreen.tsx',
  'src/screens/PrivacyScreen.tsx',
  'src/screens/RecoveryScreen.tsx',
  'src/screens/PairingScreen.tsx',
];

describe('safe areas', () => {
  it('Welcome illustrations fit the screen width instead of being cropped', () => {
    const src = read('src/screens/WelcomeScreen.tsx');
    expect(src).toMatch(/style=\{\{ width, height: Math\.round\(\(width \* 678\) \/ 900\) \}\}/);
    expect(src).toMatch(/resizeMode="contain"/);
    expect(src).not.toMatch(/resizeMode="cover"/);
    expect(src).not.toMatch(/aspectRatio: 900 \/ 678/);
  });

  it.each(PUSHED_WITH_OWN_HEADER)('%s pads the top outside the ScrollView and the bottom inside it', (file) => {
    const src = read(file);
    // The status-bar strip belongs to a non-scrolling wrapper, so scrolled
    // content can never slide under it.
    expect(src).toMatch(/<View style=\{\[styles\.container, \{[^}]*paddingTop: insets\.top \}\]\}>[\s\S]*?<(Form)?ScrollView/);
    expect(src).not.toMatch(/<(Form)?ScrollView[^>]*paddingTop: insets\.top/);
    expect(src).toMatch(/contentContainerStyle=\{\{ paddingBottom: insets\.bottom \+ 24 \}\}/);
  });

  it('Settings keeps its last rows above the navigation bar and scrolled rows out from under the clock', () => {
    const src = read('src/screens/SettingsScreen.tsx');
    expect(src).toMatch(/contentContainerStyle=\{\{ paddingBottom: insets\.bottom \+ 24 \}\}/);
    // The header sits above the scrolling part, so nothing slides under the clock.
    expect(src.indexOf('<ScreenHeader')).toBeLessThan(src.indexOf('<FormScrollView'));
  });
});
