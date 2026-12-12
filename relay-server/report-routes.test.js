const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');

const VALID_FEEDBACK = {
  message: 'The save button did nothing',
  category: 'bug',
  appVersion: '1.31.0',
  buildNumber: '42',
  runtimeVersion: '1.31.0',
  platform: 'android',
  testerBuild: true,
  screen: 'Edit',
};

const VALID_EVENTS = {
  events: [
    { type: 'flow', kind: 'screen-view', route: 'List', previousRoute: 'Home' },
    { type: 'crash', name: 'TypeError', message: 'boom', stack: 'at foo (App.ts:1)' },
    {
      type: 'interaction',
      kind: 'press-slow',
      screen: 'List',
      control: 'list.addItem',
      duration: 4000,
    },
  ],
};

function spawnRelay({ port, enabled }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-reports-'));
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(port),
      RELAY_PORT: String(port),
      POOL_PORT: String(port + 1),
      RELAY_DATA_DIR: dir,
      RELAY_STATE_FILE: path.join(dir, 'relay-state.json'),
      REPORTS_ENABLED: enabled ? 'true' : 'false',
      REPORTS_GITHUB_TOKEN: '',
      REPORTS_GITHUB_REPO: 'test/reports',
      TRUST_PROXY: 'true',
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

function post(base, route, payload, ip) {
  return fetch(`${base}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
    },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

describe('Relay tester report routes', () => {
  const DISABLED_PORT = 19909;
  const ENABLED_PORT = 19919;

  let disabledProc;
  let enabledProc;
  let disabledBase;
  let enabledBase;

  beforeAll(async () => {
    disabledProc = spawnRelay({ port: DISABLED_PORT, enabled: false });
    enabledProc = spawnRelay({ port: ENABLED_PORT, enabled: true });
    disabledBase = `http://127.0.0.1:${DISABLED_PORT}`;
    enabledBase = `http://127.0.0.1:${ENABLED_PORT}`;
    await Promise.all([waitForHealth(disabledBase), waitForHealth(enabledBase)]);
  }, 20_000);

  afterAll(async () => {
    const procs = [disabledProc, enabledProc].filter((p) => p?.child);
    for (const p of procs) {
      if (!p.child.killed) p.child.kill('SIGTERM');
    }
    // Wait for each relay to finish its shutdown writes before removing its dir.
    await Promise.all(
      procs.map(
        (p) =>
          new Promise((resolve) => {
            if (p.child.exitCode !== null || p.child.signalCode !== null) return resolve();
            const timer = setTimeout(() => p.child.kill('SIGKILL'), 5000);
            p.child.once('exit', () => {
              clearTimeout(timer);
              resolve();
            });
          }),
      ),
    );
    for (const p of procs) {
      if (p.dir) {
        fs.rmSync(p.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    }
  }, 20_000);

  test('returns 404 for both routes when REPORTS_ENABLED is off', async () => {
    const feedback = await post(disabledBase, '/api/feedback', VALID_FEEDBACK);
    expect(feedback.status).toBe(404);

    const diagnostics = await post(disabledBase, '/api/diagnostics', VALID_EVENTS);
    expect(diagnostics.status).toBe(404);
  });

  test('accepts valid feedback and diagnostics with 202', async () => {
    const feedback = await post(
      enabledBase,
      '/api/feedback',
      { ...VALID_FEEDBACK, screenshot: JPEG_BASE64 },
      '10.0.0.1',
    );
    expect(feedback.status).toBe(202);
    expect(await feedback.json()).toEqual({ ok: true });

    const diagnostics = await post(enabledBase, '/api/diagnostics', VALID_EVENTS, '10.0.1.1');
    expect(diagnostics.status).toBe(202);
    expect(await diagnostics.json()).toEqual({ ok: true });
  });

  test('rejects invalid reports with 400', async () => {
    const badCategory = await post(
      enabledBase,
      '/api/feedback',
      { message: 'hello', category: 'praise' },
      '10.0.0.2',
    );
    expect(badCategory.status).toBe(400);

    const noMessage = await post(enabledBase, '/api/feedback', { category: 'bug' }, '10.0.0.2');
    expect(noMessage.status).toBe(400);

    const badEvent = await post(
      enabledBase,
      '/api/diagnostics',
      { events: [{ type: 'telemetry', screen: 'List' }] },
      '10.0.1.2',
    );
    expect(badEvent.status).toBe(400);

    const badJson = await post(enabledBase, '/api/diagnostics', '{not json', '10.0.1.2');
    expect(badJson.status).toBe(400);
  });

  test('rejects oversized bodies with 413', async () => {
    const bigFeedback = await post(
      enabledBase,
      '/api/feedback',
      { ...VALID_FEEDBACK, screenshot: 'A'.repeat(2_400_000) },
      '10.0.0.3',
    );
    expect(bigFeedback.status).toBe(413);

    const bigDiagnostics = await post(
      enabledBase,
      '/api/diagnostics',
      { events: [{ type: 'crash', name: 'Boom', message: 'A'.repeat(300_000) }] },
      '10.0.1.3',
    );
    expect(bigDiagnostics.status).toBe(413);
  });

  test('rate-limits feedback to 5 per minute per IP', async () => {
    const ip = '10.0.0.4';
    for (let i = 0; i < 5; i++) {
      const res = await post(enabledBase, '/api/feedback', VALID_FEEDBACK, ip);
      expect(res.status).toBe(202);
    }
    const limited = await post(enabledBase, '/api/feedback', VALID_FEEDBACK, ip);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
  });

  test('rate-limits diagnostics to 30 per minute per IP', async () => {
    const ip = '10.0.1.4';
    for (let i = 0; i < 30; i++) {
      const res = await post(enabledBase, '/api/diagnostics', VALID_EVENTS, ip);
      expect(res.status).toBe(202);
    }
    const limited = await post(enabledBase, '/api/diagnostics', VALID_EVENTS, ip);
    expect(limited.status).toBe(429);
  });
});
