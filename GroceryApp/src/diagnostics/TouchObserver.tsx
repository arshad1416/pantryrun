/**
 * Root touch observer for rage taps. It sits in the capture phase but always
 * returns false, so every touch still reaches the real control underneath.
 */

import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { addBreadcrumb, getScreen, track } from './index';
import { createRageTapDetector, shouldCaptureTap } from './rageTaps';

interface Props {
  children: React.ReactNode;
}

export default function TouchObserver({ children }: Props) {
  const detector = useMemo(
    () =>
      createRageTapDetector({
        onRageTap: (screen, x, y) => {
          addBreadcrumb('rage-tap', screen);
          void track({ type: 'interaction', kind: 'rage-tap', screen, x, y });
        },
      }),
    [],
  );

  return (
    <View
      style={styles.root}
      onStartShouldSetResponderCapture={(event) => {
        const { pageX, pageY } = event.nativeEvent;
        detector.tap(getScreen(), pageX, pageY);
        return shouldCaptureTap();
      }}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
