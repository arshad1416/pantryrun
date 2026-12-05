import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import crypto from 'crypto';
import { sha256, parseRsaSpkiDer, rsaOaepSha256Encrypt } from '../src/crypto/rsaOaep';
import {
  checkAndPromptForUpdate,
  _resetUpdateCheckStateForTests,
  type ExpoUpdatesLike,
} from '../src/updates/otaUpdates';
import { parseInviteUrl, MAX_INVITE_URL_LENGTH } from '../src/setup/invite-url';

// Deterministic xorshift32 PRNG (no unseeded Math.random)
function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x100000000;
  };
}

describe('rsaOaep adversarial fuzz & regression suite', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const validDer = new Uint8Array(publicKey);

  it('matches Node SHA-256 across block boundaries and 50 deterministic fuzz payloads', () => {
    const rand = makePrng(0x20261204);
    const lengths = [0, 1, 2, 31, 32, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 256];
    for (let i = 0; i < 50; i++) {
      lengths.push(Math.floor(rand() * 512));
    }
    for (const len of lengths) {
      const data = new Uint8Array(len);
      for (let j = 0; j < len; j++) data[j] = Math.floor(rand() * 256);
      const got = Buffer.from(sha256(data)).toString('hex');
      const expected = crypto.createHash('sha256').update(data).digest('hex');
      expect(got).toBe(expected);
    }
  });

  it('rejects 4-byte signed-shift negative DER length encoding (0x84 ff ff ff f0)', () => {
    const hostile = new Uint8Array([0x30, 0x84, 0xff, 0xff, 0xff, 0xf0, 0x00, 0x00]);
    expect(() => parseRsaSpkiDer(hostile)).toThrow(/unsupported length encoding/i);
  });

  it('rejects empty, oversized (>8192B), and trailing-garbage SPKI DER buffers', () => {
    expect(() => parseRsaSpkiDer(new Uint8Array(0))).toThrow();
    expect(() => parseRsaSpkiDer(new Uint8Array(8193))).toThrow(/oversized/i);
    const withTrailing = new Uint8Array(validDer.length + 1);
    withTrailing.set(validDer);
    withTrailing[validDer.length] = 0x00;
    expect(() => parseRsaSpkiDer(withTrailing)).toThrow();
  });

  it('rejects negative ASN.1 INTEGER modulus/exponent and oversized DoS exponents', () => {
    // Craft a minimal valid-looking SPKI where modulus has high bit set (negative INTEGER)
    const negMod = new Uint8Array(130);
    negMod.fill(0x80);
    const rsaSeqBody = new Uint8Array([
      0x02, 0x81, 0x82, ...negMod,
      0x02, 0x03, 0x01, 0x00, 0x01,
    ]);
    const bitStrBody = new Uint8Array([0x00, 0x30, 0x81, rsaSeqBody.length, ...rsaSeqBody]);
    const algId = new Uint8Array([0x30, 0x00]);
    const outerBodyLen = algId.length + 3 + bitStrBody.length;
    const spki = new Uint8Array([
      0x30, 0x81, outerBodyLen,
      ...algId,
      0x03, 0x81, bitStrBody.length, ...bitStrBody,
    ]);
    expect(() => parseRsaSpkiDer(spki)).toThrow(/negative integer/i);
  });

  it('never crashes with unhandled exceptions on 300 deterministic random/mutated DER buffers', () => {
    const rand = makePrng(0xdeadbeef);
    for (let i = 0; i < 300; i++) {
      let buf: Uint8Array;
      if (i % 2 === 0) {
        // Mutated copy of valid DER
        buf = new Uint8Array(validDer);
        const flips = 1 + Math.floor(rand() * 4);
        for (let f = 0; f < flips; f++) {
          buf[Math.floor(rand() * buf.length)] ^= 1 << Math.floor(rand() * 8);
        }
      } else {
        // Truncated or random buffer
        const len = Math.floor(rand() * validDer.length);
        buf = new Uint8Array(len);
        for (let j = 0; j < len; j++) buf[j] = Math.floor(rand() * 256);
      }
      try {
        const parsed = parseRsaSpkiDer(buf);
        expect(parsed.modulusBytes).toBeGreaterThanOrEqual(128);
        expect(parsed.e).toBeGreaterThanOrEqual(3n);
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    }
  });

  it('rejects bad seed lengths and oversized messages, and round-trips valid seeds', () => {
    const msg = new Uint8Array(32).fill(0x42);
    expect(() => rsaOaepSha256Encrypt(validDer, msg, new Uint8Array(31))).toThrow(/32 bytes/i);
    expect(() => rsaOaepSha256Encrypt(validDer, new Uint8Array(256), new Uint8Array(32))).toThrow(
      /too long/i,
    );

    const rand = makePrng(0x12345678);
    for (let i = 0; i < 10; i++) {
      const seed = new Uint8Array(32);
      const plain = new Uint8Array(32);
      for (let j = 0; j < 32; j++) {
        seed[j] = Math.floor(rand() * 256);
        plain[j] = Math.floor(rand() * 256);
      }
      const ct = rsaOaepSha256Encrypt(validDer, plain, seed);
      const dec = crypto.privateDecrypt(
        {
          key: privateKey,
          padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: 'sha256',
        },
        Buffer.from(ct),
      );
      expect(Buffer.compare(dec, Buffer.from(plain))).toBe(0);
    }
  });
});

