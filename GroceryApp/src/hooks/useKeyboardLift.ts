/**
 * How far to lift a sheet so the Android keyboard doesn't cover it.
 * Edge-to-edge means adjustResize no longer shrinks the window. Always 0 on
 * iOS, where KeyboardAvoidingView does the work.
 */

import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function useKeyboardLift(): number {
  const insets = useSafeAreaInsets();
  const [lift, setLift] = useState(0);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      const computed = Dimensions.get('screen').height - e.endCoordinates.screenY;
      setLift(
        Number.isFinite(computed) && computed > 0
          ? computed
          : e.endCoordinates.height + insets.bottom,
      );
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setLift(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [insets.bottom]);

  return lift;
}
