/**
 * CheckOffAnimation — the 32px check circle in an item row: the fill grows
 * from the middle and the tick lands with a small bounce. With the phone's
 * "remove animations" setting on, it changes at once.
 *
 * The press target and accessibility role/state belong to the parent; this
 * is only the picture.
 */

import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useReduceMotion } from '../hooks/useReduceMotion';

const SIZE = 32;

interface CheckOffAnimationProps {
  checked: boolean;
  /** Fill of the checked circle. */
  color: string;
  /** Border colour of the empty circle. */
  borderColor: string;
  /** Colour of the tick. */
  tickColor: string;
}

export default function CheckOffAnimation({ checked, color, borderColor, tickColor }: CheckOffAnimationProps) {
  const reduceMotion = useReduceMotion();
  const fill = useRef(new Animated.Value(checked ? 1 : 0)).current;
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reduceMotion) {
      fill.setValue(checked ? 1 : 0);
      return;
    }
    const animation = checked
      ? Animated.spring(fill, { toValue: 1, speed: 28, bounciness: 12, useNativeDriver: true })
      : Animated.timing(fill, { toValue: 0, duration: 120, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [checked, fill, reduceMotion]);

  return (
    <View style={[styles.circle, styles.empty, { borderColor }]}>
      <Animated.View
        style={[
          styles.circle,
          styles.filled,
          {
            backgroundColor: color,
            opacity: fill.interpolate({ inputRange: [0, 0.3], outputRange: [0, 1], extrapolate: 'clamp' }),
            transform: [{ scale: fill }],
          },
        ]}
      >
        <Ionicons name="checkmark" size={20} color={tickColor} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, alignItems: 'center', justifyContent: 'center' },
  empty: { borderWidth: 2 },
  filled: { position: 'absolute', top: -2, left: -2 },
});
