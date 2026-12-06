/**
 * A phone restored from the family key can rejoin its family — on the relay
 * AS DEPLOYED (no server change). Mirrors GroceryApp/src/identity/familyRejoin.ts:
 *
 *  1. An enrolled member registers the family "recovery" Ed25519 public key
 *     (derived on the client from the family master key) through the existing
 *     /enroll signingKey + proof-of-possession path, using an invite signed by
 *     its own registered key.
 *  2. A brand-new device that holds only the master key derives the same
 *     keypair, signs an invite for the familyId with it, and enrolls.
 *  3. On connect, the relay replays the family's stored (opaque) updates.
 *
 * A recovery key nobody registered is refused like any unregistered signer.
 */

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const nacl = require('tweetnacl');
const WebSocket = require('ws');

const PORT = 19953;
const BASE = `http://127.0.0.1:${PORT}`;
let child;
let directory;
const sockets = [];

const b64 = (bytes) => Buffer.from(bytes).toString('base64');

function makeInvite(familyId, keypair, ttlMs = 10 * 60 * 1000) {
  const expiresAt = Date.now() + ttlMs;
  const nonce = b64(nacl.randomBytes(16));
  const deviceId = b64(keypair.publicKey);
  const payload = JSON.stringify({ familyId, deviceId, expiresAt, nonce });
  const signature = b64(nacl.sign.detached(new TextEncoder().encode(payload), keypair.secretKey));
  return { familyId, deviceId, expiresAt, nonce, signature };
}

async function enroll(invite, { signer, deviceToken = b64(crypto.randomBytes(32)) } = {}) {
  const body = { deviceToken, familyInviteToken: JSON.stringify(invite) };
  if (signer) {
    const message = `pantryrun-enroll-v1:${invite.familyId}:${invite.nonce}:${deviceToken}`;
    body.signingKey = b64(signer.publicKey);
    body.signingProof = b64(nacl.sign.detached(new TextEncoder().encode(message), signer.secretKey));
  }
  const res = await fetch(`${BASE}/enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), deviceToken };
}

async function until(predicate, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('condition not met in time');
}

async function connect(relayToken, familyId, deviceId) {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}`);
  sockets.push(socket);
  const frames = [];
  socket.on('message', (raw) => frames.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  socket.send(JSON.stringify({ type: 'auth', relayToken }));
  await until(() => frames.some((f) => f.type === 'auth_ack'));
  socket.send(JSON.stringify({ type: 'identity', familyId, deviceId }));
  await until(() => frames.some((f) => f.type === 'ack'));
  return { socket, frames };
}

beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pantryrun-rejoin-test-'));
  child = spawn(process.execPath, ['-e', "const net=require('net');const listen=net.Server.prototype.listen;net.Server.prototype.listen=function(port,...args){return listen.call(this,port,'127.0.0.1',...args)};require('./server.js')"], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(PORT), RELAY_PORT: String(PORT), POOL_PORT: String(PORT + 1), RELAY_DATA_DIR: directory, RELAY_STATE_FILE: path.join(directory, 'state.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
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
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
});

test('a registered recovery key lets a restored device rejoin, invite others, and get the stored lists', async () => {
  const familyId = 'fam-rejoin';
  const founder = nacl.sign.keyPair();
  const recovery = nacl.sign.keyPair.fromSeed(nacl.randomBytes(32));

  // Founder self-enrolls (createFamilyInviteLink) and uploads a list update.
  const founderEnroll = await enroll(makeInvite(familyId, founder), { signer: founder });
  expect(founderEnroll.status).toBe(200);
  const old = await connect(founderEnroll.body.relayToken, familyId, founderEnroll.deviceToken);
  old.socket.send(JSON.stringify({
    type: 'update', familyId, deviceId: founderEnroll.deviceToken, listId: 'list-1',
    payload: { ciphertext: 'opaque-list', iv: 'opaque-nonce', tag: 'opaque-tag' }, msgId: 'm1',
  }));
  await until(() => old.frames.some((f) => f.msgId === 'm1'));

  // Member registers the recovery key (ensureRecoveryAuthRegistered).
  const registration = await enroll(makeInvite(familyId, founder), { signer: recovery, deviceToken: founderEnroll.deviceToken });
  expect(registration.status).toBe(200);

  // The old phone is lost. A new device with only the master key rejoins.
  const newDevice = nacl.sign.keyPair();
  const rejoin = await enroll(makeInvite(familyId, recovery), { signer: newDevice });
  expect(rejoin.status).toBe(200);
  expect(rejoin.body.familyId).toBe(familyId);

  // It registered its own key too, so it can invite the next device.
  expect((await enroll(makeInvite(familyId, newDevice))).status).toBe(200);

  // On connect the family's stored updates are replayed before history_complete.
  const restored = await connect(rejoin.body.relayToken, familyId, rejoin.deviceToken);
  await until(() => restored.frames.some((f) => f.type === 'history_complete'));
  const replayed = restored.frames.findIndex(
    (f) => f.type === 'update' && f.deviceId === 'stored-history' && f.listId === 'list-1' && f.payload.ciphertext === 'opaque-list',
  );
  expect(replayed).toBeGreaterThan(-1);
  expect(replayed).toBeLessThan(restored.frames.findIndex((f) => f.type === 'history_complete'));
});

test('a recovery key nobody registered is refused', async () => {
  const familyId = 'fam-unregistered';
  const founder = nacl.sign.keyPair();
  expect((await enroll(makeInvite(familyId, founder), { signer: founder })).status).toBe(200);

  const unregistered = nacl.sign.keyPair.fromSeed(nacl.randomBytes(32));
  const res = await enroll(makeInvite(familyId, unregistered), { signer: nacl.sign.keyPair() });
  expect(res.status).toBe(403);
  expect(res.body.error).toMatch(/not a registered member/i);
});

test('the rejoin invite is single-use like any other', async () => {
  const familyId = 'fam-replay';
  const founder = nacl.sign.keyPair();
  const recovery = nacl.sign.keyPair.fromSeed(nacl.randomBytes(32));
  const first = await enroll(makeInvite(familyId, founder), { signer: founder });
  expect((await enroll(makeInvite(familyId, founder), { signer: recovery, deviceToken: first.deviceToken })).status).toBe(200);

  const invite = makeInvite(familyId, recovery);
  expect((await enroll(invite)).status).toBe(200);
  const replay = await enroll(invite);
  expect(replay.status).toBe(403);
  expect(replay.body.error).toMatch(/already been used/i);
});
