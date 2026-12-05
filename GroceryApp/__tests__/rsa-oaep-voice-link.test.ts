/**
 * Differential tests verifying pure-JS RFC 8017 RSAES-OAEP-SHA256 encryption
 * decrypts identically with Node's `crypto.privateDecrypt` (the exact function
 * used by `google-assistant-webhook/index.js`).
 */

import { describe, it, expect } from '@jest/globals';
import * as nodeCrypto from 'crypto';
import { sha256, rsaOaepSha256Encrypt } from '../src/crypto/rsaOaep';
import { encryptMasterKeyWithAssistantPublicKey } from '../src/crypto';

describe('Hermes-safe RSA-OAEP-SHA256 for Google Home key sealing', () => {
  it('matches Node SHA-256 across empty, short, and multi-block inputs', () => {
    for (const msg of ['', 'abc', 'pantryrun-google-home', 'a'.repeat(130)]) {
      const bytes = new Uint8Array(Buffer.from(msg, 'utf8'));
      const got = Buffer.from(sha256(bytes)).toString('hex');
      const expected = nodeCrypto.createHash('sha256').update(msg).digest('hex');
      expect(got).toBe(expected);
    }
  });

  it('encrypts a 32-byte master key with RSA-4096 SPKI PEM and decrypts cleanly in Node privateDecrypt', async () => {
    const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('rsa', {
      modulusLength: 4096,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const masterKey = new Uint8Array(nodeCrypto.randomBytes(32));
    const sealedB64 = await encryptMasterKeyWithAssistantPublicKey(masterKey, publicKey);

    const decrypted = nodeCrypto.privateDecrypt(
      {
        key: privateKey,
        padding: nodeCrypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      Buffer.from(sealedB64, 'base64'),
    );

    expect(new Uint8Array(decrypted)).toEqual(masterKey);
  });

  it('rejects malformed SPKI DER and wrong seed length', () => {
    expect(() => rsaOaepSha256Encrypt(new Uint8Array([0x01, 0x02]), new Uint8Array(32), new Uint8Array(32))).toThrow();
    expect(() => rsaOaepSha256Encrypt(new Uint8Array(550), new Uint8Array(32), new Uint8Array(16))).toThrow();
  });
});
