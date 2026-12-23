/** The "Delete the server's copy" button in Settings: whether to show it, and the questions it asks. */

import { useCallback, useEffect, useState } from 'react';
import { Alert } from '../components/dialog/dialogStore';
import { SUPPORT_HINT } from '../content/supportHint';
import type { DeleteCopyOutcome } from '../identity/serverCopy';

const RESULT: Record<Exclude<DeleteCopyOutcome, 'shared'>, [title: string, message: string]> = {
  deleted: [
    "The server's copy is deleted",
    'Your lists are now only on this phone. To back them up or share them again, open the Family tab.',
  ],
  unsupported: [
    "Couldn't delete it from here",
    "This server doesn't have the button yet. Write to privacy@pantryrun.app and we'll delete the copy for you. If you run your own server, update it first.",
  ],
  offline: ["Couldn't reach the server", 'Nothing was deleted. Check your connection and try again.'],
  failed: ["Couldn't delete it", 'Nothing was deleted. Please try again.' + SUPPORT_HINT],
};

export function useDeleteServerCopy() {
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    import('../identity/serverCopy')
      .then(({ canDeleteServerCopy }) => canDeleteServerCopy())
      .then(setAvailable)
      .catch(() => {});
  }, []);

  const run = useCallback(async (evenIfShared: boolean) => {
    setBusy(true);
    try {
      const { deleteServerCopy } = await import('../identity/serverCopy');
      const outcome = await deleteServerCopy({ evenIfShared });
      if (outcome === 'shared') {
        Alert.alert(
          'Another phone shares these lists',
          'If you go on, this phone stops sharing. The other phones keep their lists, and will put a new copy on the server unless they delete it too.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete anyway', style: 'destructive', onPress: () => void run(true) },
          ],
        );
        return;
      }
      Alert.alert(...RESULT[outcome]);
    } finally {
      setBusy(false);
    }
  }, []);

  const ask = useCallback(() => {
    Alert.alert(
      "Delete the server's copy?",
      "Your lists stay on this phone, but backup and sharing stop. If you lose this phone, you can't get them back. Alexa is disconnected too, unless another phone still shares your lists.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete the copy', style: 'destructive', onPress: () => void run(false) },
      ],
    );
  }, [run]);

  return { available, busy, ask };
}
