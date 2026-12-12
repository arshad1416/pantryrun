/**
 * Pure-JS RFC 8017 RSAES-OAEP (SHA-256 / MGF1-SHA-256) encryption for SPKI PEM
 * public keys.
 *
 * Why this exists:
 *   `isomorphic-webcrypto`'s `webcrypto.subtle` is `undefined` on Android/iOS
 *   Hermes, which threw `Cannot read property 'importKey' of undefined` when
 *   sealing the family master key for voice-assistant account linking.
 *
 *   Public-key RSA-OAEP encryption only needs SHA-256, CSPRNG seed bytes, an
 *   ASN.1 SPKI parser, and `BigInt` modular exponentiation (with e = 65537),
 *   so this runs identically on Hermes and Node with zero native WebCrypto
 *   dependency and decrypts cleanly with Node's `crypto.privateDecrypt`
 *   (`RSA_PKCS1_OAEP_PADDING`, `oaepHash: 'sha256'`).
 */

// ─── Pure-JS SHA-256 (FIPS 180-4) ────────────────────────────────────────────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, h0, false);
  ov.setUint32(4, h1, false);
  ov.setUint32(8, h2, false);
  ov.setUint32(12, h3, false);
  ov.setUint32(16, h4, false);
  ov.setUint32(20, h5, false);
  ov.setUint32(24, h6, false);
  ov.setUint32(28, h7, false);
  return out;
}

// ─── Minimal ASN.1 DER Reader for SPKI RSA Public Keys ───────────────────────

interface DerNode {
  tag: number;
  start: number;
  end: number;
  next: number;
}

const MAX_SPKI_DER_BYTES = 8192;
const MAX_MODULUS_BYTES = 1024; // 8192-bit RSA upper bound
const MAX_EXPONENT_BYTES = 8;   // Prevent CPU DoS from malicious huge exponents

function readDerNode(bytes: Uint8Array, offset: number, limit: number = bytes.length): DerNode {
  if (offset < 0 || offset >= limit) throw new Error('Invalid SPKI DER: unexpected EOF');
  const tag = bytes[offset++];
  if (offset >= limit) throw new Error('Invalid SPKI DER: missing length');
  let len = bytes[offset++];
  if (len & 0x80) {
    const numBytes = len & 0x7f;
    // Cap at 3 bytes (<= 16 MiB) and use unsigned arithmetic to prevent 32-bit signed shift overflow
    if (numBytes === 0 || numBytes > 3 || offset + numBytes > limit) {
      throw new Error('Invalid SPKI DER: unsupported length encoding');
    }
    len = 0;
    for (let i = 0; i < numBytes; i++) {
      len = len * 256 + bytes[offset++];
    }
  }
  const end = offset + len;
  if (len < 0 || end < offset || end > limit) {
    throw new Error('Invalid SPKI DER: truncated element');
  }
  return { tag, start: offset, end, next: end };
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let n = 0n;
  for (let i = 0; i < bytes.length; i++) {
    n = (n << 8n) | BigInt(bytes[i]);
  }
  return n;
}

