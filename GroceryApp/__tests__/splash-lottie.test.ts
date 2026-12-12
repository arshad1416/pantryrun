/**
 * Splash scene 4 — optional Lottie logo with the hand-built logo as fallback.
 * Source-reading, like welcome.test.ts.
 * Run: npx jest __tests__/splash-lottie.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
const src = read('src/screens/SplashScreen.tsx');

describe('SplashScreen Lottie logo', () => {
  it('reaches Lottie only through lottieSupport and LottieScene', () => {
    expect(src).toContain("from '../components/lottieSupport'");
    expect(src).toContain("from '../components/LottieScene'");
    expect(src).toContain('getLottie()');
    expect(src).toContain('getLogoSource()');
    expect(src).not.toMatch(/from 'lottie-react-native'|require\(['"]lottie-react-native/);
    expect(src).not.toMatch(/assets\/lottie/);
  });

  it('covers the whole 450x800 design canvas', () => {
    expect(src).toMatch(/width=\{DESIGN_W\}\s+height=\{DESIGN_H\}/);
  });

  it('keeps the hand-built logo as the fallback', () => {
    expect(src).toContain('<LogoBagSvg />');
    expect(src).toContain('WORDMARK.map');
    expect(src).toContain('SMART FAMILY GROCERY LIST');
    expect(src).toContain('const scene4 = () => {');
    // The sheen / letters / tagline timeline is still there for the fallback.
    expect(src).toContain('at(1100, tm(v.sheen');
    expect(src).toContain('at(700, Animated.stagger(50, v.letters');
    expect(src).toContain('at(1250, tm(v.tagline');
  });

  it('mounts the Lottie only from scene 4 and rewinds it on reset', () => {
    expect(src).toContain('setLogoMounted(true)');
    expect(src).toMatch(/resetAll = \(\) => \{[\s\S]*?setLogoPlaying\(false\)[\s\S]*?setLogoMounted\(false\)/);
    expect(src).toContain('const LOGO_LOTTIE_START_MS = 380');
    expect(src).toContain('LOGO_LOTTIE_START_MS + LOGO_LOTTIE_MS + LOGO_LOTTIE_HOLD_MS');
  });

  it('shows the final frame under reduced motion and no longer claims "no lottie"', () => {
    expect(src).toContain('reduceMotion={reducedMotion === true}');
    expect(src).not.toMatch(/no\s+reanimated\/lottie/i);
  });

  it('plays the logo scene before every exit', () => {
    const start = src.indexOf('const runTimeline = async () => {');
    expect(start).toBeGreaterThan(-1);
    const runTimeline = src.slice(start, src.indexOf('\n  };', start));
    const logoIdx = runTimeline.indexOf('await scene4()');
    expect(logoIdx).toBeGreaterThan(-1);
    // Every fadeOutAndFinish() call must come after an await scene4().
    const fills = runTimeline.match(/fadeOutAndFinish\(\)/g) ?? [];
    expect(fills.length).toBeGreaterThan(0);
    for (const m of runTimeline.matchAll(/fadeOutAndFinish\(\)/g)) {
      expect(m.index as number).toBeGreaterThan(logoIdx);
    }
  });
});
