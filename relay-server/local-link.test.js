/**
 * Local-client linking (Home Assistant): POST /api/link/start registers the
 * client's own RSA key, the app seals the family key to it via
 * /api/assistant/public-key?code=, and /api/link/claim hands the client its
 * token. Such sessions are invisible to the OAuth endpoints.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 9796;
const BASE = `http://127.0.0.1:${PORT}`;
const stateFile = path.join(__dirname, `__local_link_state_${PORT}__.json`);
const children = [];

function rsaPair(bits = 2048) {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: bits,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

async function startServer(port, extraEnv) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(port),
      RELAY_PORT: String(port),
      POOL_PORT: String(port + 1),
      RELAY_STATE_FILE: stateFile.replace(String(PORT), String(port)),
      RELAY_DATA_DIR: '',
      OAUTH_AUTHORIZE_LIMIT: '500',
      OAUTH_POLL_LIMIT: '500',
      OAUTH_MISS_LIMIT: '500',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 8000);
    child.stdout.on('data', (c) => {
      if (c.toString().includes('Listening on port')) { clearTimeout(t); resolve(); }
    });
    child.on('error', reject);
  });
}

const globalKey = rsaPair();

beforeAll(async () => {
  try { fs.unlinkSync(stateFile); } catch {}
  await startServer(PORT, {
    ASSISTANT_INTEGRATION: 'true',
    ASSISTANT_PUBLIC_KEY: globalKey.publicKey,
    ASSISTANT_REDIRECT_URIS: 'https://example.test/cb',
  });
  await startServer(PORT + 2, { ASSISTANT_INTEGRATION: 'false' });
}, 20000);

afterAll(async () => {
  for (const child of children) {
    child.kill('SIGKILL');
    await new Promise((r) => child.on('exit', r));
  }
  for (const p of [PORT, PORT + 2]) {
    try { fs.unlinkSync(stateFile.replace(String(PORT), String(p))); } catch {}
  }
});

process.on('exit', () => { for (const c of children) { try { c.kill('SIGKILL'); } catch {} } });

const post = (url, body, headers = {}) =>
  fetch(`${BASE}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

async function startLink(publicKey) {
  const res = await post('/api/link/start', { publicKey, name: 'Home\u0007 Assistant' });
  expect(res.status).toBe(200);
  return res.json();
}

describe('local-client linking', () => {
  test('full flow: start, seal to client key, pair, claim, use, revoke', async () => {
    const client = rsaPair(3072);
    const { pairingCode, claimSecret, expiresIn } = await startLink(client.publicKey);
    expect(pairingCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(claimSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(expiresIn).toBeGreaterThan(0);

    // The app asks for the key to seal to and gets the client's, not the global one.
    const keyRes = await fetch(`${BASE}/api/assistant/public-key?code=${pairingCode.toLowerCase()}`);
    expect(keyRes.status).toBe(200);
    const served = await keyRes.text();
    expect(crypto.createPublicKey(served).export({ type: 'spki', format: 'der' }))
      .toEqual(crypto.createPublicKey(client.publicKey).export({ type: 'spki', format: 'der' }));

    // Bare request still serves the global key (Google Home path unchanged).
    expect(await (await fetch(`${BASE}/api/assistant/public-key`)).text()).toBe(globalKey.publicKey);

    const pending = await post('/api/link/claim', { pairingCode, claimSecret });
    expect(pending.status).toBe(202);
    expect(await pending.json()).toEqual({ status: 'pending' });

    const masterKey = crypto.randomBytes(32);
    const sealed = crypto.publicEncrypt(
      { key: served, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      masterKey,
    ).toString('base64');
    const pair = await post('/api/oauth/pair', { pairingCode, familyId: 'fam-1', encryptedMasterKey: sealed });
    expect(pair.status).toBe(200);

    const claim = await post('/api/link/claim', { pairingCode, claimSecret });
    expect(claim.status).toBe(200);
    const token = await claim.json();
    expect(token.token_type).toBe('Bearer');
    expect(token.familyId).toBe('fam-1');
    const unsealed = crypto.privateDecrypt(
      { key: client.privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(token.encryptedMasterKey, 'base64'),
    );
    expect(unsealed.equals(masterKey)).toBe(true);

    // One claim only: the session is gone.
    expect((await post('/api/link/claim', { pairingCode, claimSecret })).status).toBe(404);

    const auth = { Authorization: `Bearer ${token.access_token}` };
    const data = await fetch(`${BASE}/api/assistant/list-data`, { headers: auth });
    expect(data.status).toBe(200);
    expect((await data.json()).encryptedMasterKey).toBe(sealed);

    expect((await post('/api/assistant/revoke', {}, auth)).status).toBe(200);
    expect((await fetch(`${BASE}/api/assistant/list-data`, { headers: auth })).status).toBe(401);
    expect((await post('/api/assistant/revoke', {}, auth)).status).toBe(401);
  });

  test('rejects a public key that is not RSA 2048-4096', async () => {
    const ec = crypto.generateKeyPairSync('ec', {
      namedCurve: 'P-256',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    for (const publicKey of ['nope', ec.publicKey, rsaPair(1024).publicKey, undefined]) {
      expect((await post('/api/link/start', { publicKey })).status).toBe(400);
    }
    expect((await post('/api/link/start', '{not json')).status).toBe(400);
  });

  test('a wrong claim secret or unknown code is a 404', async () => {
    const { pairingCode } = await startLink(rsaPair().publicKey);
    expect((await post('/api/link/claim', { pairingCode, claimSecret: 'f'.repeat(64) })).status).toBe(404);
    expect((await post('/api/link/claim', { pairingCode })).status).toBe(404);
    expect((await post('/api/link/claim', { pairingCode: 'ZZZZZZZZ', claimSecret: 'x' })).status).toBe(404);
    expect((await fetch(`${BASE}/api/assistant/public-key?code=ZZZZZZZZ`)).status).toBe(404);
  });

  test('the OAuth endpoints cannot see a local session', async () => {
    const client = rsaPair();
    const { pairingCode, claimSecret } = await startLink(client.publicKey);
    expect((await fetch(`${BASE}/oauth/status?pairingCode=${pairingCode}`)).status).toBe(404);

    const sealed = crypto.publicEncrypt(
      { key: client.publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      crypto.randomBytes(32),
    ).toString('base64');
    expect((await post('/api/oauth/pair', { pairingCode, familyId: 'fam-2', encryptedMasterKey: sealed })).status).toBe(200);
    // Still invisible once linked, so no authCode leaks out through /oauth/status.
    expect((await fetch(`${BASE}/oauth/status?pairingCode=${pairingCode}`)).status).toBe(404);
    // And the claim still works for the client.
    expect((await post('/api/link/claim', { pairingCode, claimSecret })).status).toBe(200);
  });

  test('everything is 404 with the assistant integration off', async () => {
    const off = `http://127.0.0.1:${PORT + 2}`;
    const res = await fetch(`${off}/api/link/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicKey: rsaPair().publicKey }),
    });
    expect(res.status).toBe(404);
    expect((await fetch(`${off}/api/link/claim`, { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await fetch(`${off}/api/assistant/revoke`, { method: 'POST' })).status).toBe(404);
  });
});
