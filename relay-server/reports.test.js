const {
  validateFeedback,
  validateDiagnostics,
  redact,
  fingerprint,
} = require('./lib/reports');

const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');
const PNG_BASE64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');

function feedback(overrides = {}) {
  return {
    message: 'The save button did nothing',
    category: 'bug',
    appVersion: '1.31.0',
    buildNumber: '42',
    runtimeVersion: '1.31.0',
    platform: 'Android',
    testerBuild: true,
    screen: 'ItemEdit',
    breadcrumbs: [{ t: 1, kind: 'screen', screen: 'ItemEdit', id: 'screen.itemEdit' }],
    ...overrides,
  };
}

describe('validateFeedback', () => {
  test('accepts and sanitizes a valid report, dropping unknown fields', () => {
    const out = validateFeedback(
      feedback({
        message: 'Save failed token=supersecret',
        screenshot: `data:image/jpeg;base64,${JPEG_BASE64}`,
        familyKey: 'must-not-survive',
        groceryItems: ['milk'],
      }),
    );

    expect(out).toEqual({
      message: 'Save failed token=[REDACTED]',
      category: 'bug',
      screenshot: JPEG_BASE64,
      appVersion: '1.31.0',
      buildNumber: '42',
      runtimeVersion: '1.31.0',
      platform: 'android',
      testerBuild: true,
      screen: 'ItemEdit',
      breadcrumbs: [{ t: 1, kind: 'screen', screen: 'ItemEdit', id: 'screen.itemEdit' }],
    });
    expect(out.familyKey).toBeUndefined();
    expect(out.groceryItems).toBeUndefined();
  });

  test('rejects missing/blank messages, bad categories and invalid payloads', () => {
    expect(validateFeedback(null)).toBeNull();
    expect(validateFeedback([])).toBeNull();
    expect(validateFeedback(feedback({ message: '' }))).toBeNull();
    expect(validateFeedback(feedback({ message: '   ' }))).toBeNull();
    expect(validateFeedback(feedback({ message: 42 }))).toBeNull();
    expect(validateFeedback(feedback({ category: 'complaint' }))).toBeNull();
    expect(validateFeedback(feedback({ category: undefined }))).toBeNull();
  });

  test('rejects oversize messages', () => {
    expect(validateFeedback(feedback({ message: 'a'.repeat(4001) }))).toBeNull();
    expect(validateFeedback(feedback({ message: 'a'.repeat(4000) }))).not.toBeNull();
  });

  test('accepts only JPEG screenshots within the decoded size cap', () => {
    expect(validateFeedback(feedback({ screenshot: JPEG_BASE64 }))).not.toBeNull();
    expect(validateFeedback(feedback({ screenshot: PNG_BASE64 }))).toBeNull();
    expect(validateFeedback(feedback({ screenshot: 'not-base64!!' }))).toBeNull();
    expect(validateFeedback(feedback({ screenshot: { data: JPEG_BASE64 } }))).toBeNull();

    const oversized = Buffer.alloc(Math.floor(1.5 * 1024 * 1024) + 1, 1);
    oversized[0] = 0xff;
    oversized[1] = 0xd8;
    oversized[2] = 0xff;
    expect(validateFeedback(feedback({ screenshot: oversized.toString('base64') }))).toBeNull();
    expect(validateFeedback(feedback()).screenshot).toBeUndefined();
  });

  test('caps breadcrumbs to the most recent 50 short entries', () => {
    const crumbs = Array.from({ length: 60 }, (_, i) => ({
      t: i,
      kind: 'press',
      screen: 'List',
      id: `control.${i}`,
    }));
    const out = validateFeedback(feedback({ breadcrumbs: crumbs }));
    expect(out.breadcrumbs).toHaveLength(50);
    expect(out.breadcrumbs[0].id).toBe('control.10');
    expect(out.breadcrumbs[49].id).toBe('control.59');
  });
});

describe('redact', () => {
  test('strips bearer tokens, key fields, emails, hex and opaque blobs', () => {
    const secret = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const hex = 'a1'.repeat(32);
    const input = [
      `Authorization: Bearer ${secret}`,
      'user tester@example.com',
      `token=${secret}`,
      `blob ${hex}`,
      '-----BEGIN PRIVATE KEY-----',
      'ABCD1234',
      '-----END PRIVATE KEY-----',
    ].join('\n');

    const out = redact(input);

    expect(out).not.toContain(secret);
    expect(out).not.toContain('tester@example.com');
    expect(out).not.toContain(hex);
    expect(out).not.toContain('ABCD1234');
    expect(out).toContain('Bearer [REDACTED]');
    expect(out).toContain('[REDACTED_EMAIL]');
    expect(out).toContain('token=[REDACTED]');
    expect(out).toContain('[REDACTED_KEY]');
    expect(out.split('\n').length).toBeGreaterThan(1);
  });
});

