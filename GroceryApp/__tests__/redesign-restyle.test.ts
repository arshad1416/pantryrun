/**
 * App-wide restyle to the redesign mockups: Nunito everywhere, shared
 * light/warm-dark tokens, and the shared ScreenHeader on the main screens.
 *
 * Run: npx jest __tests__/redesign-restyle.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { fontFor, fonts } from '../src/components/typography';
import { themeColors } from '../src/components/groceryTheme';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

function tsxFiles(dir: string): string[] {
  return fs.readdirSync(path.join(APP_ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(rel);
    return rel.endsWith('.tsx') ? [rel] : [];
  });
}

describe('typography', () => {
  it('maps weights to the loaded Nunito families', () => {
    expect(fontFor()).toBe(fonts.regular);
    expect(fontFor('400')).toBe(fonts.regular);
    expect(fontFor('600')).toBe(fonts.semibold);
    expect(fontFor('bold')).toBe(fonts.bold);
    expect(fontFor('900')).toBe(fonts.extrabold);
  });

  it('every family it names is loaded in App.tsx', () => {
    const app = read('App.tsx');
    for (const family of Object.values(fonts)) expect(app).toContain(`${family}:`);
  });

  it('screens set a Nunito family instead of fontWeight', () => {
    // Splash and the error boundary can render before fonts load; monospace
    // and serif styles keep their own family.
    const allowed = new Set(['src/screens/SplashScreen.tsx', 'src/components/ErrorBoundary.tsx']);
    const offenders = tsxFiles('src').filter((f) => {
      if (allowed.has(f)) return false;
      const blocks = read(f).match(/\{[^{}]*fontWeight[^{}]*\}/g) ?? [];
      return blocks.some((b) => !b.includes('fontFamily'));
    });
    expect(offenders).toEqual([]);
  });
});

describe('theme tokens', () => {
  it('light and dark define the same keys', () => {
    expect(Object.keys(themeColors.dark).sort()).toEqual(Object.keys(themeColors.light).sort());
  });

  it('light follows the mockup palette', () => {
    expect(themeColors.light.bg).toBe('#FAF7F2');
    expect(themeColors.light.primary).toBe('#15803D');
    expect(themeColors.light.title).toBe('#14532D');
    expect(themeColors.light.coral).toBe('#F97362');
  });
});

describe('ScreenHeader', () => {
  it.each([
    'src/screens/HomeScreen.tsx',
    'src/screens/GroceryListScreen.tsx',
    'src/screens/FamilyScreen.tsx',
    'src/screens/SettingsScreen.tsx',
  ])('%s uses the shared header', (file) => {
    expect(read(file)).toContain('<ScreenHeader');
  });

  it('Home opens the list in use once per launch', () => {
    const src = read('src/screens/HomeScreen.tsx');
    expect(src).toContain('launchListOpened = true');
    expect(src).toContain('pickShopList(lists)');
  });
});
