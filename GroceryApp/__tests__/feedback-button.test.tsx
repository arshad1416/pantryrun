/**
 * Floating feedback button: visibility rule, draggable-position clamping, and
 * the capture-then-open sequence (button hidden during capture, shown again,
 * and the sheet opened with — or without — a screenshot when capture fails).
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('react-native', () => ({
  PanResponder: {
    create: (config: unknown) => ({ panHandlers: {}, config }),
  },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  View: 'View',
  useWindowDimensions: () => ({ width: 400, height: 800, scale: 1, fontScale: 1 }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../src/feedback/FeedbackSheet', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../src/config/settings', () => ({
  getSettings: jest.fn(() => ({})),
  updateSettings: jest.fn(async (partial: Record<string, unknown>) => partial),
}));

import {
  captureForFeedback,
  clampButtonPosition,
  shouldShowFeedbackButton,
  FEEDBACK_BUTTON_DEFAULT_POSITION,
  FEEDBACK_BUTTON_MARGIN,
  FEEDBACK_BUTTON_SIZE,
} from '../src/feedback/FeedbackButton';

describe('visibility', () => {
  it('shows in tester builds even when consent is off', () => {
    expect(shouldShowFeedbackButton(true, false)).toBe(true);
  });

  it('shows in store builds once diagnostics consent is on', () => {
    expect(shouldShowFeedbackButton(false, true)).toBe(true);
  });

  it('is hidden in store builds without consent', () => {
    expect(shouldShowFeedbackButton(false, false)).toBe(false);
  });
});

describe('position', () => {
  it('defaults to the bottom-left, clear of the add button and tab bar', () => {
    expect(FEEDBACK_BUTTON_DEFAULT_POSITION.left).toBe(FEEDBACK_BUTTON_MARGIN);
    expect(FEEDBACK_BUTTON_DEFAULT_POSITION.bottom).toBeGreaterThanOrEqual(80);
  });

  it('clamps dragging back inside the screen', () => {
    const bounds = { width: 400, height: 800 };
    expect(clampButtonPosition({ left: -50, bottom: -50 }, bounds)).toEqual({
      left: FEEDBACK_BUTTON_MARGIN,
      bottom: FEEDBACK_BUTTON_MARGIN,
    });
    expect(clampButtonPosition({ left: 9999, bottom: 9999 }, bounds)).toEqual({
      left: bounds.width - FEEDBACK_BUTTON_SIZE - FEEDBACK_BUTTON_MARGIN,
      bottom: bounds.height - FEEDBACK_BUTTON_SIZE - FEEDBACK_BUTTON_MARGIN,
    });
  });
});

describe('captureForFeedback', () => {
  it('hides the button before capture and shows it before opening the sheet', async () => {
    const order: string[] = [];
    let uri: string | null = 'unset';

    await captureForFeedback({
      hide: async () => {
        order.push('hide');
      },
      capture: async () => {
        order.push('capture');
        return 'file://shot.jpg';
      },
      show: () => order.push('show'),
      open: (captured) => {
        order.push('open');
        uri = captured;
      },
    });

    expect(order).toEqual(['hide', 'capture', 'show', 'open']);
    expect(uri).toBe('file://shot.jpg');
  });

  it('opens the sheet without a screenshot when capture fails', async () => {
    const order: string[] = [];
    let uri: string | null = 'unset';

    await captureForFeedback({
      hide: async () => {
        order.push('hide');
      },
      capture: async () => {
        order.push('capture');
        throw new Error('no native module');
      },
      show: () => order.push('show'),
      open: (captured) => {
        order.push('open');
        uri = captured;
      },
    });

    expect(order).toEqual(['hide', 'capture', 'show', 'open']);
    expect(uri).toBeNull();
  });
});
