const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');

// The shared webhook reads these at load time, so set them before requiring.
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const masterKey = crypto.randomBytes(32);
const encryptedMasterKey = crypto.publicEncrypt(
  { key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
  masterKey,
).toString('base64');

let server;
let submitted = [];
let submitReply = { success: true };
let storedUpdates = {};

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const good = req.headers.authorization === 'Bearer good-token';
      res.setHeader('Content-Type', 'application/json');
      if (!good) {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: 'Invalid or expired access token' }));
      } else if (req.url === '/api/assistant/list-data') {
        res.end(JSON.stringify({ encryptedMasterKey, updates: storedUpdates }));
      } else if (req.url === '/api/assistant/submit-update') {
        submitted.push(JSON.parse(body));
        res.end(JSON.stringify(submitReply));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.RELAY_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.ASSISTANT_PRIVATE_KEY = privateKey;
});

after(() => server.close());

beforeEach(() => {
  submitted = [];
  submitReply = { success: true };
  storedUpdates = {};
  delete process.env.ALEXA_SKILL_ID;
});

const skill = () => require('../index');

function intentEvent(name, item, token = 'good-token') {
  return {
    version: '1.0',
    context: {
      System: { application: { applicationId: 'amzn1.ask.skill.test' }, user: { userId: 'u', accessToken: token } },
    },
    request: {
      type: 'IntentRequest',
      intent: { name, slots: item === undefined ? {} : { Item: { name: 'Item', value: item } } },
    },
  };
}

// Mirrors GroceryApp/src/sync/y-websocket.ts: master key, listId as AAD,
// standard padded base64. Written independently of the webhook on purpose.
async function appEncrypt(update, listId) {
  const sodium = require('libsodium-wrappers');
  await sodium.ready;
  const B64 = sodium.base64_variants.ORIGINAL;
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const out = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(update, listId, null, nonce, masterKey);
  const cut = out.length - sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES;
  return {
    ciphertext: sodium.to_base64(out.slice(0, cut), B64),
    iv: sodium.to_base64(nonce, B64),
    tag: sodium.to_base64(out.slice(cut), B64),
  };
}

async function appDecrypt(data, listId) {
  const sodium = require('libsodium-wrappers');
  await sodium.ready;
  const B64 = sodium.base64_variants.ORIGINAL;
  const ct = sodium.from_base64(data.ciphertext, B64);
  const tag = sodium.from_base64(data.tag, B64);
  const both = new Uint8Array(ct.length + tag.length);
  both.set(ct);
  both.set(tag, ct.length);
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, both, listId, sodium.from_base64(data.iv, B64), masterKey);
}

/** Decrypt every update the fake relay received, the way a family phone would. */
async function receivedDoc() {
  const Y = require('yjs');
  const doc = new Y.Doc();
  for (const { listId, payload } of submitted) {
    Y.applyUpdate(doc, await appDecrypt(payload, listId));
  }
  return doc;
}

test('normalizeSpokenQuantities rewrites leading number words only', () => {
  const n = skill().normalizeSpokenQuantities;
  assert.equal(n('two cartons of eggs and three apples'), '2 cartons of eggs and 3 apples');
  assert.equal(n('a dozen eggs'), '12 eggs');
  assert.equal(n('a couple of lemons, milk'), '2 lemons, milk');
  assert.equal(n('a carton of milk'), '1 carton of milk');
  assert.equal(n('apples'), 'apples');
  assert.equal(n('seven up'), 'seven up');
  assert.equal(n('chinese five spice'), 'chinese five spice');
  assert.equal(n('a banana'), 'a banana');
});

test('launch without a linked account sends a LinkAccount card', async () => {
  const res = await skill().handleAlexaRequest({
    context: { System: { application: { applicationId: 'x' }, user: { userId: 'u' } } },
    request: { type: 'LaunchRequest' },
  });
  assert.equal(res.response.card.type, 'LinkAccount');
  assert.equal(res.response.shouldEndSession, true);
});

test('a request for another skill id is rejected', async () => {
  process.env.ALEXA_SKILL_ID = 'amzn1.ask.skill.mine';
  await assert.rejects(skill().handleAlexaRequest(intentEvent('AddItemIntent', 'milk')), /Unknown skill/);
});

test('add: items reach the relay encrypted the way the app encrypts them', async () => {
  const res = await skill().handleAlexaRequest(intentEvent('AddItemIntent', 'two cartons of eggs and milk'));
  assert.equal(res.response.outputSpeech.text, 'Added 2 cartons of eggs and milk.');
  assert.equal(submitted.length, 1);

  const doc = await receivedDoc();
  const items = doc.getArray('items').toArray().map((m) => m.toJSON());
  const eggs = items.find((i) => i.name === 'eggs');
  const milk = items.find((i) => i.name === 'milk');
  assert.equal(eggs.quantity, 2);
  assert.equal(eggs.unit, 'cartons');
  assert.equal(eggs.addedBy, 'alexa');
  assert.equal(milk.quantity, 1);
});

test('add: merges into an existing list the app wrote with the master key', async () => {
  const Y = require('yjs');
  const appDoc = new Y.Doc();
  appDoc.transact(() => {
    const meta = appDoc.getMap('meta');
    meta.set('id', 'list_app');
    meta.set('name', 'Weekly');
    meta.set('isActive', true);
    meta.set('isDeleted', false);
    const item = new Y.Map();
    item.set('name', 'milk');
    item.set('quantity', 1);
    item.set('isChecked', false);
    item.set('isDeleted', false);
    appDoc.getArray('items').push([item]);
  });
  storedUpdates = { list_app: [await appEncrypt(Y.encodeStateAsUpdate(appDoc), 'list_app')] };

  const res = await skill().handleAlexaRequest(intentEvent('AddItemIntent', 'milk'));
  assert.equal(res.response.outputSpeech.text, 'Added milk.');
  assert.equal(submitted[0].listId, 'list_app');
  Y.applyUpdate(appDoc, await appDecrypt(submitted[0].payload, 'list_app'));
  const items = appDoc.getArray('items').toArray().map((m) => m.toJSON());
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 2);
});

test('read list speaks the unchecked items', async () => {
  await skill().handleAlexaRequest(intentEvent('AddItemIntent', 'bread'));
  storedUpdates = { [submitted[0].listId]: [submitted[0].payload] };
  const res = await skill().handleAlexaRequest(intentEvent('ReadListIntent'));
  assert.match(res.response.outputSpeech.text, /bread/);
});

test('an expired or unknown token asks the user to link again', async () => {
  const res = await skill().handleAlexaRequest(intentEvent('AddItemIntent', 'milk', 'bad-token'));
  assert.equal(res.response.card.type, 'LinkAccount');
});

test('a relay that refuses the update is not reported as added', async () => {
  submitReply = { error: 'x' };
  const res = await skill().handleAlexaRequest(intentEvent('AddItemIntent', 'milk'));
  assert.match(res.response.outputSpeech.text, /couldn't reach PantryRun/);
});

test('add with no item asks what to add and keeps the session open', async () => {
  const res = await skill().handleAlexaRequest(intentEvent('AddItemIntent', ''));
  assert.equal(res.response.shouldEndSession, false);
  assert.equal(submitted.length, 0);
});
