/**
 * Lottie support — optional module loading and bundled scene assets.
 * Run: npx jest __tests__/lottie-support.test.ts
 */

import { describe, it, expect, jest } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

jest.mock('react-native', () => ({
  UIManager: { hasViewManagerConfig: () => false },
}));

import {
  getLottie,
  getSharedListSource,
  getStopsPlannerSource,
  getEndCardSource,
  getLogoSource,
  withoutBackground,
  type LottieJson,
} from '../src/components/lottieSupport';

const APP_ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
const readJson = (rel: string) => JSON.parse(read(rel)) as LottieJson;

const SCENES: Array<[string, number]> = [
  ['shared-list', 420],
  ['stops-planner', 420],
  ['end-card', 420],
  ['logo', 180],
];

describe('withoutBackground', () => {
  const logo = readJson('assets/lottie/logo.json');

  it('drops only the Background layer', () => {
    const result = withoutBackground(logo);
    const before = logo.layers ?? [];
    const after = result.layers ?? [];
    expect(before.some((layer) => layer.nm === 'Background')).toBe(true);
    expect(after.some((layer) => layer.nm === 'Background')).toBe(false);
    expect(after).toHaveLength(before.length - 1);
  });

  it('leaves the input untouched', () => {
    const snapshot = JSON.stringify(logo);
    withoutBackground(logo);
    expect(JSON.stringify(logo)).toBe(snapshot);
  });
});

describe('bundled scenes', () => {
  it.each(SCENES)('%s is 1080x1920 at 60 fps', (name, op) => {
    const json = readJson(`assets/lottie/${name}.json`);
    expect(json.w).toBe(1080);
    expect(json.h).toBe(1920);
    expect(json.fr).toBe(60);
    expect(json.op).toBe(op);
  });
});

describe('getLottie', () => {
  it('returns null when the native view is absent', () => {
    expect(getLottie()).toBeNull();
  });
});

describe('optional requires', () => {
  it('has no module-scope require of a .json', () => {
    const src = read('src/components/lottieSupport.ts');
    const moduleScope = src
      .split('\n')
      .filter((line) => /^(?:const|let|var)\s+\w+\s*=\s*require\(|^require\(/.test(line));
    expect(moduleScope).toEqual([]);
    expect(src).toMatch(/require\(['"][^'"]+\.json['"]\)/);
  });

  it('exposes one getter per scene', () => {
    expect(getSharedListSource()).not.toBeNull();
    expect(getStopsPlannerSource()).not.toBeNull();
    expect(getEndCardSource()).not.toBeNull();
    expect(getLogoSource()).not.toBeNull();
    expect((getLogoSource()?.layers ?? []).some((l) => l.nm === 'Background')).toBe(false);
  });
});
