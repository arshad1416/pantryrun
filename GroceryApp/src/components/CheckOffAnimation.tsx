/**
 * CheckOffAnimation — the 32px check circle in an item row.
 *
 * Plays the Rive "Check Off" artboard (assets/rive/check-off.riv), driving
 * its boolean `checked` from the item's state. When Rive cannot be used —
 * Jest, an old native build loaded over the air, the .riv not shipped yet,
 * or the OS reduce-motion setting — it draws the plain static checkbox.
 *
 * The press target and accessibility role/state belong to the parent; this
 * is only the picture.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import RiveStateView from './RiveStateView';
import {
  CHECK_OFF_RIVE,
  getCheckOffSource,
  getRive,
  useReduceMotion,
} from './riveSupport';

export const CHECK_ANIMATION_SIZE = 32;

interface CheckOffAnimationProps {
  checked: boolean;
  /** Fill and border colour of the checked circle. */
  color: string;
  /** Border colour of the empty circle. */
  borderColor: string;
  /** Colour of the tick. */
  tickColor: string;
}

export default function CheckOffAnimation({
  checked,
  color,
  borderColor,
  tickColor,
}: CheckOffAnimationProps) {
  const reduceMotion = useReduceMotion();

  const staticBox = (
    <View
      style={[
        styles.box,
        {
          borderColor: checked ? color : borderColor,
          backgroundColor: checked ? color : 'transparent',
        },
      ]}
    >
      {checked ? <Ionicons name="checkmark" size={18} color={tickColor} /> : null}
    </View>
  );

  const rive = reduceMotion ? null : getRive();
  const source = rive ? getCheckOffSource() : null;
  if (!rive || source === null) return staticBox;

  return (
    <RiveStateView
      rive={rive}
      source={source}
      artboardName={CHECK_OFF_RIVE.artboardName}
      stateMachineName={CHECK_OFF_RIVE.stateMachineName}
      boolean={{ name: CHECK_OFF_RIVE.property, value: checked }}
      size={CHECK_ANIMATION_SIZE}
      fallback={staticBox}
    />
  );
}

const styles = StyleSheet.create({
  box: {
    width: CHECK_ANIMATION_SIZE,
    height: CHECK_ANIMATION_SIZE,
    borderRadius: CHECK_ANIMATION_SIZE / 2,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
