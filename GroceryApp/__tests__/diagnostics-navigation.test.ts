/**
 * Screen-view flow events from React Navigation state changes: active route
 * resolution (including nested navigators), route + previous route payload,
 * and the breadcrumb current screen update.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const mockTrack = jest.fn(async (_event: Record<string, unknown>) => {});
const mockSetScreen = jest.fn((_name: string) => {});

jest.mock('../src/diagnostics', () => ({
  track: (event: Record<string, unknown>) => mockTrack(event),
  setScreen: (name: string) => mockSetScreen(name),
}));

import {
  _resetNavigationForTests,
  getActiveRouteName,
  handleNavigationStateChange,
} from '../src/diagnostics/navigation';

function stackState(route: string, index = 0) {
  return {
    index,
    routes: [{ name: route }],
  };
}

function nestedState(innerRoute: string) {
  return {
    index: 0,
    routes: [{ name: 'Root', state: stackState(innerRoute) }],
  };
}

beforeEach(() => {
  _resetNavigationForTests();
  mockTrack.mockClear();
  mockSetScreen.mockClear();
});

describe('getActiveRouteName', () => {
  it('returns the active route name', () => {
    expect(getActiveRouteName(stackState('Home'))).toBe('Home');
  });

  it('walks into a nested navigator', () => {
    expect(getActiveRouteName(nestedState('GroceryList'))).toBe('GroceryList');
  });

  it('returns the last route when index is missing', () => {
    expect(getActiveRouteName({ routes: [{ name: 'A' }, { name: 'B' }] })).toBe('B');
  });

  it('returns an empty string for an empty or invalid state', () => {
    expect(getActiveRouteName(undefined)).toBe('');
    expect(getActiveRouteName(null)).toBe('');
    expect(getActiveRouteName({ routes: [] })).toBe('');
    expect(getActiveRouteName('not-a-state')).toBe('');
  });
});

describe('handleNavigationStateChange', () => {
  it('sends the first screen-view with no previous route', async () => {
    await handleNavigationStateChange(stackState('Home'));

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith({
      type: 'flow',
      kind: 'screen-view',
      route: 'Home',
    });
    expect(mockSetScreen).toHaveBeenCalledWith('Home');
  });

  it('sends the following screen-view with the previous route', async () => {
    await handleNavigationStateChange(stackState('Home'));
    await handleNavigationStateChange(stackState('GroceryList'));

    expect(mockTrack).toHaveBeenCalledTimes(2);
    expect(mockTrack).toHaveBeenLastCalledWith({
      type: 'flow',
      kind: 'screen-view',
      route: 'GroceryList',
      previousRoute: 'Home',
    });
    expect(mockSetScreen).toHaveBeenLastCalledWith('GroceryList');
  });

  it('does not re-send an unchanged route', async () => {
    await handleNavigationStateChange(stackState('Home'));
    await handleNavigationStateChange(stackState('Home', 0));

    expect(mockTrack).toHaveBeenCalledTimes(1);
  });
});
