/**
 * What a family notification does while the app is open. Call once at startup,
 * before any notification arrives.
 */

import * as Notifications from 'expo-notifications';
import { useGroceryStore } from '../state/useGroceryStore';

/**
 * A banner shows over other screens, but not for the list already being looked
 * at: the item appears there by itself, with a line saying who added it.
 */
export function configureForegroundNotificationBehavior(): void {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const listId = notification?.request?.content?.data?.listId;
      const onScreen = !!listId && useGroceryStore.getState().openListId === listId;
      return {
        shouldShowBanner: !onScreen,
        shouldShowList: !onScreen,
        shouldPlaySound: !onScreen,
        shouldSetBadge: !onScreen,
      };
    },
  });
}
