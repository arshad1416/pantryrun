/**
 * UndoToast — Slide-up toast with Undo button and auto-dismiss.
 *
 * Props:
 *  - message: display text (e.g. "Milk ✓ checked off")
 *  - onUndo: called when user taps Undo
 *  - duration: auto-dismiss timeout in ms (default 5000)
 *  - onDismiss: called when toast disappears (auto or manual)
 */

import React, { useEffect, useRef, useCallback } from 'react';
import {
  View,
  Animated,
  Text,
  TouchableOpacity,
  StyleSheet,
  PanResponder,
} from 'react-native';
import { shouldClaimToastVerticalSwipe } from './swipeGesture';
import { fonts } from './typography';

interface UndoToastProps {
  message: string;
  /** Omit for a plain confirmation toast with no Undo action. */
  onUndo?: () => void;
  duration?: number;
  onDismiss: () => void;
  /** Distance from the screen bottom; defaults to just above the + button. */
  bottomOffset?: number;
}

export default function UndoToast({
  message,
  onUndo,
  duration = 5000,
  onDismiss,
  bottomOffset,
}: UndoToastProps) {
  const slideAnim = useRef(new Animated.Value(100)).current; // off-screen bottom
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panY = useRef(new Animated.Value(0)).current;
  const settledRef = useRef(false);
  const mountedRef = useRef(true);

  // Refs for callbacks to avoid stale closures in PanResponder
  const onDismissRef = useRef(onDismiss);
  const onUndoRef = useRef(onUndo);

  useEffect(() => { onDismissRef.current = onDismiss; }, [onDismiss]);
  useEffect(() => { onUndoRef.current = onUndo; }, [onUndo]);

  const dismiss = useCallback(() => {
    if (settledRef.current) return;
    settledRef.current = true;
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: 100,
        duration: 250,
        useNativeDriver: true,
      }),
      Animated.timing(opacityAnim, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }),
    ]).start(() => {
      if (mountedRef.current) onDismissRef.current();
    });
  }, [slideAnim, opacityAnim]);

  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  const handleUndo = useCallback(() => {
    if (settledRef.current) return;
    settledRef.current = true;
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
    onUndoRef.current?.();
    // Animate out immediately
    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: 100,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.timing(opacityAnim, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }),
    ]).start(() => {
      if (mountedRef.current) onDismissRef.current();
    });
  }, [slideAnim, opacityAnim]);

  // Slide in on mount + auto-dismiss timer
  useEffect(() => {
    mountedRef.current = true;
    Animated.parallel([
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        damping: 15,
        stiffness: 200,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }),
    ]).start();

    // Auto-dismiss timer
    dismissTimer.current = setTimeout(() => {
      dismissRef.current();
    }, duration);

    return () => {
      mountedRef.current = false;
      if (dismissTimer.current) clearTimeout(dismissTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swipe vertically to dismiss — requires intentional vertical drag so taps
  // on the Undo button are never intercepted
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gesture) =>
        shouldClaimToastVerticalSwipe(gesture.dx, gesture.dy),
      onPanResponderMove: (_, gesture) => {
        panY.setValue(gesture.dy);
      },
      onPanResponderRelease: (_, gesture) => {
        if (Math.abs(gesture.dy) > 36) {
          dismissRef.current();
        } else {
          Animated.spring(panY, {
            toValue: 0,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(panY, {
          toValue: 0,
          useNativeDriver: true,
        }).start();
      },
    }),
  ).current;

  return (
    <Animated.View
      style={[
        styles.container,
        bottomOffset !== undefined ? { bottom: bottomOffset } : null,
        {
          transform: [
            { translateY: slideAnim },
            { translateY: panY },
          ],
          opacity: opacityAnim,
        },
      ]}
      {...panResponder.panHandlers}
    >
      <View style={styles.toastBar}>
        <TouchableOpacity
          style={styles.messageTouch}
          onPress={dismiss}
          activeOpacity={0.9}
        >
          <Text style={styles.message} numberOfLines={1}>
            {message}
          </Text>
        </TouchableOpacity>
        {onUndo ? (
          <TouchableOpacity
            style={styles.undoButton}
            onPress={handleUndo}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel="Undo"
          >
            <Text style={styles.undoText}>Undo</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 156, // sits cleanly above the + FAB (bottom: 90, height: 56)
    left: 16,
    right: 16,
    zIndex: 1100,
    elevation: 16,
  },
  toastBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#323232',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  messageTouch: {
    flex: 1,
    marginRight: 12,
    justifyContent: 'center',
  },
  message: {
    color: '#fff',
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
  undoButton: {
    backgroundColor: '#4CAF50',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 14,
  },
  undoText: {
    color: '#fff',
    fontSize: 13,
    fontFamily: fonts.bold,
  },
});
