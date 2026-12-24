/**
 * Redesign step 3 — Family tab screen + restructured Settings.
 *
 * Static source checks (same approach as redesign-tabs.test.ts).
 *
 * Run: npx jest __tests__/redesign-family.test.ts
 */

import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

describe('Family screen registration', () => {
  it('App.tsx registers the Family screen', () => {
    const src = read('App.tsx');
    expect(src).toContain('<Stack.Screen name="Family"');
    expect(src).toContain("import FamilyScreen from './src/screens/FamilyScreen'");
  });

  it('has a route type and a deep link', () => {
    const src = read('src/navigation/deepLinks.ts');
    expect(src).toMatch(/Family: undefined;/);
    expect(src).toContain("Family: 'family'");
  });

  it('Home and GroceryList Family tabs open the Family screen', () => {
    for (const f of ['src/screens/HomeScreen.tsx', 'src/screens/GroceryListScreen.tsx']) {
      const src = read(f);
      expect(src).toContain("navigation.navigate('Family')");
      expect(src).not.toContain("section: 'family'");
    }
  });
});

describe('FamilyScreen', () => {
  const src = read('src/screens/FamilyScreen.tsx');

  it('renders the tab bar with Family active', () => {
    expect(src).toMatch(/<BottomTabBar activeTab="family"/);
  });

  it('shows the four cards and the Shop tab fallback', () => {
    for (const t of ["Who's in", 'Add someone', 'Link Alexa', 'Keep your lists safe']) {
      expect(src).toContain(t);
    }
    expect(src).toContain('pickShopList');
    expect(src).toContain('Make a list first');
    expect(src).toContain("initialTab: 'shop'");
  });

  it('links to recovery words and the Settings gear', () => {
    expect(src).toContain("navigate('Recovery', { mode: 'show' })");
    expect(src).toContain("navigate('Settings')");
  });

  it('uses the extracted hooks, not inline invite generation', () => {
    expect(src).toContain('useFamilyInvite');
    expect(src).toContain('useVoiceAssistantLink');
    expect(src).not.toContain('createFamilyInviteLink');
  });
});

describe('invite security behaviour lives in useFamilyInvite', () => {
  const src = read('src/hooks/useFamilyInvite.ts');

  it('generates the invite and attaches the master key to the in-person QR only', () => {
    expect(src).toContain('createFamilyInviteLink');
    expect(src).toContain('attachInPersonFamilyKey');
    expect(src).toContain('inPersonQrToken');
  });

  it('keeps the trust warning before the QR is shown', () => {
    expect(src).toContain('Only show this in person');
    expect(src).toContain('Only show it to people you trust, in person.');
    expect(src).toMatch(/Alert\.alert\(FAMILY_QR_WARNING_TITLE, FAMILY_QR_WARNING_BODY/);
  });

  it('auto-hides after 2 minutes and cleans up on unmount', () => {
    expect(src).toContain('FAMILY_QR_AUTO_HIDE_MS = 2 * 60 * 1000');
    expect(src).toMatch(/setTimeout\(hideFamilyQr, FAMILY_QR_AUTO_HIDE_MS\)/);
    expect(src).toMatch(/\(\) => \(\) => \{\s*if \(familyQrTimerRef\.current\) clearTimeout/);
  });

  it('shares the keyless link, not the in-person token', () => {
    expect(src).toMatch(/const token = await createInvite\(\);\s*if \(token\) await shareInvite\(inviteUrl\(token\)\)/);
  });

  it('makes a new invite each time: they work once, for one family', () => {
    expect(src).not.toContain('updateSettings');
    expect(src).not.toContain('getSettings');
  });
});

describe('Voice assistant privacy notice lives in useVoiceAssistantLink', () => {
  const src = read('src/hooks/useVoiceAssistantLink.ts');
  it('keeps the privacy alert', () => {
    expect(src).toMatch(/gets a copy of your family\\?'s key/);
    expect(src).toContain("text: 'Link'");
  });
});

describe('SettingsScreen restructure', () => {
  const src = read('src/screens/SettingsScreen.tsx');

  it('has a collapsed-by-default Advanced card', () => {
    expect(src).toContain('Advanced');
    expect(src).toContain('useState(false)');
    expect(src).toMatch(/\{advancedOpen && \(/);
  });

  it('no longer generates invites or links voice assistants directly', () => {
    expect(src).not.toContain('createFamilyInviteLink');
    expect(src).not.toContain('Family Sharing & Invite');
    expect(src).not.toContain('Google Home & Voice Assistant');
    expect(src).not.toContain('linkVoiceAssistantWithCode');
  });

  it('points to the Family tab and uses plain headings', () => {
    expect(src).toContain("navigation.navigate('Family')");
    expect(src).toContain('title="Server"');
    expect(src).toContain('>PantryRun server<');
    expect(src).toContain('>App fixes and updates<');
  });

  it('keeps deleting data after the Advanced block', () => {
    expect(src.indexOf('{advancedOpen && (')).toBeLessThan(src.indexOf('Delete your data</Text>'));
  });

  it('puts Help & Contact before the everyday options', () => {
    expect(src.indexOf('Help & Contact')).toBeLessThan(src.indexOf('accessibilityLabel="Everyday"'));
    expect(src.indexOf('accessibilityLabel="Everyday"')).toBeGreaterThan(-1);
  });
});
