/**
 * Reads {fixturePath, masterKey, listId, envelopes:[...]} on stdin: decrypts every envelope
 * the way the app does (master key, AAD = listId, base64 ORIGINAL), applies
 * them with JS Yjs on top of the fixture's list and prints the list's items.
 * Proves updates written by the Python integration are readable by the app.
 */
const fs = require('fs');
const Y = require('yjs');
const sodium = require('libsodium-wrappers');

function decrypt(env, listId, key) {
  const B64 = sodium.base64_variants.ORIGINAL;
  const ct = sodium.from_base64(env.ciphertext, B64);
  const tag = sodium.from_base64(env.tag, B64);
  const both = new Uint8Array(ct.length + tag.length);
  both.set(ct);
  both.set(tag, ct.length);
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, both, listId, sodium.from_base64(env.iv, B64), key);
}

(async () => {
  await sodium.ready;
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const fixture = JSON.parse(fs.readFileSync(input.fixturePath, 'utf8'));
  const key = sodium.from_base64(input.masterKey, sodium.base64_variants.ORIGINAL);
  const doc = new Y.Doc();
  for (const env of fixture.updates[input.listId].slice(0, 2)) Y.applyUpdate(doc, decrypt(env, input.listId, key));
  for (const env of input.envelopes) Y.applyUpdate(doc, decrypt(env, input.listId, key));
  const items = doc.getArray('items').toArray().map((m) => {
    if (!(m instanceof Y.Map)) throw new Error('item is not a Y.Map');
    return m.toJSON();
  });
  const meta = doc.getMap('meta').toJSON();
  process.stdout.write(JSON.stringify({ meta, items, types: items.map((i) => typeof i.version) }));
})().catch((err) => { console.error(err); process.exit(1); });
