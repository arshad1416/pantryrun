/**
 * Themed popups: Alert.alert goes through dialogStore, which queues requests
 * for <AppDialogHost /> and falls back to the system alert when no host is
 * mounted. Every file in src/ must import Alert from dialogStore.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const nativeAlert = jest.fn();
jest.mock('react-native', () => ({ Alert: { alert: (...a: unknown[]) => nativeAlert(...a) } }));

import {
  Alert,
  DialogRequest,
  __resetDialogsForTests,
  registerDialogHost,
  resolveDialog,
  subscribeDialogs,
} from '../src/components/dialog/dialogStore';
import { buttonVariant, orderButtons } from '../src/components/dialog/dialogStyles';

describe('dialogStore', () => {
  let shown: (DialogRequest | null)[];
  beforeEach(() => {
    jest.useFakeTimers();
    nativeAlert.mockReset();
    __resetDialogsForTests();
    shown = [];
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const mountHost = () => {
    registerDialogHost();
    subscribeDialogs((r) => shown.push(r));
  };

  it('falls back to the system alert when no host is mounted', () => {
    Alert.alert('Hi', 'there');
    expect(nativeAlert).toHaveBeenCalledWith('Hi', 'there', undefined, undefined);
  });

  it('shows one dialog at a time and defaults to an OK button', () => {
    mountHost();
    Alert.alert('First');
    Alert.alert('Second');
    const last = shown[shown.length - 1]!;
    expect(last.title).toBe('First');
    expect(last.buttons).toEqual([{ text: 'OK' }]);
    resolveDialog(last.id, last.buttons[0]);
    expect(shown[shown.length - 1]!.title).toBe('Second');
    expect(nativeAlert).not.toHaveBeenCalled();
  });

  it('runs the handler after the dialog closes, so it can open another', () => {
    mountHost();
    const onPress = jest.fn(() => Alert.alert('Follow-up'));
    Alert.alert('Delete?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress }]);
    const req = shown[shown.length - 1]!;
    resolveDialog(req.id, req.buttons[1]);
    expect(shown[shown.length - 1]).toBeNull();
    expect(onPress).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(shown[shown.length - 1]!.title).toBe('Follow-up');
  });

  it('calls onDismiss when dismissed without a button', () => {
    mountHost();
    const onDismiss = jest.fn();
    Alert.alert('Hi', undefined, undefined, { cancelable: true, onDismiss });
    resolveDialog(shown[shown.length - 1]!.id, null);
    jest.runAllTimers();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('ignores a stale resolve', () => {
    mountHost();
    Alert.alert('A');
    resolveDialog(999, null);
    expect(shown[shown.length - 1]!.title).toBe('A');
  });
});

describe('dialog button styling', () => {
  it('makes the last plain button primary, cancel quiet, destructive red', () => {
    const buttons = [{ text: 'Cancel', style: 'cancel' as const }, { text: 'Later' }, { text: 'Update' }];
    expect(buttons.map((b, i) => buttonVariant(b, i, buttons))).toEqual(['secondary', 'secondary', 'primary']);
    const del = [{ text: 'Cancel', style: 'cancel' as const }, { text: 'Delete', style: 'destructive' as const }];
    expect(del.map((b, i) => buttonVariant(b, i, del))).toEqual(['secondary', 'destructive']);
  });

  it('keeps a menu of four or more quiet, with delete as red text', () => {
    const menu = [{ text: 'Edit' }, { text: 'View prices' }, { text: 'Delete', style: 'destructive' as const }, { text: 'Cancel', style: 'cancel' as const }];
    expect(menu.map((b, i) => buttonVariant(b, i, menu))).toEqual(['secondary', 'secondary', 'quietDestructive', 'secondary']);
  });

  it('puts cancel left in a row of two and last in a stack of three', () => {
    const two = orderButtons([{ text: 'OK' }, { text: 'Cancel', style: 'cancel' }]);
    expect(two.layout).toBe('row');
    expect(two.ordered.map((b) => b.text)).toEqual(['Cancel', 'OK']);
    const three = orderButtons([{ text: 'Cancel', style: 'cancel' }, { text: 'A' }, { text: 'B' }]);
    expect(three.layout).toBe('stack');
    expect(three.ordered.map((b) => b.text)).toEqual(['A', 'B', 'Cancel']);
  });
});

describe('adoption', () => {
  it('no app file imports Alert from react-native directly', () => {
    const root = path.join(__dirname, '..');
    const files = [path.join(root, 'App.tsx')];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name)) files.push(p);
      }
    };
    walk(path.join(root, 'src'));
    const offenders = files.filter((f) => {
      if (f.endsWith(path.join('dialog', 'dialogStore.ts'))) return false;
      const src = fs.readFileSync(f, 'utf8');
      const m = src.match(/import\s*\{([^}]*)\}\s*from\s*'react-native'/g) ?? [];
      return m.some((imp) => /\bAlert\b/.test(imp));
    });
    expect(offenders).toEqual([]);
  });
});
