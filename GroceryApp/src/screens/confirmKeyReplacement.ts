/**
 * The one confirmation shown before a recovery replaces this device's key
 * (RecoveryOverwriteError). Shared by RecoveryScreen and Welcome.
 */

import { Alert } from '../components/dialog/dialogStore';

/** Resolves true only when the user explicitly taps Replace. */
export function confirmKeyReplacement(message: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      'Replace this device’s key?',
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Replace', style: 'destructive', onPress: () => resolve(true) },
      ],
      // Without onDismiss, an Android dialog that is dismissed without
      // a button press — which happens when the fragment was queued
      // while the app was backgrounded and is later shown with the
      // default cancelable=true — resolves nothing. The promise never
      // settles, `finally` never runs, and the screen spins forever
      // with no way out but restarting the app.
      { cancelable: false, onDismiss: () => resolve(false) },
    );
  });
}
