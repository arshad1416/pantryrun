import * as fs from 'fs';
import * as path from 'path';
import { transformSync } from '@babel/core';
import { isPlusTestUnlockBuild } from '../src/config/entitlements';

const appDir = path.join(__dirname, '..');
const eas = JSON.parse(fs.readFileSync(path.join(appDir, 'eas.json'), 'utf8'));
const workflow = fs.readFileSync(
  path.join(appDir, '..', '.github', 'workflows', 'ota-preview.yml'),
  'utf8',
);

describe('Plus test unlock', () => {
  it('is on only when EXPO_PUBLIC_PLUS_TEST_UNLOCK is exactly "1"', () => {
    expect(isPlusTestUnlockBuild('1')).toBe(true);
    expect(isPlusTestUnlockBuild('true')).toBe(false);
    expect(isPlusTestUnlockBuild(undefined)).toBe(false);
  });

  it('is set by the preview profile only, never production', () => {
    expect(eas.build.preview.env?.EXPO_PUBLIC_PLUS_TEST_UNLOCK).toBe('1');
    expect(eas.build.production.env?.EXPO_PUBLIC_PLUS_TEST_UNLOCK).toBeUndefined();
    expect(eas.build['ios-validation'].env?.EXPO_PUBLIC_PLUS_TEST_UNLOCK).toBeUndefined();
  });

  it('is kept by preview OTA updates, which never target production', () => {
    expect(workflow).toContain('EXPO_PUBLIC_PLUS_TEST_UNLOCK: "1"');
    const updates = workflow.match(/eas-cli\S* update[^\n]*/g) ?? [];
    expect(updates.length).toBeGreaterThan(0);
    for (const cmd of updates) {
      expect(cmd).toContain('--branch preview');
      expect(cmd).not.toContain('production');
    }
  });

  it('is inlined into release bundles by babel-preset-expo', () => {
    const file = path.join(appDir, 'src', 'config', 'entitlements.ts');
    const prev = process.env.EXPO_PUBLIC_PLUS_TEST_UNLOCK;
    process.env.EXPO_PUBLIC_PLUS_TEST_UNLOCK = '1';
    try {
      const out = transformSync(fs.readFileSync(file, 'utf8'), {
        filename: file,
        cwd: appDir,
        babelrc: false,
        configFile: false,
        presets: [['babel-preset-expo', { decorators: false }]],
        caller: { name: 'metro', bundler: 'metro', platform: 'android', isDev: false } as never,
      });
      expect(out?.code).toBeTruthy();
      expect(out!.code).not.toContain('EXPO_PUBLIC_PLUS_TEST_UNLOCK');
    } finally {
      if (prev === undefined) delete process.env.EXPO_PUBLIC_PLUS_TEST_UNLOCK;
      else process.env.EXPO_PUBLIC_PLUS_TEST_UNLOCK = prev;
    }
  });
});
