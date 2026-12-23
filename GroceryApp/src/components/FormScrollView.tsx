/**
 * FormScrollView — a page that keeps the field being typed in, and the button
 * under it, above the keyboard. Edge-to-edge Android no longer shrinks the
 * window for the keyboard, so the page makes the room itself.
 */

import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Dimensions, ScrollView, StyleSheet, TextInput, type ScrollViewProps } from 'react-native';
import { useKeyboardLift } from '../hooks/useKeyboardLift';

/** Room kept below the field for the button that follows it. */
const ROOM_BELOW_FIELD = 88;

const FormScrollView = forwardRef<ScrollView, ScrollViewProps>(function FormScrollView(
  { contentContainerStyle, onScroll, ...rest },
  ref,
) {
  const page = useRef<ScrollView>(null);
  const offset = useRef(0);
  const lift = useKeyboardLift();
  useImperativeHandle(ref, () => page.current as ScrollView, []);

  useEffect(() => {
    if (lift === 0) return;
    // Next frame, once the extra space below has been laid out.
    const frame = requestAnimationFrame(() => {
      TextInput.State.currentlyFocusedInput()?.measureInWindow((_x, y, _width, height) => {
        const hidden = y + height + ROOM_BELOW_FIELD - (Dimensions.get('screen').height - lift);
        if (hidden > 0) page.current?.scrollTo({ y: offset.current + hidden, animated: true });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [lift]);

  const { paddingBottom } = StyleSheet.flatten(contentContainerStyle) ?? {};
  const space = typeof paddingBottom === 'number' ? paddingBottom : 0;

  return (
    <ScrollView
      ref={page}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      scrollEventThrottle={16}
      {...rest}
      contentContainerStyle={[contentContainerStyle, lift > 0 && { paddingBottom: space + lift }]}
      onScroll={(event) => {
        offset.current = event.nativeEvent.contentOffset.y;
        onScroll?.(event);
      }}
    />
  );
});

export default FormScrollView;