function bigIntToBytes(n: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let v = n;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export function parseRsaSpkiDer(der: Uint8Array): { n: bigint; e: bigint; modulusBytes: number } {
  if (!(der instanceof Uint8Array) || der.length === 0 || der.length > MAX_SPKI_DER_BYTES) {
    throw new Error('Invalid SPKI DER: empty or oversized key');
  }

  const outer = readDerNode(der, 0, der.length);
  if (outer.tag !== 0x30 || outer.next !== der.length) {
    throw new Error('Invalid SPKI DER: expected outer SEQUENCE');
  }

  // Skip AlgorithmIdentifier SEQUENCE
  const algId = readDerNode(der, outer.start, outer.end);
  if (algId.tag !== 0x30) throw new Error('Invalid SPKI DER: expected AlgorithmIdentifier');

  // Read subjectPublicKey BIT STRING (first byte is unused-bits count, must be 0)
  const bitStr = readDerNode(der, algId.next, outer.end);
  if (
    bitStr.tag !== 0x03 ||
    bitStr.end - bitStr.start < 2 ||
    der[bitStr.start] !== 0x00 ||
    bitStr.next !== outer.end
  ) {
    throw new Error('Invalid SPKI DER: expected subjectPublicKey BIT STRING');
  }

  const rsaSeq = readDerNode(der, bitStr.start + 1, bitStr.end);
  if (rsaSeq.tag !== 0x30 || rsaSeq.next !== bitStr.end) {
    throw new Error('Invalid SPKI DER: expected RSAPublicKey SEQUENCE');
  }

  const nNode = readDerNode(der, rsaSeq.start, rsaSeq.end);
  const eNode = readDerNode(der, nNode.next, rsaSeq.end);
  if (
    nNode.tag !== 0x02 ||
    eNode.tag !== 0x02 ||
    eNode.next !== rsaSeq.end ||
    nNode.end <= nNode.start ||
    eNode.end <= eNode.start
  ) {
    throw new Error('Invalid SPKI DER: expected INTEGER modulus and exponent');
  }

  // Reject negative ASN.1 two's-complement INTEGERs (high bit set on first byte)
  if ((der[nNode.start] & 0x80) !== 0 || (der[eNode.start] & 0x80) !== 0) {
    throw new Error('Invalid RSA public key: negative integer');
  }

  let nStart = nNode.start;
  while (nStart < nNode.end && der[nStart] === 0x00) nStart++;
  const nBytes = der.subarray(nStart, nNode.end);

  let eStart = eNode.start;
  while (eStart < eNode.end && der[eStart] === 0x00) eStart++;
  const eBytes = der.subarray(eStart, eNode.end);

  if (nBytes.length < 128 || nBytes.length > MAX_MODULUS_BYTES) {
    throw new Error('Invalid RSA public key: modulus size out of range');
  }
  if (eBytes.length === 0 || eBytes.length > MAX_EXPONENT_BYTES) {
    throw new Error('Invalid RSA public key: exponent size out of range');
  }

  const n = bytesToBigInt(nBytes);
  const e = bytesToBigInt(eBytes);
  if (e < 3n || (e & 1n) === 0n || e >= n) {
    throw new Error('Invalid RSA public key: invalid exponent');
  }

  return { n, e, modulusBytes: nBytes.length };
}

// ─── MGF1-SHA-256 & Modular Exponentiation ───────────────────────────────────

function mgf1Sha256(seed: Uint8Array, maskLen: number): Uint8Array {
  const out = new Uint8Array(maskLen);
  const input = new Uint8Array(seed.length + 4);
  input.set(seed);
  const counterView = new DataView(input.buffer, seed.length, 4);
  let offset = 0;
  for (let counter = 0; offset < maskLen; counter++) {
    counterView.setUint32(0, counter, false);
    const digest = sha256(input);
    const take = Math.min(32, maskLen - offset);
    out.set(digest.subarray(0, take), offset);
    offset += take;
  }
  return out;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

/**
 * Encrypt `message` using RFC 8017 RSAES-OAEP with SHA-256 / MGF1-SHA-256
 * (empty label) and a caller-supplied 32-byte CSPRNG `seed`.
 */
export function rsaOaepSha256Encrypt(
  spkiDer: Uint8Array,
  message: Uint8Array,
  seed: Uint8Array,
): Uint8Array {
  const { n, e, modulusBytes: k } = parseRsaSpkiDer(spkiDer);
  const hLen = 32;
  if (seed.length !== hLen) throw new Error('RSA-OAEP seed must be 32 bytes');
  if (message.length > k - 2 * hLen - 2) {
    throw new Error('Message too long for RSA-OAEP key');
  }

  const lHash = sha256(new Uint8Array(0));
  const psLen = k - message.length - 2 * hLen - 2;
  const db = new Uint8Array(k - hLen - 1);
  db.set(lHash, 0);
  db[hLen + psLen] = 0x01;
  db.set(message, hLen + psLen + 1);

  const dbMask = mgf1Sha256(seed, db.length);
  const maskedDB = new Uint8Array(db.length);
  for (let i = 0; i < db.length; i++) maskedDB[i] = db[i] ^ dbMask[i];

  const seedMask = mgf1Sha256(maskedDB, hLen);
  const maskedSeed = new Uint8Array(hLen);
  for (let i = 0; i < hLen; i++) maskedSeed[i] = seed[i] ^ seedMask[i];

  const em = new Uint8Array(k);
  em[0] = 0x00;
  em.set(maskedSeed, 1);
  em.set(maskedDB, 1 + hLen);

  const c = modPow(bytesToBigInt(em), e, n);
  return bigIntToBytes(c, k);
}
