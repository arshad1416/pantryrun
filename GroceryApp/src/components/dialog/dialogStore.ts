/**
 * Themed replacement for React Native's Alert.alert.
 *
 * Call sites keep the familiar shape — `Alert.alert(title, message, buttons,
 * options)` — but import `Alert` from here. While an <AppDialogHost /> is
 * mounted the request is drawn as an in-app dialog in the PantryRun look;
 * before the UI mounts (or in tests) it falls back to the system alert.
 *
 * Only `Alert` may come from react-native in this file: unit tests mock
 * react-native as `{ Alert: { alert: jest.fn() } }`.
 */

import { Alert as NativeAlert } from 'react-native';

export type DialogButtonStyle = 'default' | 'cancel' | 'destructive';

export interface DialogButton {
  text?: string;
  onPress?: (value?: string) => void;
  style?: DialogButtonStyle;
}

export interface DialogOptions {
  cancelable?: boolean;
  onDismiss?: () => void;
}

export interface DialogRequest {
  id: number;
  title: string;
  message?: string;
  buttons: DialogButton[];
  options: DialogOptions;
}

type Listener = (head: DialogRequest | null) => void;

let nextId = 1;
let queue: DialogRequest[] = [];
const listeners = new Set<Listener>();
let hostCount = 0;

function head(): DialogRequest | null {
  return queue[0] ?? null;
}

function notify(): void {
  const current = head();
  listeners.forEach((l) => l(current));
}

export function showDialog(
  title: string,
  message?: string,
  buttons?: DialogButton[],
  options?: DialogOptions,
): void {
  if (hostCount === 0) {
    NativeAlert?.alert?.(title, message, buttons as any, options as any);
    return;
  }
  const request: DialogRequest = {
    id: nextId++,
    title,
    message,
    buttons: buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }],
    options: options ?? {},
  };
  queue.push(request);
  if (queue.length === 1) notify();
}

/**
 * Drop-in for `Alert` from react-native. `prompt` (iOS-only text entry)
 * still uses the system prompt.
 */
export const Alert = {
  alert: showDialog,
  prompt: (...args: Parameters<typeof NativeAlert.prompt>): void => {
    NativeAlert?.prompt?.(...args);
  },
};

export function subscribeDialogs(listener: Listener): () => void {
  listeners.add(listener);
  listener(head());
  return () => {
    listeners.delete(listener);
  };
}

export function registerDialogHost(): () => void {
  hostCount += 1;
  let registered = true;
  return () => {
    if (!registered) return;
    registered = false;
    hostCount -= 1;
  };
}

/**
 * Closes the dialog `id` (a button press, or null for a dismiss) and shows
 * the next one. The handler runs on the next tick, after the dialog has
 * gone, so a handler that opens another dialog works.
 */
export function resolveDialog(id: number, button: DialogButton | null): void {
  const current = head();
  if (!current || current.id !== id) return;
  queue = queue.slice(1);
  notify();
  setTimeout(() => {
    if (button) button.onPress?.();
    else current.options.onDismiss?.();
  }, 0);
}

export function __resetDialogsForTests(): void {
  queue = [];
  listeners.clear();
  hostCount = 0;
  nextId = 1;
}
