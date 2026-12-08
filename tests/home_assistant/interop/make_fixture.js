/**
 * Writes a fixture JSON (path in argv[2]): a list doc built the way GroceryApp/src/sync/yjs-adapter.ts
 * builds it, encrypted the way GroceryApp/src/sync/y-websocket.ts encrypts it
 * (master key, AAD = listId, base64 ORIGINAL), plus the key sealed with
 * RSA-OAEP-SHA256 the way the app seals it for a linked assistant.
 *
 * test_api.py runs this into a temp dir on every test run, so no key material
 * is ever committed.
 */
const crypto = require('crypto');
const fs = require('fs');
const Y = require('yjs');
const sodium = require('libsodium-wrappers');

const LIST_ID = 'list_fixture01';
const FAMILY_ID = 'fam_fixture';
const B64 = () => sodium.base64_variants.ORIGINAL;

function encryptUpdate(update, listId, key) {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const sealed = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(update, listId, null, nonce, key);
  const abytes = sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES;
  return {
    ciphertext: sodium.to_base64(sealed.slice(0, sealed.length - abytes), B64()),
    iv: sodium.to_base64(nonce, B64()),
    tag: sodium.to_base64(sealed.slice(sealed.length - abytes), B64()),
  };
}

function item(id, name, extra = {}) {
  const now = 1765000000000;
  return {
    id, listId: LIST_ID, familyId: FAMILY_ID, name, quantity: 1, unit: 'each',
    category: 'dairy', isChecked: false, addedBy: 'member_1', sortOrder: 0,
    isDeleted: false, deletedAt: null, version: 1, syncStatus: 'synced',
    createdAt: now, updatedAt: now, ...extra,
  };
}

(async () => {
  await sodium.ready;
  const key = sodium.randombytes_buf(32);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  // Two updates, as two devices would send them.
  const doc = new Y.Doc();
  doc.transact(() => {
    const meta = doc.getMap('meta');
    for (const [k, v] of Object.entries({
      id: LIST_ID, familyId: FAMILY_ID, name: 'Weekly Groceries', description: '',
      storePreference: '', isActive: true, isDeleted: false, deletedAt: null,
      version: 1, syncStatus: 'synced', createdAt: 1765000000000, updatedAt: 1765000000000,
    })) meta.set(k, v);
    const yMilk = new Y.Map();
    Object.entries(item('item_milk', 'Milk', { quantity: 2, unit: 'L', notes: 'Brand: Natrel' }))
      .forEach(([k, v]) => yMilk.set(k, v));
    doc.getArray('items').push([yMilk]);
  });
  const first = Y.encodeStateAsUpdate(doc);
  const sv = Y.encodeStateVector(doc);
  doc.transact(() => {
    const yEggs = new Y.Map();
    Object.entries(item('item_eggs', 'Eggs', { sortOrder: 1, isChecked: true }))
      .forEach(([k, v]) => yEggs.set(k, v));
    const yGone = new Y.Map();
    Object.entries(item('item_gone', 'Old bread', { sortOrder: 2, isDeleted: true }))
      .forEach(([k, v]) => yGone.set(k, v));
    doc.getArray('items').push([yEggs, yGone]);
  });
  const second = Y.encodeStateAsUpdate(doc, sv);

  // The family-members doc and an envelope under another key must be skipped.
  const otherKey = sodium.randombytes_buf(32);
  const famDoc = new Y.Doc();
  famDoc.getMap('members').set('m1', { id: 'm1', name: 'A' });

  const sealedKey = crypto.publicEncrypt(
    { key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    Buffer.from(key),
  ).toString('base64');

  const fixture = {
    listId: LIST_ID,
    familyId: FAMILY_ID,
    masterKey: sodium.to_base64(key, B64()),
    privateKey,
    sealedMasterKey: sealedKey,
    updates: {
      [LIST_ID]: [
        encryptUpdate(first, LIST_ID, key),
        encryptUpdate(second, LIST_ID, key),
        encryptUpdate(second, LIST_ID, otherKey),
      ],
      __family__: [encryptUpdate(Y.encodeStateAsUpdate(famDoc), '__family__', key)],
    },
  };
  fs.writeFileSync(process.argv[2], JSON.stringify(fixture, null, 2) + '\n');
})();
