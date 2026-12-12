/**
 * Screen-view flow events from React Navigation.
 *
 * App.tsx passes every container state change here. The active route (walking
 * into nested navigators) becomes a `flow` event with the previous route, and
 * updates the breadcrumb buffer's current screen. Events carry route names
 * only — never item names, list contents or other user data.
 */

import { setScreen, track } from './index';

const MAX_ROUTE_CHARS = 64;

/** Walk a navigation state down to the innermost active route name. */
export function getActiveRouteName(state: unknown): string {
  if (!state || typeof state !== 'object') return '';
  const routes = (state as { routes?: unknown }).routes;
  if (!Array.isArray(routes) || routes.length === 0) return '';

  const rawIndex = (state as { index?: unknown }).index;
  const index =
    typeof rawIndex === 'number' &&
    Number.isInteger(rawIndex) &&
    rawIndex >= 0 &&
    rawIndex < routes.length
      ? rawIndex
      : routes.length - 1;

  const route = routes[index];
  if (!route || typeof route !== 'object') return '';

  const nested = getActiveRouteName((route as { state?: unknown }).state);
  if (nested) return nested;

  const name = (route as { name?: unknown }).name;
  return typeof name === 'string' ? name.slice(0, MAX_ROUTE_CHARS) : '';
}

let previousRoute = '';

/** Record one container state change. Never throws. */
export function handleNavigationStateChange(state: unknown): void {
  const route = getActiveRouteName(state);
  if (!route) return;

  const previous = previousRoute;
  previousRoute = route;
  setScreen(route);

  if (route === previous) return;
  void track({
    type: 'flow',
    kind: 'screen-view',
    route,
    ...(previous ? { previousRoute: previous } : {}),
  });
}

export function _resetNavigationForTests(): void {
  previousRoute = '';
}