describe('validateDiagnostics', () => {
  const crash = {
    type: 'crash',
    name: 'TypeError',
    message: 'boom token=supersecret',
    stack: 'TypeError: boom\n    at foo (Bundle.js:10:5)',
    fatal: true,
    screen: 'List',
    appVersion: '1.31.0',
    platform: 'IOS',
    installId: 'install-123',
    breadcrumbs: [{ t: 2, kind: 'screen', screen: 'List', id: 'screen.list' }],
    itemName: 'milk',
    groceryItems: ['milk'],
  };

  test('accepts an events array or { events }, keeping only allowlisted fields', () => {
    const out = validateDiagnostics({ events: [crash] });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      type: 'crash',
      platform: 'ios',
      appVersion: '1.31.0',
      installId: 'install-123',
      screen: 'List',
      name: 'TypeError',
      message: 'boom token=[REDACTED]',
      stack: 'TypeError: boom\n    at foo (Bundle.js:10:5)',
      fatal: true,
      breadcrumbs: [{ t: 2, kind: 'screen', screen: 'List', id: 'screen.list' }],
    });
    expect(out[0].itemName).toBeUndefined();
    expect(out[0].groceryItems).toBeUndefined();

    expect(validateDiagnostics([crash])).toHaveLength(1);
  });

  test('accepts interaction and flow events but rejects unknown types or malformed batches', () => {
    const out = validateDiagnostics([
      { type: 'interaction', kind: 'rage-tap', screen: 'List', x: 12, y: 34 },
      { type: 'flow', kind: 'screen-view', screen: 'Home', from: 'Login' },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].kind).toBe('rage-tap');
    expect(out[1].from).toBe('Login');

    expect(validateDiagnostics({ events: [{ type: 'telemetry' }] })).toBeNull();
    expect(validateDiagnostics({ events: [null] })).toBeNull();
    expect(validateDiagnostics({})).toBeNull();
    expect(validateDiagnostics(null)).toBeNull();
    expect(
      validateDiagnostics({ events: Array.from({ length: 101 }, () => ({ type: 'flow' })) }),
    ).toBeNull();
  });

  test('truncates long strings and breadcrumb lists', () => {
    const out = validateDiagnostics([
      {
        type: 'crash',
        name: 'E',
        stack: 'at fn (App.ts:1)\n'.repeat(1000),
        screen: 'Screen Name '.repeat(40),
        breadcrumbs: Array.from({ length: 60 }, (_, i) => ({ id: `id.${i}` })),
      },
    ]);
    expect(out[0].stack.length).toBe(8000);
    expect(out[0].screen.length).toBe(64);
    expect(out[0].breadcrumbs).toHaveLength(50);
    expect(out[0].breadcrumbs[49].id).toBe('id.59');
  });
});

describe('fingerprint', () => {
  function crash(stack, name = 'TypeError') {
    return { type: 'crash', name, stack };
  }

  test('is stable across line/column and bundler hash changes', () => {
    const a = crash(
      'TypeError: x\n    at foo (index-1a2b3c4d.js:10:5)\n    at bar (App.js:20:1)\n    at baz (Other.js:1:2)',
    );
    const b = crash(
      'TypeError: x\n    at foo (index-9f8e7d6c.js:99:8)\n    at bar (App.js:7:3)\n    at baz (Other.js:44:9)',
    );
    const c = crash(
      'TypeError: x\n    at foo (index-00000000.js:1:1)\n    at bar (App.js:2:2)\n    at baz (Other.js:3:3)\n    at qux (Changed.js:4:4)',
    );

    expect(fingerprint(a)).toBe(fingerprint(b));
    expect(fingerprint(a)).toBe(fingerprint(c));
    expect(fingerprint(a)).not.toBe(fingerprint(crash(a.stack, 'RangeError')));
  });

  test('interactions group by screen + control + kind', () => {
    const base = { type: 'interaction', screen: 'List', control: 'list.addItem', kind: 'press-error' };
    expect(fingerprint(base)).toBe(fingerprint({ ...base }));
    expect(fingerprint(base)).not.toBe(fingerprint({ ...base, kind: 'press-slow' }));
    expect(fingerprint(base)).not.toBe(fingerprint({ ...base, control: 'list.removeItem' }));
    expect(fingerprint(base)).not.toBe(fingerprint({ ...base, screen: 'Settings' }));
  });
});
