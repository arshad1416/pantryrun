/**
 * SplashScreen — carries the Android launch screen into the app: the same
 * basket on the same green, sparks pop, the name rises, then it fades away.
 *
 * It stays at least MIN_MS so the motion finishes, and as long as startup
 * needs; `canFinish` says the first screen is drawn beneath it. Reduce motion
 * shows the end state.
 */

import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { BasketMark, SPARKS, type Spark } from '../components/PantryRunLogo';
import { WORDMARK_HEIGHT, WORDMARK_PATH, WORDMARK_WIDTH } from '../components/wordmark';
import Svg, { Line, Path } from 'react-native-svg';

/** Same as splash_background and the 128 dp mark in drawable/splash_icon.xml. */
const GREEN = '#15803D';
const MARK = 128;
const CREAM = '#FFFBF4';
const SPARK = '#FFA091';
const MIN_MS = 900;

interface SplashScreenProps {
  canFinish: boolean;
  onFinish: () => void;
}

export default function SplashScreen({ canFinish, onFinish }: SplashScreenProps) {
  const sparks = useRef(SPARKS.map(() => new Animated.Value(0))).current;
  const name = useRef(new Animated.Value(0)).current;
  const page = useRef(new Animated.Value(1)).current;
  const [played, setPlayed] = useState(false);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => setPlayed(true), MIN_MS);
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((still) => {
        if (!alive) return;
        if (still) {
          [...sparks, name].forEach((v) => v.setValue(1));
          return;
        }
        Animated.parallel([
          Animated.stagger(
            60,
            sparks.map((v) => Animated.spring(v, { toValue: 1, friction: 5, tension: 160, useNativeDriver: true })),
          ),
          Animated.timing(name, {
            toValue: 1,
            duration: 320,
            delay: 160,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]).start();
      });
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [name, sparks]);

  useEffect(() => {
    if (!played || !canFinish) return;
    Animated.timing(page, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => onFinish());
  }, [played, canFinish, onFinish, page]);

  return (
    <Animated.View
      style={[styles.page, { opacity: page }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel="PantryRun is opening"
    >
      <StatusBar style="light" />
      <View style={styles.mark}>
        <BasketMark size={MARK} color={CREAM} slotColor={GREEN} sparks={false} />
        {SPARKS.map((spark, i) => (
          <PoppingSpark key={spark.x1} spark={spark} progress={sparks[i]} />
        ))}
      </View>
      <Animated.View
        style={[
          styles.name,
          { opacity: name, transform: [{ translateY: name.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] },
        ]}
      >
        <Svg width={WORDMARK_WIDTH} height={WORDMARK_HEIGHT} viewBox={`0 0 ${WORDMARK_WIDTH} ${WORDMARK_HEIGHT}`}>
          <Path d={WORDMARK_PATH} fill={CREAM} />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

/** A spark that grows upward out of the basket. */
function PoppingSpark({ spark, progress }: { spark: Spark; progress: Animated.Value }) {
  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        {
          opacity: progress.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }),
          transform: [
            { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [MARK * 0.2, 0] }) },
            { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
          ],
        },
      ]}
    >
      <Svg width={MARK} height={MARK} viewBox="0 0 40 40">
        <Line {...spark} stroke={SPARK} strokeWidth="3" strokeLinecap="round" />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' },
  mark: { width: MARK, height: MARK },
  // Out of the flow, so the basket stays exactly where Android drew it.
  name: {
    position: 'absolute',
    top: '50%',
    marginTop: MARK / 2 + 20,
  },
});
