const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const {
  BETA_APP_ID,
  sanitizeText,
  validateAndSanitizeReport,
  createBetaErrorStore,
} = require('./lib/beta-error-log');

describe('beta-error-log sanitizer & ring buffer unit tests', () => {
  test('redacts PEM blocks, Bearer headers, secrets, control chars, and long blobs', () => {
    const fakeToken = 'tk-' + 'x'.repeat(24);
    const fakeBlob = 'B'.repeat(48);
    const pem = '-----BEGIN PRIVATE KEY-----\nABCD1234\n-----END PRIVATE KEY-----';
    const raw = `\x1b[31mError\x1b[0m: \x00Bearer ${fakeToken} familyKey=${fakeBlob} ${pem}`;
    const cleaned = sanitizeText(raw, 500, false);

    expect(cleaned).not.toContain('\x1b');
    expect(cleaned).not.toContain('\x00');
    expect(cleaned).not.toContain(fakeToken);
    expect(cleaned).not.toContain(fakeBlob);
    expect(cleaned).not.toContain('ABCD1234');
    expect(cleaned).toContain('Bearer [REDACTED]');
    expect(cleaned).toContain('familyKey=[REDACTED]');
    expect(cleaned).toContain('[REDACTED_KEY]');
  });

  test('validateAndSanitizeReport accepts only .qa appId and strict allowlist fields', () => {
    expect(validateAndSanitizeReport(null)).toBeNull();
    expect(validateAndSanitizeReport([])).toBeNull();
    expect(
      validateAndSanitizeReport({
        appId: 'com.shiftlogichq.pantryrun',
        message: 'boom',
      }),
    ).toBeNull();
    expect(
      validateAndSanitizeReport({
        appId: BETA_APP_ID,
        message: '   ',
      }),
    ).toBeNull();

    const sanitized = validateAndSanitizeReport({
      appId: BETA_APP_ID,
      appVersion: '1.31.0',
      runtimeVersion: '1.31.0',
      updateId: 'upd-123',
      platform: 'Android',
      source: 'pairing',
      fatal: true,
      message: 'Failed token=' + 'z'.repeat(16),
      stack: 'at fn (PairingScreen.tsx:10)\n' + 'C'.repeat(50),
      familyId: 'should-be-dropped',
      groceryItems: ['milk'],
    });

    expect(sanitized).toEqual({
      appId: BETA_APP_ID,
      appVersion: '1.31.0',
      runtimeVersion: '1.31.0',
      updateId: 'upd-123',
      platform: 'android',
      source: 'pairing',
      fatal: true,
      message: 'Failed token=[REDACTED]',
      stack: 'at fn (PairingScreen.tsx:10)\n[REDACTED_BLOB]',
    });
    expect(sanitized.familyId).toBeUndefined();
    expect(sanitized.groceryItems).toBeUndefined();
  });

  test('createBetaErrorStore buffers FIFO and returns newest first', () => {
    const store = createBetaErrorStore(3);
    store.add({ appId: BETA_APP_ID, source: 's', fatal: false, message: 'm1', stack: '', appVersion: '', runtimeVersion: '', updateId: '', platform: 'android' });
    store.add({ appId: BETA_APP_ID, source: 's', fatal: false, message: 'm2', stack: '', appVersion: '', runtimeVersion: '', updateId: '', platform: 'android' });
    store.add({ appId: BETA_APP_ID, source: 's', fatal: false, message: 'm3', stack: '', appVersion: '', runtimeVersion: '', updateId: '', platform: 'android' });
    store.add({ appId: BETA_APP_ID, source: 's', fatal: false, message: 'm4', stack: '', appVersion: '', runtimeVersion: '', updateId: '', platform: 'android' });

    expect(store.size()).toBe(3);
    expect(store.list(10).map((e) => e.message)).toEqual(['m4', 'm3', 'm2']);
    expect(store.list(2).map((e) => e.message)).toEqual(['m4', 'm3']);
  });
});

