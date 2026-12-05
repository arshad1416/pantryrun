import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import {
  BETA_APPLICATION_ID,
  DEFAULT_BETA_ERROR_URL,
  isBetaLoggingBuild,
  sanitizeBetaText,
  resolveBetaErrorUrl,
  reportBetaError,
  _resetBetaErrorLoggerForTests,
} from '../src/services/betaErrorLogger';

describe('betaErrorLogger', () => {
  beforeEach(() => {
    _resetBetaErrorLoggerForTests();
  });

  it('never calls fetch on production Play Store or unknown builds', async () => {
    const fetchMock = jest.fn<typeof fetch>();

    expect(isBetaLoggingBuild('com.shiftlogichq.pantryrun')).toBe(false);
    expect(isBetaLoggingBuild(null)).toBe(false);
    expect(isBetaLoggingBuild(BETA_APPLICATION_ID)).toBe(true);

    const prodSent = await reportBetaError('pairing', new Error('boom'), false, {
      applicationId: 'com.shiftlogichq.pantryrun',
      fetchFn: fetchMock,
    });
    const nullSent = await reportBetaError('init', new Error('boom'), true, {
      applicationId: null,
      fetchFn: fetchMock,
    });

    expect(prodSent).toBe(false);
    expect(nullSent).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('redacts tokens, keys, Bearer headers, PEM blocks, and long opaque blobs', () => {
    const fakeSecret = 'sec_' + '9'.repeat(20);
    const fakeBlob = 'A'.repeat(48);
    const pem = '-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG\n-----END PUBLIC KEY-----';
    const raw = `Error Bearer ${fakeBlob} token=${fakeSecret} familyKey=${fakeBlob} ${pem}`;
    const cleaned = sanitizeBetaText(raw, 500, false);

    expect(cleaned).not.toContain(fakeSecret);
    expect(cleaned).not.toContain(fakeBlob);
    expect(cleaned).not.toContain('MIIBIjANBgkqhkiG');
    expect(cleaned).toContain('Bearer [REDACTED]');
    expect(cleaned).toContain('token=[REDACTED]');
    expect(cleaned).toContain('[REDACTED_KEY]');
  });

  it('sends sanitized payload from .qa Beta builds to /api/beta/error', async () => {
    const fetchMock = jest.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      status: 202,
    } as Response);

    const fakeToken = 'tk-' + 'x'.repeat(24);
    const err = new Error(`Failed with relayToken=${fakeToken}`);
    const sent = await reportBetaError('pairing', err, false, {
      applicationId: BETA_APPLICATION_ID,
      fetchFn: fetchMock,
      endpointUrl: DEFAULT_BETA_ERROR_URL,
      platform: 'android',
      appVersion: '1.31.0',
      runtimeVersion: '1.31.0',
      updateId: 'upd-1',
      now: () => 1_000_000,
    });

    expect(sent).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(DEFAULT_BETA_ERROR_URL);
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      appId: BETA_APPLICATION_ID,
      appVersion: '1.31.0',
      runtimeVersion: '1.31.0',
      updateId: 'upd-1',
      platform: 'android',
      source: 'pairing',
      fatal: false,
      message: 'Failed with relayToken=[REDACTED]',
    });
    expect(body.message).not.toContain(fakeToken);
  });

  it('deduplicates identical errors within 60s and caps burst at 10 per minute', async () => {
    const fetchMock = jest.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      status: 202,
    } as Response);
    let clock = 1_000_000;

    // Duplicate message within 60s
    await reportBetaError('ota', new Error('same err'), false, {
      applicationId: BETA_APPLICATION_ID,
      fetchFn: fetchMock,
      now: () => clock,
    });
    const dup = await reportBetaError('ota', new Error('same err'), false, {
      applicationId: BETA_APPLICATION_ID,
      fetchFn: fetchMock,
      now: () => clock + 10_000,
    });
    expect(dup).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Next 9 distinct messages succeed, 11th in window is capped
    for (let i = 0; i < 11; i++) {
      clock += 100;
      await reportBetaError('ota', new Error(`err-${i}`), false, {
        applicationId: BETA_APPLICATION_ID,
        fetchFn: fetchMock,
        now: () => clock,
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it('swallows network failures cleanly and resolves beta endpoint URL properly', async () => {
    const fetchMock = jest.fn<typeof fetch>().mockRejectedValue(new Error('network down'));
    const ok = await reportBetaError('voice_link', new Error('timeout'), false, {
      applicationId: BETA_APPLICATION_ID,
      fetchFn: fetchMock,
      now: () => 5_000_000,
    });
    expect(ok).toBe(false);

    expect(resolveBetaErrorUrl('wss://relay.pantryrun.app:443', 443)).toBe(
      'https://relay.pantryrun.app/api/beta/error',
    );
    expect(resolveBetaErrorUrl('ws://192.168.1.50', 8080)).toBe(
      'http://192.168.1.50:8080/api/beta/error',
    );
  });
});
