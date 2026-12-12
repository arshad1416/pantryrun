/**
 * LottieScene — a decorative Lottie animation that shows `fallback` if
 * anything goes wrong (bad JSON, missing native view, runtime error).
 *
 * Parents decide whether to render it at all (getLottie(), a source, reduce
 * motion); this component owns the once-and-hold playback.
 */

import React, { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { LottieJson, LottieModule } from './lottieSupport';

interface LottieSceneProps {
  lottie: LottieModule;
  source: LottieJson;
  width: number;
  height: number;
  playing: boolean;
  reduceMotion: boolean;
  fallback: ReactNode;
  /** Called once if the animation fails (bad file, native error, render error). */
  onFailure?: () => void;
}

class FailSafe extends Component<
  { fallback: ReactNode; children: ReactNode; onFailure?: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    // Fall back silently: the static version is a complete UI.
    this.props.onFailure?.();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Inner({
  lottie,
  source,
  width,
  height,
  playing,
  reduceMotion,
  fallback,
  onFailure,
}: LottieSceneProps) {
  const { default: LottieView } = lottie;
  // The view instance type comes from the optional native module.
  const viewRef = useRef<any>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (reduceMotion) return;
    const view = viewRef.current;
    if (!view) return;
    if (playing) view.play(0);
    else view.reset();
  }, [playing, reduceMotion]);

  if (failed) return <>{fallback}</>;

  return (
    <View
      style={{ width, height }}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <LottieView
        ref={viewRef}
        source={source as any}
        style={{ width, height }}
        loop={false}
        autoPlay={false}
        resizeMode="contain"
        progress={reduceMotion ? 1 : undefined}
        onAnimationFailure={() => {
          setFailed(true);
          onFailure?.();
        }}
      />
    </View>
  );
}

export default function LottieScene(props: LottieSceneProps) {
  return (
    <FailSafe fallback={props.fallback} onFailure={props.onFailure}>
      <Inner {...props} />
    </FailSafe>
  );
}