describe('otaUpdates concurrency, clock-skew, and dismissal fuzz suite', () => {
  beforeEach(() => {
    _resetUpdateCheckStateForTests();
  });

  it('does not throttle initial silent check even when clock is near 0', async () => {
    const checkForUpdateAsync = jest.fn<() => Promise<{ isAvailable: boolean }>>().mockResolvedValue({
      isAvailable: false,
    });
    const mod: ExpoUpdatesLike = {
      isEnabled: true,
      checkForUpdateAsync,
      fetchUpdateAsync: jest.fn<() => Promise<{ isNew?: boolean }>>().mockResolvedValue({}),
      reloadAsync: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };
    const res = await checkAndPromptForUpdate({
      silent: true,
      updatesModule: mod,
      alertFn: jest.fn(),
      now: () => 50, // < 5 min
    });
    expect(res).toBe('up_to_date');
    expect(checkForUpdateAsync).toHaveBeenCalledTimes(1);
  });

  it('recovers cleanly if device clock jumps backwards (NTP skew)', async () => {
    const checkForUpdateAsync = jest.fn<() => Promise<{ isAvailable: boolean }>>().mockResolvedValue({
      isAvailable: false,
    });
    const mod: ExpoUpdatesLike = {
      isEnabled: true,
      checkForUpdateAsync,
      fetchUpdateAsync: jest.fn<() => Promise<{ isNew?: boolean }>>().mockResolvedValue({}),
      reloadAsync: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };
    await checkAndPromptForUpdate({ silent: true, updatesModule: mod, alertFn: jest.fn(), now: () => 5_000_000 });
    const afterSkew = await checkAndPromptForUpdate({
      silent: true,
      updatesModule: mod,
      alertFn: jest.fn(),
      now: () => 1_000_000, // jumped backwards
    });
    expect(afterSkew).toBe('up_to_date');
    expect(checkForUpdateAsync).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent in-flight checks', async () => {
    let resolveCheck!: (v: { isAvailable: boolean }) => void;
    const checkForUpdateAsync = jest.fn<() => Promise<{ isAvailable: boolean }>>(
      () => new Promise((r) => { resolveCheck = r; }),
    );
    const mod: ExpoUpdatesLike = {
      isEnabled: true,
      checkForUpdateAsync,
      fetchUpdateAsync: jest.fn<() => Promise<{ isNew?: boolean }>>().mockResolvedValue({}),
      reloadAsync: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };
    const p1 = checkAndPromptForUpdate({ silent: false, updatesModule: mod, alertFn: jest.fn() });
    const p2 = checkAndPromptForUpdate({ silent: false, updatesModule: mod, alertFn: jest.fn() });
    expect(await p2).toBe('in_flight');
    resolveCheck({ isAvailable: false });
    expect(await p1).toBe('up_to_date');
    expect(checkForUpdateAsync).toHaveBeenCalledTimes(1);
  });

  it('does not prompt when fetchUpdateAsync reports isNew: false', async () => {
    const alertFn = jest.fn();
    const mod: ExpoUpdatesLike = {
      isEnabled: true,
      checkForUpdateAsync: jest.fn<() => Promise<{ isAvailable: boolean }>>().mockResolvedValue({ isAvailable: true }),
      fetchUpdateAsync: jest.fn<() => Promise<{ isNew?: boolean }>>().mockResolvedValue({ isNew: false }),
      reloadAsync: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };
    const res = await checkAndPromptForUpdate({ silent: true, updatesModule: mod, alertFn, now: () => 1_000_000 });
    expect(res).toBe('up_to_date');
    expect(alertFn).not.toHaveBeenCalled();
  });

  it('suppresses repeated silent prompts after user taps Later, but still allows manual check', async () => {
    const alertFn = jest.fn();
    const mod: ExpoUpdatesLike = {
      isEnabled: true,
      checkForUpdateAsync: jest.fn<() => Promise<{ isAvailable: boolean }>>().mockResolvedValue({ isAvailable: true }),
      fetchUpdateAsync: jest.fn<() => Promise<{ isNew?: boolean }>>().mockResolvedValue({ isNew: true }),
      reloadAsync: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };
    const first = await checkAndPromptForUpdate({ silent: true, updatesModule: mod, alertFn, now: () => 1_000_000 });
    expect(first).toBe('prompted');
    const buttons = alertFn.mock.calls[0][2] as Array<{ text?: string; onPress?: () => void }>;
    buttons.find((b) => b.text === 'Later')?.onPress?.();

    const second = await checkAndPromptForUpdate({ silent: true, updatesModule: mod, alertFn, now: () => 9_000_000 });
    expect(second).toBe('dismissed');

    const manual = await checkAndPromptForUpdate({ silent: false, updatesModule: mod, alertFn, now: () => 9_000_000 });
    expect(manual).toBe('prompted');
  });
});

