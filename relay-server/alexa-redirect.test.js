/**
 * ALEXA_VENDOR_ID adds the three Alexa account-linking redirect URIs (NA, EU,
 * JP) to the /oauth/authorize allowlist; anything else is refused.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 9794;
const BASE = `http://127.0.0.1:${PORT}`;
const VENDOR = 'M2TESTVENDOR1';
const stateFile = path.join(__dirname, `__alexa_redirect_state_${PORT}__.json`);
let child;

beforeAll(async () => {
  try { fs.unlinkSync(stateFile); } catch {}
  const { publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      RELAY_PORT: String(PORT),
      POOL_PORT: String(PORT + 1),
      RELAY_STATE_FILE: stateFile,
      RELAY_DATA_DIR: '',
      ASSISTANT_INTEGRATION: 'true',
      ASSISTANT_PUBLIC_KEY: publicKey,
      ASSISTANT_REDIRECT_URIS: '',
      ALEXA_VENDOR_ID: `${VENDOR}, bad id!`,
      OAUTH_AUTHORIZE_LIMIT: '500',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 8000);
    child.stdout.on('data', (c) => {
      if (c.toString().includes('Listening on port')) { clearTimeout(t); resolve(); }
    });
    child.on('error', reject);
  });
}, 20000);

afterAll(async () => {
  if (child) {
    child.kill('SIGKILL');
    await new Promise((r) => child.on('exit', r));
  }
  try { fs.unlinkSync(stateFile); } catch {}
});

process.on('exit', () => { try { child.kill('SIGKILL'); } catch {} });

const authorize = (uri) =>
  fetch(`${BASE}/oauth/authorize?redirect_uri=${encodeURIComponent(uri)}&state=s`);

describe('ALEXA_VENDOR_ID redirect allowlist', () => {
  test.each([
    `https://pitangui.amazon.com/api/skill/link/${VENDOR}`,
    `https://layla.amazon.com/api/skill/link/${VENDOR}`,
    `https://alexa.amazon.co.jp/api/skill/link/${VENDOR}`,
  ])('accepts %s', async (uri) => {
    const res = await authorize(uri);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
  });

  test('rejects a different vendor id with a readable HTML page', async () => {
    const res = await authorize('https://pitangui.amazon.com/api/skill/link/OTHERVENDOR9');
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
    const body = await res.text();
    expect(body).toContain('support@pantryrun.app');
    expect(body).not.toContain('OTHERVENDOR9');
  });

  test('ignores a malformed vendor id', async () => {
    const res = await authorize('https://pitangui.amazon.com/api/skill/link/bad id!');
    expect(res.status).toBe(400);
  });
});