function spawnRelay({ port, betaLogs, betaToken }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-beta-log-'));
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(port),
      RELAY_PORT: String(port),
      POOL_PORT: String(port + 1),
      RELAY_DATA_DIR: dir,
      RELAY_STATE_FILE: path.join(dir, 'relay-state.json'),
      BETA_ERROR_LOGS: betaLogs ? 'true' : 'false',
      BETA_ERROR_LOG_TOKEN: betaToken || '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { child, dir };
}

async function waitForHealth(baseUrl) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Relay did not become healthy at ${baseUrl}`);
}

describe('Relay server /api/beta/* endpoints', () => {
  const DISABLED_PORT = 19929;
  const ENABLED_PORT = 19939;
  const BETA_READ_TOKEN = 'beta-read-' + '0'.repeat(16);

  let disabledProc;
  let enabledProc;

  beforeAll(async () => {
    disabledProc = spawnRelay({ port: DISABLED_PORT, betaLogs: false });
    enabledProc = spawnRelay({
      port: ENABLED_PORT,
      betaLogs: true,
      betaToken: BETA_READ_TOKEN,
    });
    await Promise.all([
      waitForHealth(`http://127.0.0.1:${DISABLED_PORT}`),
      waitForHealth(`http://127.0.0.1:${ENABLED_PORT}`),
    ]);
  }, 20_000);

  afterAll(() => {
    for (const p of [disabledProc, enabledProc]) {
      if (p?.child && !p.child.killed) {
        p.child.kill('SIGTERM');
      }
      if (p?.dir) {
        fs.rmSync(p.dir, { recursive: true, force: true });
      }
    }
  });

  test('returns 404 when BETA_ERROR_LOGS is disabled (default)', async () => {
    const base = `http://127.0.0.1:${DISABLED_PORT}`;
    const postRes = await fetch(`${base}/api/beta/error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appId: BETA_APP_ID, message: 'test' }),
    });
    expect(postRes.status).toBe(404);

    const getRes = await fetch(`${base}/api/beta/errors`, {
      headers: { Authorization: `Bearer ${BETA_READ_TOKEN}` },
    });
    expect(getRes.status).toBe(404);
  });

  test('accepts valid .qa report, rejects production/oversized, and gates GET with bearer token', async () => {
    const base = `http://127.0.0.1:${ENABLED_PORT}`;

    // Reject production appId
    const prodRes = await fetch(`${base}/api/beta/error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appId: 'com.shiftlogichq.pantryrun', message: 'nope' }),
    });
    expect(prodRes.status).toBe(400);

    // Reject oversized (>4096 bytes) payload
    const bigRes = await fetch(`${base}/api/beta/error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appId: BETA_APP_ID, message: 'A'.repeat(4200) }),
    });
    expect(bigRes.status).toBe(413);

    // Accept valid .qa report with redacted secret
    const fakeSecret = 'sec_' + '9'.repeat(20);
    const okRes = await fetch(`${base}/api/beta/error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appId: BETA_APP_ID,
        appVersion: '1.31.0',
        platform: 'android',
        source: 'pairing',
        fatal: false,
        message: `Relay failed token=${fakeSecret}`,
        stack: 'Error: relay fail\n  at completeJoin (PairingScreen.tsx:100)',
      }),
    });
    expect(okRes.status).toBe(202);
    expect(await okRes.json()).toEqual({ ok: true });

    // GET requires Bearer auth
    const unauth = await fetch(`${base}/api/beta/errors`);
    expect(unauth.status).toBe(401);

    const wrongAuth = await fetch(`${base}/api/beta/errors`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    expect(wrongAuth.status).toBe(403);

    const readRes = await fetch(`${base}/api/beta/errors?limit=10`, {
      headers: { Authorization: `Bearer ${BETA_READ_TOKEN}` },
    });
    expect(readRes.status).toBe(200);
    const data = await readRes.json();
    expect(data.count).toBe(1);
    expect(data.errors[0].appId).toBe(BETA_APP_ID);
    expect(data.errors[0].message).toBe('Relay failed token=[REDACTED]');
    expect(data.errors[0].message).not.toContain(fakeSecret);
  });
});
