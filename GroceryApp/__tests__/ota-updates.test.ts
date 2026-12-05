import {
  checkAndPromptForUpdate,
  getUpdateChannelInfo,
  _resetUpdateCheckStateForTests,
  type ExpoUpdatesLike,
} from '../src/updates/otaUpdates';

describe('otaUpdates', () => {
  beforeEach(() => {
    _resetUpdateCheckStateForTests();
  });

  it('returns disabled silently when expo-updates is not enabled', async () => {
    const alertFn = jest.fn();
    const res = await checkAndPromptForUpdate({
      silent: true,
      updatesModule: { isEnabled: false } as ExpoUpdatesLike,
      alertFn,
    });
    expect(res).toBe('disabled');
    expect(alertFn).not.toHaveBeenCalled();
  });

  it('alerts user when manually checking and updates are disabled', async () => {
    const alertFn = jest.fn();
    const res = await checkAndPromptForUpdate({
      silent: false,
      updatesModule: { isEnabled: false } as ExpoUpdatesLike,
      alertFn,
    });
    expect(res).toBe('disabled');
    expect(alertFn).toHaveBeenCalledWith(
      'Updates Unavailable',
      expect.stringContaining('disabled'),
    );
  });

  it('downloads update and prompts user to restart when an update is available', async () => {
    const reloadAsync = jest.fn().mockResolvedValue(undefined);
    const fetchUpdateAsync = jest.fn().mockResolvedValue({ isNew: true });
    const checkForUpdateAsync = jest.fn().mockResolvedValue({ isAvailable: true });
    const alertFn = jest.fn();

    const mod: ExpoUpdatesLike = {
      isEnabled: true,
      channel: 'preview',
      runtimeVersion: '1.31.0',
      checkForUpdateAsync,
      fetchUpdateAsync,
      reloadAsync,
    };

    const res = await checkAndPromptForUpdate({
      silent: true,
      updatesModule: mod,
      alertFn,
      now: () => 1_000_000,
    });

    expect(res).toBe('prompted');
    expect(checkForUpdateAsync).toHaveBeenCalledTimes(1);
    expect(fetchUpdateAsync).toHaveBeenCalledTimes(1);
    expect(alertFn).toHaveBeenCalledTimes(1);
    expect(alertFn.mock.calls[0][0]).toBe('Update Ready');

    // Simulate tapping "Restart Now"
    const buttons = alertFn.mock.calls[0][2];
    const restartBtn = buttons.find((b: any) => b.text === 'Restart Now');
    expect(restartBtn).toBeDefined();
    restartBtn.onPress();
    expect(reloadAsync).toHaveBeenCalledTimes(1);
  });

  it('throttles repeated silent checks within 5 minutes, but allows manual check', async () => {
    const checkForUpdateAsync = jest.fn().mockResolvedValue({ isAvailable: false });
    const alertFn = jest.fn();
    const mod: ExpoUpdatesLike = {
      isEnabled: true,
      checkForUpdateAsync,
      fetchUpdateAsync: jest.fn(),
      reloadAsync: jest.fn(),
    };

    const first = await checkAndPromptForUpdate({
      silent: true,
      updatesModule: mod,
      alertFn,
      now: () => 1_000_000,
    });
    expect(first).toBe('up_to_date');

    const second = await checkAndPromptForUpdate({
      silent: true,
      updatesModule: mod,
      alertFn,
      now: () => 1_060_000, // 1 minute later
    });
    expect(second).toBe('throttled');
    expect(checkForUpdateAsync).toHaveBeenCalledTimes(1);

    // Manual check bypasses throttle and alerts "Up to Date"
    const manual = await checkAndPromptForUpdate({
      silent: false,
      updatesModule: mod,
      alertFn,
      now: () => 1_060_000,
    });
    expect(manual).toBe('up_to_date');
    expect(alertFn).toHaveBeenCalledWith('Up to Date', expect.any(String));
  });

  it('handles network errors gracefully without throwing', async () => {
    const alertFn = jest.fn();
    const mod: ExpoUpdatesLike = {
      isEnabled: true,
      checkForUpdateAsync: jest.fn().mockRejectedValue(new Error('offline')),
      fetchUpdateAsync: jest.fn(),
      reloadAsync: jest.fn(),
    };

    const res = await checkAndPromptForUpdate({
      silent: true,
      updatesModule: mod,
      alertFn,
      now: () => 1_000_000,
    });
    expect(res).toBe('error');
    expect(alertFn).not.toHaveBeenCalled();
  });

  it('reports update channel info cleanly', () => {
    expect(
      getUpdateChannelInfo({
        isEnabled: true,
        channel: 'preview',
        runtimeVersion: '1.31.0',
        checkForUpdateAsync: jest.fn(),
        fetchUpdateAsync: jest.fn(),
        reloadAsync: jest.fn(),
      }),
    ).toEqual({ enabled: true, channel: 'preview', runtimeVersion: '1.31.0' });
  });
});
