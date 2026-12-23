/**
 * Floating tester-feedback button. Draggable, remembers where it was left, and
 * shown in tester builds or when diagnostics consent is on. Tapping hides the
 * button, captures the current screen with react-native-view-shot, then opens
 * the feedback sheet with the capture (or without one if capture fails).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  getDiagnosticsConsent,
  isTesterBuild,
  subscribe,
} from '../diagnostics/consent';
import { fonts } from '../components/typography';
import FeedbackSheet from './FeedbackSheet';

export const FEEDBACK_BUTTON_SIZE = 48;
export const FEEDBACK_BUTTON_MARGIN = 16;
/** Clear of the tab bar and the add button in the default bottom-left spot. */
export const FEEDBACK_BUTTON_DEFAULT_BOTTOM = 96;

const POSITION_KEY = 'pantryrun.feedback.buttonPosition';
const DRAG_THRESHOLD = 6;
const BUTTON_COLOR = '#15803D';

export interface ButtonPosition {
  left: number;
  bottom: number;
}

export interface ButtonBounds {
  width: number;
  height: number;
}

export const FEEDBACK_BUTTON_DEFAULT_POSITION: ButtonPosition = {
  left: FEEDBACK_BUTTON_MARGIN,
  bottom: FEEDBACK_BUTTON_DEFAULT_BOTTOM,
};

export function shouldShowFeedbackButton(testerBuild: boolean, consent: boolean): boolean {
  return testerBuild || consent;
}

export function clampButtonPosition(
  position: ButtonPosition,
  bounds: ButtonBounds,
  insets: { bottom: number } = { bottom: 0 },
): ButtonPosition {
  const maxLeft = Math.max(
    FEEDBACK_BUTTON_MARGIN,
    bounds.width - FEEDBACK_BUTTON_SIZE - FEEDBACK_BUTTON_MARGIN,
  );
  const maxBottom = Math.max(
    FEEDBACK_BUTTON_MARGIN,
    bounds.height - FEEDBACK_BUTTON_SIZE - FEEDBACK_BUTTON_MARGIN - insets.bottom,
  );
  return {
    left: Math.min(Math.max(position.left, FEEDBACK_BUTTON_MARGIN), maxLeft),
    bottom: Math.min(Math.max(position.bottom, FEEDBACK_BUTTON_MARGIN), maxBottom),
  };
}

interface CaptureDeps {
  hide: () => Promise<void>;
  capture: () => Promise<string>;
  show: () => void;
  open: (uri: string | null) => void;
}

/** Capture while the button is hidden, then always show it and open the sheet. */
export async function captureForFeedback(deps: CaptureDeps): Promise<void> {
  let uri: string | null = null;
  try {
    await deps.hide();
    uri = await deps.capture();
  } catch {
    uri = null;
  } finally {
    deps.show();
  }
  deps.open(uri);
}

function defaultCapture(): Promise<string> {
  // Loaded lazily: needs a native build, and tests inject their own capture.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const viewShot = require('react-native-view-shot') as {
    captureScreen: (options?: { format?: string; quality?: number }) => Promise<string>;
  };
  return viewShot.captureScreen({ format: 'jpg', quality: 0.7 });
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const raf = (
      globalThis as unknown as { requestAnimationFrame?: (cb: () => void) => void }
    ).requestAnimationFrame;
    if (typeof raf === 'function') raf(() => resolve());
    else setTimeout(resolve, 0);
  });
}

interface PositionStore {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
}

function getStore(): PositionStore | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-secure-store') as PositionStore;
  } catch {
    return null;
  }
}

async function readSavedPosition(): Promise<ButtonPosition | null> {
  try {
    const raw = await getStore()?.getItemAsync(POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ButtonPosition>;
    if (typeof parsed.left !== 'number' || typeof parsed.bottom !== 'number') return null;
    return { left: parsed.left, bottom: parsed.bottom };
  } catch {
    return null;
  }
}

async function savePosition(position: ButtonPosition): Promise<void> {
  try {
    await getStore()?.setItemAsync(POSITION_KEY, JSON.stringify(position));
  } catch {
    // Remembering the position is best effort.
  }
}

export default function FeedbackButton() {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();

  const [visible, setVisible] = useState(() =>
    shouldShowFeedbackButton(isTesterBuild(), getDiagnosticsConsent()),
  );
  const [capturing, setCapturing] = useState(false);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [screenshotUri, setScreenshotUri] = useState<string | null>(null);
  const [position, setPosition] = useState<ButtonPosition>(FEEDBACK_BUTTON_DEFAULT_POSITION);

  const positionRef = useRef(position);
  const dragStartRef = useRef(position);
  const boundsRef = useRef<ButtonBounds>({ width: window.width, height: window.height });
  boundsRef.current = { width: window.width, height: window.height };

  useEffect(() => {
    let active = true;
    void readSavedPosition().then((saved) => {
      if (!active || !saved) return;
      const next = clampButtonPosition(saved, boundsRef.current, insets);
      positionRef.current = next;
      setPosition(next);
    });
    return () => {
      active = false;
    };
    // Load once; the current window bounds are read through boundsRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () =>
      subscribe((enabled) => {
        setVisible(shouldShowFeedbackButton(isTesterBuild(), enabled));
      }),
    [],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        // Never claim a plain tap: it belongs to the button's onPress.
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dx) > DRAG_THRESHOLD || Math.abs(gesture.dy) > DRAG_THRESHOLD,
        onPanResponderGrant: () => {
          dragStartRef.current = positionRef.current;
        },
        onPanResponderMove: (_, gesture) => {
          const next = clampButtonPosition(
            {
              left: dragStartRef.current.left + gesture.dx,
              bottom: dragStartRef.current.bottom - gesture.dy,
            },
            boundsRef.current,
            { bottom: insets.bottom },
          );
          positionRef.current = next;
          setPosition(next);
        },
        onPanResponderRelease: () => {
          void savePosition(positionRef.current);
        },
        onPanResponderTerminate: () => {
          void savePosition(positionRef.current);
        },
      }),
    [insets.bottom],
  );

  const handlePress = useCallback(() => {
    void captureForFeedback({
      capture: defaultCapture,
      hide: async () => {
        setCapturing(true);
        await nextFrame();
      },
      show: () => setCapturing(false),
      open: (uri) => {
        setScreenshotUri(uri);
        setSheetVisible(true);
      },
    });
  }, []);

  if (!visible || capturing) return null;

  const safePosition = clampButtonPosition(
    position,
    { width: window.width, height: window.height },
    insets,
  );

  return (
    <>
      <View
        style={[
          styles.container,
          { left: safePosition.left, bottom: safePosition.bottom + insets.bottom },
        ]}
        {...panResponder.panHandlers}
      >
        <TouchableOpacity
          style={styles.button}
          onPress={handlePress}
          accessibilityRole="button"
          accessibilityLabel="Send feedback"
          accessibilityHint="Takes a screenshot and opens the feedback form"
        >
          <Text style={styles.icon}>✎</Text>
        </TouchableOpacity>
      </View>
      <FeedbackSheet
        visible={sheetVisible}
        screenshotUri={screenshotUri}
        onClose={() => {
          setSheetVisible(false);
          setScreenshotUri(null);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: { position: 'absolute', zIndex: 20 },
  button: {
    width: FEEDBACK_BUTTON_SIZE,
    height: FEEDBACK_BUTTON_SIZE,
    borderRadius: FEEDBACK_BUTTON_SIZE / 2,
    backgroundColor: BUTTON_COLOR,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 6,
  },
  icon: { color: '#fff', fontSize: 22, fontFamily: fonts.bold, lineHeight: 26 },
});
