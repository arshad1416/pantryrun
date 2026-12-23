/** POST /family/delete-copy: a phone deletes the stored copy of its family's lists. */

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const nacl = require('tweetnacl');
const WebSocket = require('ws');

const PORT = 19963;
const BASE = `http://127.0.0.1:${PORT}`;
const sockets = [];
let child;
let directory;

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const assistantLink = (familyId) => ({ familyId, encryptedMasterKey: 'sealed', expiresAt: Date.now() + 1e8 });

/** One phone enrolled by `founder` in `familyId`. */
async function phone(familyId, founder) {
  const unsigned = { familyId, deviceId: b64(founder.publicKey), expiresAt: Date.now() + 600_000, nonce: b64(nacl.randomBytes(16)) };
  const signature = b64(nacl.sign.detached(Buffer.from(JSON.stringify(unsigned)), founder.secretKey));
  const deviceId = b64(crypto.randomBytes(32));
  const res = await fetch(`${BASE}/enroll`, {
    method: 'POST',
    body: JSON.stringify({ deviceToken: deviceId, familyInviteToken: JSON.stringify({ ...unsigned, signature }) }),
  });
  return { familyId, deviceId, token: (await res.json()).relayToken };
}

async function until(predicate) {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('condition not met in time');
}

async function connect({ familyId, deviceId, token }) {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}`);
  sockets.push(socket);
  const frames = [];
  socket.on('message', (raw) => frames.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  socket.send(JSON.stringify({ type: 'auth', relayToken: token }));
  await until(() => frames.some((f) => f.type === 'auth_ack'));
  socket.send(JSON.stringify({ type: 'identity', familyId, deviceId }));
  await until(() => frames.some((f) => f.type === 'history_complete'));
  return { socket, frames, stored: frames.filter((f) => f.deviceId === 'stored-history').length };
}

async function upload(who) {
  const connection = await connect(who);
  connection.socket.send(JSON.stringify({
    type: 'update', familyId: who.familyId, deviceId: who.deviceId, listId: 'list-1',
    payload: { ciphertext: 'c', iv: 'i', tag: 't' }, msgId: 'm1',
  }));
  await until(() => connection.frames.some((f) => f.msgId === 'm1'));
  return connection;
}

const deleteCopy = (token, body = {}) =>
  fetch(`${BASE}/family/delete-copy`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  });

const savedLinks = () => Object.keys(JSON.parse(fs.readFileSync(path.join(directory, 'state.json'), 'utf8')).oauthTokens);

beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pantryrun-delete-test-'));
  const stateFile = path.join(directory, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({
    oauthTokens: { mine: assistantLink('fam-alone'), theirs: assistantLink('fam-other'), ours: assistantLink('fam-both'), late: assistantLink('fam-late') },
  }));
  child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(PORT), RELAY_PORT: String(PORT), POOL_PORT: String(PORT + 1), RELAY_DATA_DIR: directory, RELAY_STATE_FILE: stateFile, ASSISTANT_INTEGRATION: 'true' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('test relay did not start');
});

afterAll(async () => {
  sockets.forEach((s) => s.terminate());
  if (child && child.exitCode === null) {
    const exited = new Promise((r) => child.once('exit', r));
    child.kill('SIGKILL');
    await exited;
  }
  fs.rmSync(directory, { recursive: true, force: true });
});

test("deletes only the caller's family, closes its socket and keeps its sign-in", async () => {
  const mine = await phone('fam-alone', nacl.sign.keyPair());
  const other = await phone('fam-other', nacl.sign.keyPair());
  const { socket } = await upload(mine);
  await upload(other);

  expect((await deleteCopy(mine.token)).status).toBe(200);
  await until(() => socket.readyState === WebSocket.CLOSED);

  expect((await connect(mine)).stored).toBe(0); // the token still works
  expect((await connect(other)).stored).toBe(1);

  // The family's assistant link goes with it, nobody else's.
  await until(() => !savedLinks().includes('mine'));
  expect(savedLinks()).toContain('theirs');
});

test('asks before deleting while another phone still shares the lists', async () => {
  const founder = nacl.sign.keyPair();
  const mine = await phone('fam-shared', founder);
  await phone('fam-shared', founder);
  await upload(mine);

  expect((await deleteCopy(mine.token)).status).toBe(409);
  expect((await connect(mine)).stored).toBe(1);
  expect((await deleteCopy(mine.token, { evenIfShared: true })).status).toBe(200);
  expect((await connect(mine)).stored).toBe(0);
});

test('the last phone to stop syncing takes the assistant link with it', async () => {
  const founder = nacl.sign.keyPair();
  const first = await phone('fam-both', founder);
  const second = await phone('fam-both', founder);

  expect((await deleteCopy(first.token, { evenIfShared: true })).status).toBe(200);
  // Back to syncing: it counts as sharing again.
  await connect(first);
  expect((await deleteCopy(second.token)).status).toBe(409);
  expect((await deleteCopy(first.token, { evenIfShared: true })).status).toBe(200);
  expect(savedLinks()).toContain('ours');

  expect((await deleteCopy(second.token)).status).toBe(200);
  await until(() => !savedLinks().includes('ours'));
});

test('an assistant that has not collected its link yet cannot collect it after the delete', async () => {
  const post = (url, body) => fetch(`${BASE}${url}`, { method: 'POST', body: JSON.stringify(body) });
  const { publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const { token } = await phone('fam-pending', nacl.sign.keyPair());
  const { pairingCode, claimSecret } = await (await post('/api/link/start', { publicKey, name: 'Home' })).json();
  const paired = await post('/api/oauth/pair', { pairingCode, familyId: 'fam-pending', encryptedMasterKey: 'sealed' });
  expect(paired.status).toBe(200);

  expect((await deleteCopy(token)).status).toBe(200);
  expect((await post('/api/link/claim', { pairingCode, claimSecret })).status).toBe(404);
});

test('an assistant update still arriving during the delete is not stored', async () => {
  const mine = await phone('fam-late', nacl.sign.keyPair());
  const update = JSON.stringify({ listId: 'list-1', payload: { ciphertext: 'c', iv: 'i', tag: 't' } });
  const req = http.request(`${BASE}/api/assistant/submit-update`, {
    method: 'POST',
    // The relay answers Expect with 100 Continue as it starts on the request.
    headers: { Authorization: 'Bearer late', 'Content-Length': update.length, Expect: '100-continue' },
  });
  const status = new Promise((resolve, reject) => {
    req.on('response', (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
  });
  await new Promise((resolve) => { req.once('continue', resolve); req.flushHeaders(); });

  expect((await deleteCopy(mine.token)).status).toBe(200);
  req.end(update);
  expect(await status).toBe(401);
  expect((await connect(mine)).stored).toBe(0);
});

test('needs a signed-in phone and a readable request', async () => {
  expect((await deleteCopy(null)).status).toBe(403);
  expect((await deleteCopy('made-up')).status).toBe(403);
  const { token } = await phone('fam-bad-body', nacl.sign.keyPair());
  const res = await fetch(`${BASE}/family/delete-copy`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: 'nope' });
  expect(res.status).toBe(400);
  expect(res.headers.get('access-control-allow-origin')).toBeNull();
});