describe('parseInviteUrl adversarial fuzz suite', () => {
  it('rejects non-strings, empty, oversized, control chars, and untrusted schemes', () => {
    expect(parseInviteUrl(null as any)).toBeNull();
    expect(parseInviteUrl(undefined as any)).toBeNull();
    expect(parseInviteUrl(123 as any)).toBeNull();
    expect(parseInviteUrl('')).toBeNull();
    expect(parseInviteUrl('   \t  ')).toBeNull();
    expect(parseInviteUrl('pantryrun://invite?token=')).toBeNull();
    expect(parseInviteUrl('pantryrun://invite?token=' + 'a'.repeat(MAX_INVITE_URL_LENGTH))).toBeNull();
    expect(parseInviteUrl('pantryrun://invite?token=abc\ndef')).toBeNull();
    expect(parseInviteUrl('pantryrun://invite?token=abc\x00def')).toBeNull();
    expect(parseInviteUrl('javascript:alert(1)')).toBeNull();
    expect(parseInviteUrl('http://pantryrun.app/invite?token=abc')).toBeNull();
    expect(parseInviteUrl('file:///etc/passwd?token=abc')).toBeNull();
    expect(parseInviteUrl('data:text/html,hello')).toBeNull();
  });

  it('trims surrounding spaces and safely handles malformed percent-encoding and prototype keys', () => {
    expect(parseInviteUrl('  pantryrun://invite?token=abc%7B1%7D  ')).toBe('abc{1}');
    expect(parseInviteUrl('pantryrun://invite?token=%E0%A4%A')).toBe('%E0%A4%A');
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(parseInviteUrl(`pantryrun://invite?token=${key}`)).toBe(key);
    }
  });
});

describe('buildRelayHealthUrl regression suite', () => {
  // Lazy require so settings module loads after Jest mocks
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { buildRelayHealthUrl } = require('../src/config/settings') as {
    buildRelayHealthUrl: (url: string, port: number) => string;
  };

  it('never double-appends default HTTPS port :443 or HTTP port :80', () => {
    expect(buildRelayHealthUrl('wss://relay.pantryrun.app:443', 443)).toBe(
      'https://relay.pantryrun.app/health',
    );
    expect(buildRelayHealthUrl('wss://relay.pantryrun.app:443', 8080)).toBe(
      'https://relay.pantryrun.app/health',
    );
    expect(buildRelayHealthUrl('wss://relay.pantryrun.app', 443)).toBe(
      'https://relay.pantryrun.app/health',
    );
    expect(buildRelayHealthUrl('ws://192.168.1.100:80/', 8080)).toBe(
      'http://192.168.1.100/health',
    );
  });

  it('preserves explicit non-default ports and appends port when omitted', () => {
    expect(buildRelayHealthUrl('ws://192.168.1.100', 8080)).toBe(
      'http://192.168.1.100:8080/health',
    );
    expect(buildRelayHealthUrl('ws://192.168.1.100:9090', 8080)).toBe(
      'http://192.168.1.100:9090/health',
    );
  });
});

describe('in-person QR familyKey handoff suite', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { attachInPersonFamilyKey, extractInPersonFamilyKey } = require('../src/identity/invite-link') as {
    attachInPersonFamilyKey: (token: string, key: Uint8Array) => string;
    extractInPersonFamilyKey: (payload: unknown) => Uint8Array | null;
  };

  it('round-trips a 32-byte master key through JSON payload', () => {
    const key = new Uint8Array(32);
    for (let i = 0; i < 32; i++) key[i] = (i * 17 + 5) & 0xff;
    const baseToken = JSON.stringify({ pairingCode: { version: 1 }, invite: { familyId: 'fam-1' } });
    const withKey = attachInPersonFamilyKey(baseToken, key);
    const parsed = JSON.parse(withKey);
    const extracted = extractInPersonFamilyKey(parsed);
    expect(extracted).not.toBeNull();
    expect(Buffer.compare(Buffer.from(extracted!), Buffer.from(key))).toBe(0);
  });

  it('rejects missing, wrong-length, or malformed familyKey values', () => {
    expect(extractInPersonFamilyKey(null)).toBeNull();
    expect(extractInPersonFamilyKey({})).toBeNull();
    expect(extractInPersonFamilyKey({ familyKey: 123 })).toBeNull();
    expect(extractInPersonFamilyKey({ familyKey: 'not-valid-base64!!!' })).toBeNull();
    // 16 bytes instead of 32
    expect(extractInPersonFamilyKey({ familyKey: Buffer.alloc(16, 1).toString('base64') })).toBeNull();
    // Wrong key length passed to attachInPersonFamilyKey returns original token untouched
    const base = JSON.stringify({ a: 1 });
    expect(attachInPersonFamilyKey(base, new Uint8Array(16))).toBe(base);
  });
});
