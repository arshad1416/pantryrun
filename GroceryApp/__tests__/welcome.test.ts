/**
 * Redesign step 4 — Welcome flow.
 * Run: npx jest __tests__/welcome.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import {
  shouldShowWelcome,
  isRecoveryPromptDeferred,
  RECOVERY_PROMPT_DEFER_MS,
} from '../src/navigation/shouldShowWelcome';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

describe('shouldShowWelcome', () => {
  it('shows for a new user', () => {
    expect(shouldShowWelcome({ hasCompletedWelcome: undefined, listCount: 0, familyMemberCount: 1 })).toBe(true);
    expect(shouldShowWelcome({ hasCompletedWelcome: false, listCount: 0, familyMemberCount: 0 })).toBe(true);
  });
  it('never shows once completed', () => {
    expect(shouldShowWelcome({ hasCompletedWelcome: true, listCount: 0, familyMemberCount: 1 })).toBe(false);
  });
  it('does not show to users who already have lists', () => {
    expect(shouldShowWelcome({ hasCompletedWelcome: undefined, listCount: 2, familyMemberCount: 1 })).toBe(false);
  });
  it('does not show to members of a multi-member family', () => {
    expect(shouldShowWelcome({ hasCompletedWelcome: undefined, listCount: 0, familyMemberCount: 2 })).toBe(false);
  });
});

describe('isRecoveryPromptDeferred', () => {
  const t0 = 1_700_000_000_000;
  it('defers right after Welcome with no items', () => {
    expect(isRecoveryPromptDeferred({ welcomeCompletedAt: t0, hasAnyItem: false, now: t0 + 1000 })).toBe(true);
  });
  it('stops deferring once an item exists', () => {
    expect(isRecoveryPromptDeferred({ welcomeCompletedAt: t0, hasAnyItem: true, now: t0 + 1000 })).toBe(false);
  });
  it('stops deferring after 24 hours', () => {
    expect(
      isRecoveryPromptDeferred({ welcomeCompletedAt: t0, hasAnyItem: false, now: t0 + RECOVERY_PROMPT_DEFER_MS }),
    ).toBe(false);
  });
  it('never defers users who did not go through Welcome', () => {
    expect(isRecoveryPromptDeferred({ welcomeCompletedAt: undefined, hasAnyItem: false, now: t0 })).toBe(false);
  });
});

describe('wiring', () => {
  it('registers the Welcome screen and chooses the initial route', () => {
    const app = read('App.tsx');
    expect(app).toMatch(/<Stack\.Screen name="Welcome"/);
    expect(app).toContain('initialRouteName={initialRoute}');
    expect(app).toContain('shouldShowWelcome');
  });
  it('declares Welcome in the root param list and the settings type', () => {
    expect(read('src/navigation/deepLinks.ts')).toMatch(/Welcome: undefined/);
    expect(read('src/types/index.ts')).toContain('hasCompletedWelcome?: boolean');
  });
  it('Welcome offers both choices and never mentions recovery words', () => {
    const src = read('src/screens/WelcomeScreen.tsx');
    expect(src).toContain('Start a family list');
    expect(src).toContain('Join a family');
    expect(src).not.toMatch(/recovery|relay|pairing code/i);
  });
  it('Welcome is illustration-led with the PantryRun logo and Nunito', () => {
    const src = read('src/screens/WelcomeScreen.tsx');
    expect(src).toContain('assets/welcome/family.jpg');
    expect(src).toContain('<PantryRunLogo');
    expect(src).toContain('Nunito_800ExtraBold');
    expect(src).toContain('I was invited');
    expect(src).not.toMatch(/Step \$\{|Skip/);
    expect(read('App.tsx')).toContain('Nunito_800ExtraBold');
  });
  it('keeps the photo pages as the fallback when Lottie is unavailable', () => {
    const src = read('src/screens/WelcomeScreen.tsx');
    expect(src).toContain('assets/welcome/family.jpg');
    expect(src).toContain('assets/welcome/add.jpg');
    expect(src).toContain('assets/welcome/shop.jpg');
    // Only 'one' and 'three' take a scene; 'two' stays a photo, and the
    // closing page exists only when the end card loaded.
    expect(src).toMatch(/if \(endCard\) \{\s*pages\.push\(\{\s*key: 'four'/);
    expect(src).toContain('Private by design');
    expect(src).toContain('scene: sharedList ?? undefined');
    expect(src).toContain('scene: stopsPlanner ?? undefined');
    expect(src).toMatch(/failedScenes\[page\.key\]\) return photo/);
  });
  it('derives the page count instead of hard-coding it', () => {
    const src = read('src/screens/WelcomeScreen.tsx');
    expect(src).not.toMatch(/STEP_COUNT|\bstepCount\s*=\s*\d/);
    expect(src).toContain('const stepCount = pages.length');
    expect(src).toContain('of ${stepCount}');
    expect(src).toContain('length: stepCount');
    expect(src).toContain('stepCount - 1');
  });
  it('uses Lottie only through lottieSupport and plays the current page only', () => {
    const src = read('src/screens/WelcomeScreen.tsx');
    expect(src).toContain("from '../components/lottieSupport'");
    expect(src).toContain("from '../components/LottieScene'");
    expect(src).not.toMatch(/from 'lottie-react-native'|require\(['"]lottie-react-native/);
    expect(src).not.toMatch(/assets\/lottie/);
    expect(src).toContain('renderPage(page, index === step)');
    expect(src).toContain('playing={active}');
    expect(src).toContain('reduceMotion={reduceMotion}');
  });
});
