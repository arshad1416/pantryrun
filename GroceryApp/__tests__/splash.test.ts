/** The launch screen and the first frame the app draws have to line up. */

import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const RES = 'android/app/src/main/res';
const splash = read('src/screens/SplashScreen.tsx');

describe('splash', () => {
  it('is the same green as the Android launch screen', () => {
    expect(read(`${RES}/values/colors.xml`)).toContain('name="splash_background">#15803D<');
    expect(splash).toContain("const GREEN = '#15803D'");
  });

  it('draws the basket at the size and place Android drew it', () => {
    const icon = read(`${RES}/drawable/splash_icon.xml`);
    expect(icon).toContain('android:scaleX="3.2"');
    expect(splash).toContain(`const MARK = ${3.2 * 40}`);
  });

  it('waits for startup, and respects reduce motion', () => {
    expect(splash).toContain('if (!played || !canFinish) return;');
    expect(splash).toContain('isReduceMotionEnabled()');
  });
});
