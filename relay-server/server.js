/**
 * GroceryApp Relay Server — v2 with Identity + Rate Limiting
 *
 * Enhanced relay server with:
 *  - Device enrollment endpoint (POST /enroll)
 *  - Family invite signature verification
 *  - Rate limiting per device token (100 control messages/min, a separate
 *    larger budget for Yjs updates)
 *  - WebSocket authentication via relayToken
 *  - Configurable ports via environment variables
 *
 * Design:
 *  - REST endpoints: /health, /enroll, /stats
 *  - WebSocket endpoint: /ws with relayToken auth
 *  - Rate limiting uses in-memory counters with 1-minute windows
 *  - Invite verification validates Ed25519 signatures
 */

const http = require('http');
const { WebSocketServer } = require('ws');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ─── Blind RSA Token Issuer ──────────────────────────────────────────────────

const { UsedTokensStore } = require('./tokens/used-tokens-store');
const { collectBody } = require('./lib/collect-body');
const { validateAndSanitizeReport, createBetaErrorStore } = require('./lib/beta-error-log');
const { validateFeedback, validateDiagnostics, fingerprint } = require('./lib/reports');
const { createGithubReporter } = require('./lib/github-reports');
const { createFlowAggregator } = require('./lib/flow-aggregate');
const { handlePricesRequest, cleanPricesState } = require('./prices/prices-server');

// ─── Dedicated State Directory ──────────────────────────────────────────────
// When RELAY_DATA_DIR is set, ALL persisted relay state (relay-state.json,
// used-tokens.json, data/) lives under it instead of /app. This lets a Docker
// volume be mounted at that directory WITHOUT shadowing the application code
// (mounting a volume over /app would hide server.js and the container would
// stop booting). See docker-compose.yml: RELAY_DATA_DIR=/data + relay-data
// volume.
const RELAY_DATA_DIR = process.env.RELAY_DATA_DIR || null;
if (RELAY_DATA_DIR) {
  try {
    fs.mkdirSync(RELAY_DATA_DIR, { recursive: true });
  } catch (err) {
    console.error(`[state] Cannot create RELAY_DATA_DIR "${RELAY_DATA_DIR}": ${err.message}`);
  }
}

/**
 * Lazy-loaded BlindRSA suite instance and issuer private key.
 * Loaded asynchronously on first request to /relay/request-token.
 */
let _blindRsaSuite = null;
let _issuerPrivateKey = null;

const ISSUER_PRIVATE_KEY_PATH =
  process.env.ISSUER_PRIVATE_KEY_PATH || path.join(__dirname, 'keys', 'issuer-private-key.pem');
const ISSUER_PRIVATE_KEY_PEM = process.env.ISSUER_PRIVATE_KEY || null;

/** Per-device token rate limit: N tokens per hour */
const TOKEN_RATE_LIMIT = parseInt(process.env.TOKEN_RATE_LIMIT || '10', 10);
const TOKEN_RATE_WINDOW_MS = 3_600_000; // 1 hour

/**
 * Per-enrollment token issuance rate limiters.
 * Map<relayToken, { count: number, windowStart: number }>
 *
 * NOTE: In-memory only — resets on restart. This is intentional:
 * - The used-tokens store (checkAndMark) prevents replay of issued tokens.
 * - Restart is a deliberate admin action.
 * - Persistence would add complexity for marginal security gain.
 * See UsedTokensStore for the persisted counterpart.
 */
const tokenRateLimiters = new Map();

/**
 * Used tokens store for single-use enforcement at the pool level.
 * Shared with pool-server via handlePoolRequest pass-through.
 */
const usedTokensStore = new UsedTokensStore(
  RELAY_DATA_DIR ? { storeFile: path.join(RELAY_DATA_DIR, 'used-tokens.json') } : {}
);

/**
 * Parse a PEM-encoded key to DER bytes (ArrayBuffer).
 * Strips header/footer lines and base64-decodes.
 * @param {string} pem
 * @returns {ArrayBuffer}
 */
function pemToDer(pem) {
  const base64 = pem
    .replace(/-----BEGIN [\w ]+-----/g, '')
    .replace(/-----END [\w ]+-----/g, '')
    .replace(/\s/g, '');
  const binary = Buffer.from(base64, 'base64');
  const bytes = new Uint8Array(binary);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

/**
 * Load (or reload) the BlindRSA suite and issuer private key.
 */
async function ensureIssuerLoaded() {
  if (_blindRsaSuite && _issuerPrivateKey) return;

  const { BlindRSA, Params } = await import('@cloudflare/blindrsa-ts');

  // Create the suite using RSABSSA-SHA384-PSS-Randomized (RFC 9474 standard)
  const suite = new BlindRSA(Params.RSABSSA_SHA384_PSS_Randomized);

  // Load private key PEM
  let pemData = ISSUER_PRIVATE_KEY_PEM;
  if (!pemData) {
    pemData = fs.readFileSync(ISSUER_PRIVATE_KEY_PATH, 'utf-8');
  }

  // Parse PEM to DER (raw binary)
  const derBytes = pemToDer(pemData);
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    derBytes,
    { name: 'RSA-PSS', hash: 'SHA-384' },
    true,
    ['sign']
  );

  _blindRsaSuite = suite;
  _issuerPrivateKey = privateKey;
}

/**
 * Check the token issuance rate limit for one enrollment.
 * @param {string} relayToken - Server-minted enrollment token (audit H11: NOT
 *   the client-supplied deviceId, which any family member can claim).
 * @returns {boolean} true if allowed
 */
function checkTokenRateLimit(relayToken) {
  const now = Date.now();
  let limiter = tokenRateLimiters.get(relayToken);

  if (!limiter || now - limiter.windowStart > TOKEN_RATE_WINDOW_MS) {
    limiter = { count: 1, windowStart: now };
    tokenRateLimiters.set(relayToken, limiter);
    return true;
  }

  limiter.count++;
  if (limiter.count > TOKEN_RATE_LIMIT) {
    return false;
  }

  return true;
}

/**
 * Clean expired token rate limiters.
 */
function cleanTokenRateLimiters() {
  const now = Date.now();
  for (const [key, limiter] of tokenRateLimiters) {
    if (now - limiter.windowStart > TOKEN_RATE_WINDOW_MS * 2) {
      tokenRateLimiters.delete(key);
    }
  }
}

// ─── Configuration ───────────────────────────────────────────────────────────

const RELAY_PORT = parseInt(process.env.RELAY_PORT || process.env.PORT || '8080', 10);
const POOL_PORT = parseInt(process.env.POOL_PORT || RELAY_PORT.toString(), 10);
const API_PORT = parseInt(process.env.API_PORT || process.env.PORT || '8080', 10);
const WS_PORT = parseInt(process.env.WS_PORT || process.env.PORT || '8080', 10);
const MAX_CLIENTS_PER_FAMILY = parseInt(process.env.MAX_CLIENTS_PER_FAMILY || '50', 10);
const MAX_FAMILIES = parseInt(process.env.MAX_FAMILIES || '100', 10);
const MAX_DEVICES_PER_FAMILY = parseInt(process.env.MAX_DEVICES_PER_FAMILY || '20', 10);
const RATE_LIMIT_MESSAGES = parseInt(process.env.RATE_LIMIT_MESSAGES || '100', 10);
/**
 * Separate per-device budget for `update` frames. Updates are the payload the
 * relay exists to carry, and they arrive in legitimate bursts: a reconnecting
 * device drains its offline queue, answers peers' sync requests and publishes
 * a snapshot per list. Sharing the 100/min control budget with them dropped
 * everything past the 100th frame of a replay — silently, since the dropped
 * entries had already been deleted from the sender's disk.
 */
const RATE_LIMIT_UPDATES = parseInt(process.env.RATE_LIMIT_UPDATES || '1200', 10);
const RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
const TOKEN_TTL_MS = parseInt(process.env.TOKEN_TTL_MS || '2592000000', 10); // 30 days default

// ─── TLS ─────────────────────────────────────────────────────────────────────

const TLS_CERT_PATH = process.env.TLS_CERT;
const TLS_KEY_PATH = process.env.TLS_KEY;

// ─── State Persistence ──────────────────────────────────────────────────────────

/** File path for persisting relay state across restarts. */
const STATE_FILE =
  process.env.RELAY_STATE_FILE ||
  (RELAY_DATA_DIR ? path.join(RELAY_DATA_DIR, 'relay-state.json') : './relay-state.json');

// ─── Voice Assistant OAuth2 & Keys ──────────────────────────────────────────────

/**
 * Cloud voice-assistant integration (Alexa) is DISABLED by
 * default (opt in with ASSISTANT_INTEGRATION=true). Siri is unaffected
 * (fully on-device).
 *
 * KEY CUSTODY (the fix for the earlier zero-knowledge break):
 *   The relay holds ONLY the assistant RSA *public* key — never the private
 *   key. Clients seal the family key to that public key; only the deployed
 *   assistant webhook (Cloud Function / Lambda), which holds the private key
 *   in its own environment (ASSISTANT_PRIVATE_KEY), can decrypt it, and only
 *   transiently while answering a voice request.
 *
 *   The relay stores all ciphertext plus the sealed family-key blob, but with
 *   no private key it is cryptographically unable to read any of it. Generate
 *   the keypair out of band with `node assistant-keygen.js` and provision the
 *   public half here (ASSISTANT_PUBLIC_KEY or keys/assistant-public-key.pem),
 *   the private half to the webhook ONLY. Endpoints fail closed if the public
 *   key is not provisioned.
 *
 * UNSUPPORTED IN v1.31.0. No shipped client speaks this flow — the app's
 * `pairingCode` (src/setup/self-host.ts) is the unrelated signed-relay-address
 * concept, and nothing in the client calls /oauth/authorize or
 * /api/oauth/pair. The endpoints exist for an assistant webhook that is not
 * deployed. The account-linking hardening below (CSPRNG codes, constant-time
 * lookup, session TTL, per-IP and per-code budgets, redirect_uri allowlist) is
 * therefore defence for an opt-in deploy, not for the default one: leave
 * ASSISTANT_INTEGRATION unset in production. Turning it on additionally
 * requires ASSISTANT_REDIRECT_URIS or ALEXA_VENDOR_ID, since an
 * empty allowlist refuses every link attempt.
 *
 * LOCAL CLIENTS (Home Assistant, custom_components/pantryrun): instead of
 * the OAuth redirect dance, a client POSTs its own RSA public key to
 * /api/link/start and shows the user the pairing code. The app fetches
 * /api/assistant/public-key?code=… (which returns that client's key), seals
 * the family key to it and calls /api/oauth/pair as usual; the client polls
 * /api/link/claim with its claim secret for the token. Such a session is
 * invisible to /oauth/status and /oauth/token. No global key is needed.
 *
 * Operator knobs, all optional, all per minute unless noted:
 *   ASSISTANT_REDIRECT_URIS   comma-separated, exact match (generic clients)
 *   ALEXA_VENDOR_ID           comma-separated Amazon developer Vendor IDs;
 *                             each adds the three Alexa redirect URIs (below)
 *   OAUTH_SESSION_TTL_MS      600000  pairing-session lifetime
 *   OAUTH_AUTHORIZE_LIMIT     15      /oauth/authorize per source IP
 *   OAUTH_POLL_LIMIT          120     /oauth/status + /api/oauth/pair per IP
 *   OAUTH_MISS_LIMIT          10      unknown-code lookups per IP (guessing)
 *   OAUTH_PAIR_MAX_ATTEMPTS   5       submissions per pairing code
 *   OAUTH_MAX_SESSIONS        1000    live pairing sessions, process-wide
 * Raise the poll budget if several household members link at once from behind
 * one NAT; it bounds traffic, not guessing (OAUTH_MISS_LIMIT does that).
 */
const ASSISTANT_INTEGRATION = process.env.ASSISTANT_INTEGRATION === 'true';

// ─── Beta-only Sanitized Error Logging (opt-in; disabled by default) ─────────
const BETA_ERROR_LOGS = process.env.BETA_ERROR_LOGS === 'true';
const BETA_ERROR_LOG_TOKEN = process.env.BETA_ERROR_LOG_TOKEN || '';
const BETA_ERROR_RATE_LIMIT = parseInt(process.env.BETA_ERROR_RATE_LIMIT || '30', 10);
const betaErrorStore = createBetaErrorStore(100);

// ─── Tester Feedback & Diagnostics (opt-in; disabled by default) ────────────
// Accepted reports are validated here, then written to a private GitHub repo
// by lib/github-reports.js. The routes return 202 before any GitHub work, so a
// slow or unreachable tracker never delays the app.
const REPORTS_ENABLED = process.env.REPORTS_ENABLED === 'true';
const REPORTS_GITHUB_TOKEN = process.env.REPORTS_GITHUB_TOKEN || '';
const REPORTS_GITHUB_REPO = process.env.REPORTS_GITHUB_REPO || 'arshad1416/pantryrun-reports';
const REPORTS_FEEDBACK_LIMIT = parseInt(process.env.REPORTS_FEEDBACK_LIMIT || '5', 10);
const REPORTS_DIAGNOSTICS_LIMIT = parseInt(process.env.REPORTS_DIAGNOSTICS_LIMIT || '30', 10);
const FEEDBACK_BODY_LIMIT = Math.ceil(2.2 * 1024 * 1024);
const DIAGNOSTICS_BODY_LIMIT = 256 * 1024;

const reportsDataDir = path.join(
  RELAY_DATA_DIR ? path.join(RELAY_DATA_DIR, 'data') : path.join(__dirname, 'data'),
  'reports',
);

const githubReporter =
  REPORTS_ENABLED && REPORTS_GITHUB_TOKEN
    ? createGithubReporter({
        token: REPORTS_GITHUB_TOKEN,
        repo: REPORTS_GITHUB_REPO,
        dataDir: reportsDataDir,
      })
    : null;
if (REPORTS_ENABLED && !REPORTS_GITHUB_TOKEN) {
  console.warn(
    '[reports] REPORTS_GITHUB_TOKEN is not set; reports will be accepted but not stored.',
  );
}

// Flow events roll up on disk and become one "Flow report" issue each Monday
// at 09:00 UTC. The hourly check only sends while the weekly slot is due.
const flowAggregator = REPORTS_ENABLED
  ? createFlowAggregator({ dataDir: reportsDataDir, reporter: githubReporter })
  : null;

let onFlowEvents = () => {};
if (flowAggregator) {
  onFlowEvents = (events) => flowAggregator.record(events);
  const flowTimer = setInterval(() => {
    flowAggregator
      .check()
      .catch((err) => console.error(`[reports] flow check failed: ${err.message}`));
  }, 60 * 60 * 1000);
  if (typeof flowTimer.unref === 'function') flowTimer.unref();
}

const ASSISTANT_PUBLIC_KEY_PATH =
  process.env.ASSISTANT_PUBLIC_KEY_PATH || path.join(__dirname, 'keys', 'assistant-public-key.pem');

let assistantPublicKeyPem = null;

/**
 * Load the voice-assistant RSA PUBLIC key (SPKI PEM). The relay NEVER holds or
 * generates the private key. Returns the PEM string, or null if not
 * provisioned (callers must fail closed).
 */
function getAssistantPublicKey() {
  if (assistantPublicKeyPem) return assistantPublicKeyPem;
  if (process.env.ASSISTANT_PUBLIC_KEY) {
    assistantPublicKeyPem = process.env.ASSISTANT_PUBLIC_KEY;
    return assistantPublicKeyPem;
  }
  try {
    if (fs.existsSync(ASSISTANT_PUBLIC_KEY_PATH)) {
      assistantPublicKeyPem = fs.readFileSync(ASSISTANT_PUBLIC_KEY_PATH, 'utf-8');
      return assistantPublicKeyPem;
    }
  } catch (err) {
    console.error('[assistant-keys] Failed to read public key:', err.message);
  }
  return null;
}

/**
 * Map<accessToken, { familyId: string, encryptedMasterKey: string, expiresAt: number }>
 */
const oauthTokens = new Map();

/**
 * Map<pairingCode, { sessionId: string, redirectUri: string, state: string, scope: string, linked: boolean, familyId: string, encryptedMasterKey: string, authCode: string, createdAt: number, attempts: number }>
 */
const oauthSessions = new Map();

/**
 * Redirect URIs an assistant vendor is allowed to be sent back to, as an exact
 * match. Comma-separated in ASSISTANT_REDIRECT_URIS. Empty means "no client is
 * registered", which fails closed — /oauth/authorize rejects everything, the
 * same posture as /api/assistant/public-key returning 503 when no key has been
 * provisioned. Without this the relay stored whatever redirect_uri the query
 * string carried and later handed it back from /oauth/status with the
 * authorization code appended: a textbook open redirect that leaks the code.
 */
const ASSISTANT_REDIRECT_URIS = (process.env.ASSISTANT_REDIRECT_URIS || '')
  .split(',')
  .map((u) => u.trim())
  .filter(Boolean);

/**
 * Alexa account linking (Auth Code grant) sends redirect_uri =
 * https://<host>/api/skill/link/<VENDOR_ID>, where host is pitangui.amazon.com
 * (North America), layla.amazon.com (Europe) or alexa.amazon.co.jp (Japan)
 * depending on the user's Alexa region. Set ALEXA_VENDOR_ID (comma-separated;
 * the Vendor ID from the Amazon developer account settings) and all three are
 * allowed. Exact match; malformed ids are ignored.
 */
for (const id of (process.env.ALEXA_VENDOR_ID || '').split(',').map((v) => v.trim())) {
  if (!/^[A-Z0-9]{6,32}$/i.test(id)) continue;
  for (const host of ['pitangui.amazon.com', 'layla.amazon.com', 'alexa.amazon.co.jp']) {
    const uri = `https://${host}/api/skill/link/${id}`;
    if (!ASSISTANT_REDIRECT_URIS.includes(uri)) ASSISTANT_REDIRECT_URIS.push(uri);
  }
}

/**
 * How long an account-linking session stays usable. `createdAt` was already
 * written but never read, so sessions that never completed an exchange lived
 * for the life of the process and the guessable-code keyspace only ever grew.
 */
const OAUTH_SESSION_TTL_MS = parseInt(process.env.OAUTH_SESSION_TTL_MS || '600000', 10); // 10 min

/** Submissions a single pairing code tolerates before the session is destroyed. */
const OAUTH_PAIR_MAX_ATTEMPTS = parseInt(process.env.OAUTH_PAIR_MAX_ATTEMPTS || '5', 10);

/**
 * Per-IP /oauth/status polls per minute. The linking page polls every 1.5s
 * (~40/min), and a household behind one NAT can have two people linking at
 * once, so the budget is 3x one client rather than 1.5x — this limit exists to
 * bound total traffic, not to bound guessing (OAUTH_MISS_LIMIT does that), so
 * headroom here costs nothing.
 */
const OAUTH_POLL_LIMIT = parseInt(process.env.OAUTH_POLL_LIMIT || '120', 10);

/** Per-IP *misses* per minute across /oauth/status and /api/oauth/pair — the guessing budget. */
const OAUTH_MISS_LIMIT = parseInt(process.env.OAUTH_MISS_LIMIT || '10', 10);

/**
 * Per-IP GET /oauth/authorize per minute. This is the only unauthenticated
 * route that ALLOCATES server state (a pairing session), so it needs its own
 * budget: a human clicks "link account" once. Without it, the session map — and
 * therefore the constant-time scan in findPairingSession — grows at whatever
 * rate a single host can issue requests.
 */
const OAUTH_AUTHORIZE_LIMIT = parseInt(process.env.OAUTH_AUTHORIZE_LIMIT || '15', 10);

/**
 * Hard ceiling on live pairing sessions. The per-IP budget above bounds a
 * single host; this bounds a distributed one, and it is what keeps
 * findPairingSession's O(n) scan a bounded cost (~0.1 ms at this size) instead
 * of an attacker-controlled one. A family relay never has more than a handful
 * of concurrent link attempts, so 1000 is three orders of magnitude of slack.
 */
const OAUTH_MAX_SESSIONS = parseInt(process.env.OAUTH_MAX_SESSIONS || '1000', 10);

/**
 * Pairing-code alphabet: uppercase base32-ish with the characters that get
 * misread aloud or mistyped removed (0/O, 1/I/L, U). 30^8 ≈ 6.6e11 codes
 * against the old 10^6, which a single host could walk in minutes.
 */
const PAIRING_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const PAIRING_CODE_LENGTH = 8;

/**
 * A pairing code is a bearer credential — whoever holds it can complete the
 * account link — so it comes from the CSPRNG. Math.random() is a seeded,
 * observable PRNG: recovering its state from a couple of issued codes is a
 * published attack, and V8 makes no unpredictability claim at all.
 * crypto.randomInt is rejection-sampled, so no modulo bias across the
 * 30-character alphabet.
 */
function generatePairingCodeString() {
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
    code += PAIRING_ALPHABET[crypto.randomInt(PAIRING_ALPHABET.length)];
  }
  return code;
}

/**
 * Look up a pairing session in constant time with respect to the code.
 *
 * A plain `oauthSessions.get(code)` compares strings with an early-exit memcmp
 * inside a hash bucket, which leaks how much of a guess was correct. This scans
 * every live session with timingSafeEqual and no early return, so the work is a
 * function of the session count, not of how close the guess was.
 *
 * Length is not secret (the format is fixed and printed on the linking page),
 * so a wrong-length code short-circuits — and it has to, because
 * timingSafeEqual throws on mismatched lengths.
 *
 * Expired sessions are treated as absent and evicted here, so TTL is enforced
 * on the read path rather than waiting for the hourly sweep.
 *
 * ponytail: known ceiling — this is O(live sessions) per lookup where
 * `oauthSessions.get()` was O(1), which is only acceptable because
 * OAUTH_MAX_SESSIONS caps n. Measured, the scan costs ~0.1 ms at n=1000 and
 * ~2 ms at n=20000; without the cap and the /oauth/authorize budget an
 * unauthenticated caller would choose n. If the session count ever needs to be
 * large, drop back to Map.get plus an explicit createdAt check: at a 30^8
 * CSPRNG keyspace with a 10-misses/min budget, the timing channel this defends
 * against is theoretical and the amplification is not.
 *
 * @param {unknown} submitted - Untrusted pairing code from the request.
 * @returns {{ code: string, session: object } | null}
 */
function findPairingSession(submitted) {
  if (typeof submitted !== 'string' || Buffer.byteLength(submitted) !== PAIRING_CODE_LENGTH) {
    return null;
  }
  const submittedBuf = Buffer.from(submitted);
  const now = Date.now();
  let found = null;

  for (const [code, session] of oauthSessions) {
    if (Buffer.byteLength(code) !== PAIRING_CODE_LENGTH) continue;
    const match = crypto.timingSafeEqual(Buffer.from(code), submittedBuf);
    if (match) found = { code, session }; // no break — constant work per session
  }

  if (found && now - found.session.createdAt > OAUTH_SESSION_TTL_MS) {
    oauthSessions.delete(found.code);
    return null;
  }
  return found;
}

/**
 * Evict pairing sessions past their TTL. Called from the hourly sweep purely to
 * bound memory; findPairingSession is what makes expiry security-relevant.
 */
function cleanOauthSessions() {
  const now = Date.now();
  let removed = 0;
  for (const [code, session] of oauthSessions) {
    if (now - session.createdAt > OAUTH_SESSION_TTL_MS) {
      oauthSessions.delete(code);
      removed++;
    }
  }
  return removed;
}


/** Lifetime of an assistant / local-client access token. */
const ACCESS_TOKEN_TTL_S = 365 * 24 * 60 * 60;

/**
 * Mint a Bearer token for a linked pairing session. Shared by /oauth/token
 * and /api/link/claim so both store the same shape.
 */
function mintAccessToken(session) {
  const accessToken = crypto.randomBytes(32).toString('hex');
  const data = {
    familyId: session.familyId,
    encryptedMasterKey: session.encryptedMasterKey,
    expiresAt: Date.now() + ACCESS_TOKEN_TTL_S * 1000,
  };
  if (session.clientPublicKey) {
    data.client = 'local';
    data.name = session.clientName || '';
  }
  oauthTokens.set(accessToken, data);
  return accessToken;
}

/**
 * Validate an untrusted SPKI PEM for POST /api/link/start: RSA, 2048–4096 bits.
 * Returns the re-exported PEM, or null.
 */
function normalizeClientPublicKey(pem) {
  if (typeof pem !== 'string' || pem.length > 4096) return null;
  try {
    const key = crypto.createPublicKey(pem);
    if (key.asymmetricKeyType !== 'rsa') return null;
    const bits = key.asymmetricKeyDetails && key.asymmetricKeyDetails.modulusLength;
    if (!bits || bits < 2048 || bits > 4096) return null;
    return key.export({ type: 'spki', format: 'pem' });
  } catch {
    return null;
  }
}

/**
 * POST /family/delete-copy { evenIfShared } — an enrolled phone deletes the
 * stored copy of its family's lists. Phones that still sync would store a new
 * one, so while another phone still syncs this answers 409 until the caller
 * says evenIfShared. The caller's own sockets are closed; its enrollment stays,
 * because store prices need it, marked stoppedSync until it connects again.
 */
function handleDeleteCopy(req, res) {
  const reply = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  // Only the app calls this, never a web page.
  res.removeHeader('Access-Control-Allow-Origin');

  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  const enrollment = enrolledDevices.get(token);
  if (!enrollment || Date.now() > enrollment.expiresAt) return reply(403, { error: 'Invalid relay token' });
  if (!checkRateLimit(token)) return reply(429, { error: 'Too many requests' });

  collectBody(req, 1024).then((raw) => {
    if (raw === null) return reply(413, { error: 'Request body too large' });
    let evenIfShared;
    try {
      evenIfShared = JSON.parse(raw)?.evenIfShared === true;
    } catch {
      return reply(400, { error: 'Invalid JSON' });
    }

    const { familyId, deviceId } = enrollment;
    const family = [...(familyDeviceTokens.get(familyId) ?? [])].map((t) => enrolledDevices.get(t)).filter(Boolean);
    const shared = family.some(
      (device) => device.deviceId !== deviceId && !device.stoppedSync && Date.now() <= device.expiresAt,
    );
    if (shared && !evenIfShared) return reply(409, { error: 'Another phone still syncs with this family' });

    // Closed first, so nothing this phone already sent is stored after the delete.
    for (const [ws, info] of clientInfo) {
      if (info.familyId === familyId && info.deviceId === deviceId) {
        removeClient(ws);
        ws.close(1000, 'Copy deleted');
      }
    }
    let lists;
    try {
      lists = require('./encrypted-store').deleteFamily(familyId);
    } catch (err) {
      console.error(`[delete-copy] ${err.message}`);
      return reply(503, { error: 'Stored lists could not be deleted' });
    }
    for (const device of family) {
      if (device.deviceId === deviceId) device.stoppedSync = true;
    }
    if (!shared) {
      // Assistant links hold a sealed copy of the family key and would store new items.
      for (const [accessToken, data] of oauthTokens) {
        if (data.familyId === familyId) oauthTokens.delete(accessToken);
      }
      // So would a link that is approved but not collected yet.
      for (const [code, session] of oauthSessions) {
        if (session.familyId === familyId) oauthSessions.delete(code);
      }
    }
    persistState();
    console.log(`[delete-copy] Deleted ${lists} stored lists`);
    return reply(200, { deleted: true });
  });
}

/** Resolve `Authorization: Bearer <token>` to live token data, or null. */
function bearerTokenData(req) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const accessToken = authHeader.slice('Bearer '.length).trim();
  const data = oauthTokens.get(accessToken);
  if (!data || Date.now() > data.expiresAt) return null;
  return { accessToken, data };
}

// ─── Pool Server ────────────────────────────────────────────────────────────────

const { PoolStore } = require('./pool/store');
const { handlePoolRequest, setUsedTokensStore } = require('./pool/pool-server');
const { seedTestData } = require('./seed-pool');
const poolStore = new PoolStore();
// Fake pool prices are development/test data, served unauthenticated by
// GET /api/pool/prices — seed them only when explicitly asked to.
if (process.env.POOL_SEED_TEST_DATA === '1') seedTestData(poolStore);
// Wire the used-tokens store into the pool server
setUsedTokensStore(usedTokensStore);

/**
 * Serialize relay state to a plain object (JSON-compatible).
 */
function serializeState() {
  const enrolled = {};
  for (const [token, enrollment] of enrolledDevices) {
    enrolled[token] = enrollment;
  }

  const families = {};
  for (const [familyId, tokens] of familyDeviceTokens) {
    families[familyId] = Array.from(tokens);
  }

  const tokens = {};
  for (const [token, data] of oauthTokens) {
    tokens[token] = data;
  }

  const usedInvites = {};
  for (const [key, expiresAt] of usedInviteSignatures) {
    usedInvites[key] = expiresAt;
  }

  const founders = {};
  for (const [familyId, keys] of familyFounderKeys) {
    founders[familyId] = Array.from(keys);
  }

  return {
    enrolledDevices: enrolled,
    familyDeviceTokens: families,
    usedInviteSignatures: usedInvites,
    familyFounderKeys: founders,
    oauthTokens: tokens,
  };
}

/**
 * Deserialize and restore relay state from a plain object.
 */
function deserializeState(saved) {
  if (!saved) return;

  if (saved.enrolledDevices) {
    for (const [token, enrollment] of Object.entries(saved.enrolledDevices)) {
      // Only load non-expired tokens
      if (Date.now() <= enrollment.expiresAt) {
        enrolledDevices.set(token, enrollment);
        // Rebuild family device tracking
        if (!familyDeviceTokens.has(enrollment.familyId)) {
          familyDeviceTokens.set(enrollment.familyId, new Set());
        }
        familyDeviceTokens.get(enrollment.familyId).add(token);
      }
    }
  }

  if (saved.usedInviteSignatures) {
    if (Array.isArray(saved.usedInviteSignatures)) {
      // Legacy format: array of raw familyInviteToken JSON strings. Convert
      // to the canonical `${familyId}:${nonce}` key; entries without a nonce
      // cannot be replayed under the new scheme (nonce-less invites are now
      // rejected outright) so they are dropped.
      for (const raw of saved.usedInviteSignatures) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed.familyId && parsed.nonce) {
            usedInviteSignatures.set(
              `${parsed.familyId}:${parsed.nonce}`,
              parsed.expiresAt || Date.now(),
            );
          }
        } catch {
          // Malformed legacy entry — skip
        }
      }
    } else {
      for (const [key, expiresAt] of Object.entries(saved.usedInviteSignatures)) {
        usedInviteSignatures.set(key, expiresAt);
      }
    }
  }

  if (saved.familyFounderKeys) {
    for (const [familyId, keys] of Object.entries(saved.familyFounderKeys)) {
      familyFounderKeys.set(familyId, new Set(keys));
    }
  }

  if (saved.oauthTokens) {
    for (const [token, data] of Object.entries(saved.oauthTokens)) {
      if (Date.now() <= data.expiresAt) {
        oauthTokens.set(token, data);
      }
    }
  }
}

let _saveTimeout = null;

/**
 * Write the state file atomically: temp file, fsync, rename. A crash or full
 * disk mid-write used to leave a truncated relay-state.json, which the next
 * boot failed to parse and replaced with empty state — logging every device
 * out of every family at once.
 */
function writeStateFile() {
  const tmp = `${STATE_FILE}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, JSON.stringify(serializeState(), null, 2));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, STATE_FILE);
}

/**
 * Debounced save of relay state to disk.
 * Writes at most once per 500ms to avoid hammering the filesystem.
 */
function persistState() {
  if (_saveTimeout) clearTimeout(_saveTimeout);
  _saveTimeout = setTimeout(() => {
    _saveTimeout = null;
    try {
      writeStateFile();
    } catch (err) {
      console.warn(`[persist] Failed to save state: ${err.message}`);
    }
  }, 500);
}

/**
 * Load relay state from disk on startup.
 */
function loadStateFromDisk() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const saved = JSON.parse(raw);
      deserializeState(saved);
      console.log(`[persist] Loaded state: ${enrolledDevices.size} enrollments, ${usedInviteSignatures.size} used invites`);
    }
  } catch (err) {
    // Starting fresh means the next persistState() overwrites this file, so
    // keep the unreadable original for the operator first.
    let keptAt = `${STATE_FILE}.corrupt-${Date.now()}`;
    try {
      fs.copyFileSync(STATE_FILE, keptAt);
    } catch (copyErr) {
      keptAt = `(could not copy aside: ${copyErr.message})`;
    }
    console.error(`[persist] Failed to load state: ${err.message}. Original kept at ${keptAt}. Starting fresh.`);
  }
}

// ─── State ───────────────────────────────────────────────────────────────────

/**
 * Map<familyId, Set<WebSocket>>
 */
const familyRooms = new Map();

/**
 * Map<WebSocket, { familyId: string, deviceId: string, relayToken: string }>
 */
const clientInfo = new Map();

/**
 * Map<deviceId, WebSocket>
 */
const deviceSockets = new Map();

/**
 * Map<relayToken, { deviceId: string, familyId: string, enrolledAt: number }>
 * Enrolled devices that have completed POST /enroll.
 */
const enrolledDevices = new Map();

/**
 * Map<relayToken, { count: number, windowStart: number }>
 * Rate limiting counters keyed by relay token.
 */
const rateLimiters = new Map();

/**
 * Map<familyId, Set<string>> — relay tokens per family for enforcement.
 */
const familyDeviceTokens = new Map();

/**
 * Map<inviteKey, expiresAt> — used invite nonces (replay protection).
 * Keyed on `${familyId}:${nonce}` — canonical fields from the SIGNED payload —
 * rather than the raw familyInviteToken string, so re-serializing the JSON
 * (reordered keys, whitespace) cannot bypass one-time-use enforcement.
 * Entries carry the invite's expiresAt so the hourly sweep can evict them
 * once the invite could no longer be accepted anyway; memory stays bounded.
 */
const usedInviteSignatures = new Map();

/**
 * Map<familyId, Set<signerKey>> — family membership registry of Ed25519
 * signing keys authorized to issue invites for a family.
 *
 * The invite signature used to be verified against the signer key EMBEDDED IN
 * THE INVITE ITSELF (deviceId), so anyone could mint a keypair, pick any
 * familyId, self-sign, and enroll. The registry closes that: the first
 * enrollment for a previously-unseen familyId records the inviter's signing
 * key as the founding member; every later enrollment for that familyId
 * requires the invite's signer to be a key already recorded for it.
 *
 * Joiners are registered too: /enroll accepts the joiner's own Ed25519
 * signing key (`signingKey`) with a proof of possession (`signingProof`, a
 * signature over enrollmentProofMessage). The relay cannot derive it from the
 * X25519 deviceToken, so without this only the founding device could ever
 * issue an invite this relay accepted. The key is recorded only after the
 * enrollment itself passed every invite check, so it adds no way in that a
 * valid invite did not already grant.
 */
const familyFounderKeys = new Map();

/**
 * What a joiner signs with its own Ed25519 key at /enroll to prove it holds
 * the key it asks to register. Bound to the invite's family and nonce (single
 * use) and to the enrolling deviceToken, so a proof cannot be replayed into
 * another enrollment. Must match the client's enrollmentProofMessage
 * (src/identity/family.ts).
 */
function enrollmentProofMessage(familyId, nonce, deviceToken) {
  return `pantryrun-enroll-v1:${familyId}:${nonce}:${deviceToken}`;
}

// ─── Ed25519 Signature Verification ──────────────────────────────────────────

/**
 * Verify an Ed25519 signature using tweetnacl (pure JS, zero native deps).
 *
 * tweetnacl takes raw 32-byte Ed25519 public keys (no DER/SPKI wrapping),
 * matching libsodium's crypto_sign_verify_detached format used by the client.
 *
 * @param {string} message - The original message that was signed.
 * @param {string} signature - Base64-encoded signature.
 * @param {string} publicKey - Base64-encoded Ed25519 public key (raw 32 bytes).
 * @returns {boolean} Whether the signature is valid.
 */
function verifyEd25519Signature(message, signature, publicKey) {
  try {
    const nacl = require('tweetnacl');
    const msgBytes = new TextEncoder().encode(message);
    const sigBytes = Buffer.from(signature, 'base64');
    const keyBytes = Buffer.from(publicKey, 'base64');
    return nacl.sign.detached.verify(msgBytes, sigBytes, keyBytes);
  } catch (err) {
    console.warn(`[crypto] Signature verification error: ${err.message}`);
    return false;
  }
}

// ─── Shared Cleanup ──────────────────────────────────────────────────────────

/**
 * Remove a client from all internal state.
 */
function removeClient(ws) {
  if (ws._pingInterval) {
    clearInterval(ws._pingInterval);
    ws._pingInterval = null;
  }

  const info = clientInfo.get(ws);
  if (info) {
    const room = familyRooms.get(info.familyId);
    if (room) {
      room.delete(ws);
      if (room.size === 0) {
        familyRooms.delete(info.familyId);
      }
    }

    const currentSocket = deviceSockets.get(info.deviceId);
    if (currentSocket === ws) {
      deviceSockets.delete(info.deviceId);
    }

    clientInfo.delete(ws);
  }
}

// ─── Rate Limiting ───────────────────────────────────────────────────────────

/**
 * Check whether a key has exceeded its rate limit in the current 1-minute
 * window. Returns true if the request should be allowed.
 *
 * The key is a relay token for WebSocket traffic and a namespaced source-IP
 * string (`enroll:<ip>`, `oauth-status:<ip>`, `oauth-miss:<ip>`) for the
 * unauthenticated HTTP endpoints, which have no token to key on. One limiter,
 * one sweep, one map — the namespace prefix keeps the two keyspaces from
 * colliding.
 *
 * @param {string} key
 * @param {number} [limit] - Requests allowed per window; defaults to the
 *   WebSocket message budget.
 */
function checkRateLimit(key, limit = RATE_LIMIT_MESSAGES) {
  const now = Date.now();
  let limiter = rateLimiters.get(key);

  if (!limiter || now - limiter.windowStart > RATE_LIMIT_WINDOW_MS) {
    // Start a new window
    limiter = { count: 1, windowStart: now };
    rateLimiters.set(key, limiter);
    return true;
  }

  limiter.count++;
  if (limiter.count > limit) {
    return false; // Rate limited
  }

  return true;
}

/**
 * Source IP to rate-limit on.
 *
 * The relay is documented as running behind a reverse proxy for TLS, where
 * req.socket.remoteAddress is the proxy for every client — keying on it there
 * would turn a per-IP budget into a global one and lock out whole families.
 * But X-Forwarded-For is caller-controlled, so honouring it on a directly
 * exposed relay makes the limiter decorative: an attacker just varies the
 * header. Hence the explicit TRUST_PROXY opt-in, which the operator sets only
 * when something in front is actually rewriting the header.
 *
 * Both halves have to be true — TRUST_PROXY=true here AND the proxy actually
 * setting X-Forwarded-For. Get one without the other and every per-IP budget
 * silently degrades to a single relay-wide budget, which is worse than no
 * limiter because it locks out real families. The warnings below shout rather
 * than letting it fail quietly — there are three ways to get here and the
 * nastiest one (both halves false) used to be silent, because "no header and
 * no TRUST_PROXY" looks like agreement while actually being the recommended
 * nginx block in docs/self-host-security.md, which sets X-Forwarded-Proto and
 * not X-Forwarded-For.
 */
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';

/**
 * How many trailing X-Forwarded-For entries this operator's own infrastructure
 * appends. 1 is the single-nginx case; a CDN in front of nginx makes it 2. The
 * key is taken from position `length - HOPS`, so with the default the rightmost
 * (proxy-written) entry wins and forged leading entries are ignored.
 *
 * A header with FEWER entries than HOPS was not written by the expected chain,
 * so it is discarded entirely rather than clamped to index 0 — clamping would
 * hand a caller sending a single forged entry the key it asked for, which is
 * precisely the bypass the rightmost rule exists to close.
 */
const TRUSTED_PROXY_HOPS = Math.max(parseInt(process.env.TRUSTED_PROXY_HOPS, 10) || 1, 1);

if (!TRUST_PROXY) {
  // docs/self-host-security.md requires a reverse proxy in front of the relay,
  // so an unset TRUST_PROXY is always wrong in a real deployment: every per-IP
  // budget is keyed on the proxy's address and collapses into one relay-wide
  // budget, which one host can exhaust to deny /enroll to every family. Warned
  // at boot because the per-request check below can only spot it when the proxy
  // is on the same host or the same Docker network.
  console.warn(
    '[rate-limit] TRUST_PROXY is not set. If this relay is behind a reverse proxy (docs/self-host-security.md requires one), every per-IP rate-limit budget is keyed on the proxy address and collapses to a single relay-wide budget. Set TRUST_PROXY=true and have the proxy append X-Forwarded-For.'
  );
}

/** Addresses that can only be a proxy or sidecar, never a real internet peer. */
function isPrivateAddr(key) {
  return (
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(key) ||
    key === '0:0:0:0' || // ::1 and :: after /64 bucketing
    /^f[cd]/i.test(key) // fc00::/7 unique-local
  );
}

let proxyMismatchWarned = false;
function warnProxyMismatch(hasForwarded, peerKey) {
  if (proxyMismatchWarned) return;
  let message;
  if (TRUST_PROXY && !hasForwarded) {
    message =
      '[rate-limit] TRUST_PROXY=true but no X-Forwarded-For header arrived. Every per-IP budget is collapsing to one relay-wide budget. Add `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` to the proxy, or unset TRUST_PROXY.';
  } else if (!TRUST_PROXY && hasForwarded) {
    message =
      '[rate-limit] X-Forwarded-For is present but TRUST_PROXY is not set, so per-IP budgets are keyed on the proxy address and collapsing to one relay-wide budget. Set TRUST_PROXY=true if this relay really is behind a proxy you control.';
  } else if (!TRUST_PROXY && !hasForwarded && isPrivateAddr(peerKey)) {
    // The silent case: nothing disagrees, but the peer is a loopback/private
    // address, so something in front is terminating the connection and no
    // X-Forwarded-For is reaching us. Every client shares the key `peerKey`.
    message = `[rate-limit] Requests are arriving from ${peerKey} with no X-Forwarded-For, so every client shares one rate-limit budget and one host can lock out the whole relay. Set TRUST_PROXY=true and add \`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\` to the proxy in front.`;
  } else {
    return;
  }
  proxyMismatchWarned = true;
  console.warn(message);
}

/**
 * Collapse an address to the unit a rate limit should actually be keyed on.
 *
 * IPv4 is used as-is. IPv6 is bucketed to its /64: a residential or cloud
 * customer is routinely delegated a whole /64 (or shorter), so keying on the
 * full /128 would hand one attacker 2^64 distinct limiter keys and make every
 * per-IP budget on this server decorative. /64 is the smallest block an
 * operator is guaranteed not to be sharing with a stranger.
 *
 * Hextets are normalised (leading zeros stripped, `::` expanded) so that the
 * same address written two ways cannot buy two buckets.
 */
function ipKey(addr) {
  if (!addr.includes(':')) return addr; // IPv4

  const bare = addr.split('%')[0]; // drop any zone index (fe80::1%eth0)
  const mapped = bare.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) return mapped[1]; // IPv4-mapped IPv6 — an IPv4 host

  const [head, tail] = bare.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  const parts =
    tail === undefined
      ? headParts
      : [
          ...headParts,
          ...Array(Math.max(8 - headParts.length - tailParts.length, 0)).fill('0'),
          ...tailParts,
        ];

  return parts
    .slice(0, 4)
    .map((h) => (/^[0-9a-f]{1,4}$/i.test(h) ? parseInt(h, 16).toString(16) : h))
    .join(':');
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (TRUST_PROXY && forwarded) {
    warnProxyMismatch(true, null);
    // RIGHTMOST entry, not leftmost. The recommended nginx line
    // (`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`) and
    // Caddy's default both APPEND the real peer to whatever the client sent,
    // so the leftmost entry is caller-controlled — taking it would let anyone
    // mint a fresh limiter bucket per request with a forged header and bypass
    // every budget on this server. The rightmost entry is the only one the
    // trusted proxy wrote. A proxy that overwrites instead of appending emits
    // a single entry, where rightmost and leftmost coincide, so this is
    // correct for both styles. TRUSTED_PROXY_HOPS moves the pick left by one
    // per extra proxy the operator declares (CDN in front of nginx).
    const hops = forwarded.split(',');
    if (hops.length >= TRUSTED_PROXY_HOPS) {
      return ipKey(hops[hops.length - TRUSTED_PROXY_HOPS].trim());
    }
    // Too few entries to have come through the declared chain — fail closed on
    // the real peer rather than trusting a caller-supplied entry.
  }
  const peerKey = ipKey(req.socket.remoteAddress || 'unknown');
  warnProxyMismatch(Boolean(forwarded), peerKey);
  return peerKey;
}

/**
 * Enrollment attempts per source IP per minute. Sized for a household behind
 * one NAT re-enrolling several devices, not for a single device: enrollment is
 * a once-per-device event, so anything sustained is a flood. Each attempt costs
 * a tweetnacl Ed25519 verify on a 0.5-CPU container (audit L1).
 */
const ENROLL_RATE_LIMIT = parseInt(process.env.ENROLL_RATE_LIMIT || '20', 10);

/**
 * Reject with 429 unless the caller is within its per-IP budget for `bucket`.
 * @returns {boolean} true if the request was rejected (response already sent).
 */
function rejectIfRateLimited(req, res, bucket, limit) {
  if (checkRateLimit(`${bucket}:${clientIp(req)}`, limit)) return false;
  res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
  res.end(JSON.stringify({ error: 'Rate limit exceeded. Try again in a minute.' }));
  return true;
}

/**
 * Reset rate limiters periodically to prevent memory leaks.
 */
function cleanRateLimiters() {
  const now = Date.now();
  for (const [token, limiter] of rateLimiters) {
    if (now - limiter.windowStart > RATE_LIMIT_WINDOW_MS * 2) {
      rateLimiters.delete(token);
    }
  }
}

// Clean rate limiters every 5 minutes
setInterval(cleanRateLimiters, 5 * 60_000);
setInterval(() => cleanPricesState(), 5 * 60_000);

// ─── HTTP Server ─────────────────────────────────────────────────────────────

// ─── HTTP / HTTPS Server ──────────────────────────────────────────────────────
// If TLS_CERT and TLS_KEY env vars are set, create HTTPS server.
// Otherwise, create plain HTTP (expected to run behind reverse proxy for TLS).

const https = require('https');

function createServer(requestListener) {
  if (TLS_CERT_PATH && TLS_KEY_PATH) {
    try {
      const tlsOptions = {
        cert: fs.readFileSync(TLS_CERT_PATH),
        key: fs.readFileSync(TLS_KEY_PATH),
      };
      console.log('[tls] Using TLS certificates — server will use HTTPS/WSS');
      return https.createServer(tlsOptions, requestListener);
    } catch (err) {
      console.warn(`[tls] Failed to load TLS certs: ${err.message}. Falling back to HTTP.`);
    }
  }
  return http.createServer(requestListener);
}

const server = createServer((req, res) => {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // Health check.
  //
  // Liveness stays unauthenticated — the Dockerfile HEALTHCHECK, the compose
  // healthcheck and the client's testRelayConnection() all just need a 200 —
  // but the aggregate counters that used to ship with it are the same class of
  // operational data /stats was hardened to withhold (audit H4's tail), and
  // the server-wide Access-Control-Allow-Origin: * made them readable by any
  // web page a family member visited. They now require an enrolled device's
  // relayToken, exactly like /stats.
  if (req.url === '/health' && req.method === 'GET') {
    const healthAuth = req.headers['authorization'];

    if (!healthAuth) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', version: '2.0' }));
      return;
    }

    // No cross-origin reads of operational data
    res.removeHeader('Access-Control-Allow-Origin');

    if (!healthAuth.startsWith('Bearer ')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid Authorization header. Expected: Bearer <relayToken>' }));
      return;
    }

    const healthToken = healthAuth.slice('Bearer '.length).trim();
    const healthEnrollment = enrolledDevices.get(healthToken);
    if (!healthEnrollment || Date.now() > healthEnrollment.expiresAt) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid relay token' }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      uptime: process.uptime(),
      families: familyRooms.size,
      clients: clientInfo.size,
      enrolledDevices: enrolledDevices.size,
      version: '2.0',
    }));
    return;
  }

  // GET /relay/public-key — unauthenticated, returns issuer's public key PEM
  if (req.url === '/relay/public-key' && req.method === 'GET') {
    try {
      const publicKeyPath = process.env.ISSUER_PUBLIC_KEY_PATH ||
        path.join(__dirname, 'keys', 'issuer-public-key.pem');
      const publicKeyPem = process.env.ISSUER_PUBLIC_KEY ||
        fs.readFileSync(publicKeyPath, 'utf-8');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(publicKeyPem);
    } catch (err) {
      console.warn('[public-key] Failed to load public key:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Issuer public key not configured' }));
    }
    return;
  }

  // POST /relay/request-token — authenticated, requires relayToken
  if (req.url === '/relay/request-token' && req.method === 'POST') {
    handleTokenRequest(req, res);
    return;
  }

  // Device enrollment
  if (req.url === '/enroll' && req.method === 'POST') {
    // Checked before the body is read, so a flood costs neither the buffering
    // nor the Ed25519 verify (audit L1).
    if (rejectIfRateLimited(req, res, 'enroll', ENROLL_RATE_LIMIT)) return;

    collectBody(req, 4096).then((body) => {
      // Streaming cap exceeded (connection already destroyed) or read error
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Request body too large (max 4096 bytes)' }));
        return;
      }

      try {
        const data = JSON.parse(body);
        const { deviceToken, familyInviteToken, signingKey, signingProof } = data;

        if (!deviceToken || !familyInviteToken) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'deviceToken and familyInviteToken are required',
          }));
          return;
        }

        // Parse the family invite token
        let invite;
        try {
          invite = JSON.parse(familyInviteToken);
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid familyInviteToken format' }));
          return;
        }

        const { familyId, deviceId: inviterDeviceId, expiresAt, nonce, signature } = invite;

        if (!familyId || !inviterDeviceId || !expiresAt || !signature) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid invite token structure' }));
          return;
        }

        // Require the per-invite nonce. The client has always minted one
        // (family.ts mints 16 random bytes into the signed payload), and the
        // nonce is what one-time-use enforcement is keyed on — accepting a
        // nonce-less invite would reopen the re-serialization replay bypass.
        if (!nonce || typeof nonce !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invite token is missing the required nonce' }));
          return;
        }

        // Check expiry
        if (Date.now() > expiresAt) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invite token has expired' }));
          return;
        }

        // Verify invite signature using Ed25519.
        // The payload must match the client's serializeTokenPayload exactly,
        // including the nonce field (added for one-time-use enforcement).
        const invitePayload = JSON.stringify({
          familyId,
          deviceId: inviterDeviceId,
          expiresAt,
          nonce,
        });

        const signatureValid = verifyEd25519Signature(
          invitePayload,
          signature,
          inviterDeviceId,
        );

        if (!signatureValid) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid invite signature' }));
          return;
        }

        // Membership registry: a valid signature only proves the invite was
        // signed by the key embedded in it — it says nothing about whether
        // that key belongs to this family. For a family the relay has seen
        // before, the signer must already be a registered signing key;
        // otherwise anyone could self-sign an invite into any familyId.
        // A previously-unseen familyId is founded by this enrollment and the
        // inviter's signing key is recorded below as the founding member.
        const registeredSigners = familyFounderKeys.get(familyId);
        if (registeredSigners && !registeredSigners.has(inviterDeviceId)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invite signer is not a registered member of this family' }));
          return;
        }

        // Optional: the joiner's own signing key, so it can invite others later.
        // Sent with a proof of possession; a key without a valid proof is
        // refused rather than silently ignored, so a broken client notices.
        if (signingKey !== undefined || signingProof !== undefined) {
          if (typeof signingKey !== 'string' || typeof signingProof !== 'string' ||
              !verifyEd25519Signature(enrollmentProofMessage(familyId, nonce, deviceToken), signingProof, signingKey)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid signing key proof' }));
            return;
          }
        }

        // Replay protection: keyed on the signed per-invite nonce (scoped to
        // the familyId), NOT the raw familyInviteToken string — re-serializing
        // the same JSON (reordered keys, whitespace) must not mint a fresh
        // usable invite.
        const inviteReplayKey = `${familyId}:${nonce}`;
        if (usedInviteSignatures.has(inviteReplayKey)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invite token has already been used' }));
          return;
        }

        // Check family limits against enrollments (familyDeviceTokens), not
        // familyRooms — the latter is only populated by the WebSocket path,
        // so counting it let enrollments grow without bound. Joining an
        // already-enrolled family is allowed even at capacity; only founding
        // a NEW family counts against MAX_FAMILIES.
        if (!familyDeviceTokens.has(familyId) && familyDeviceTokens.size >= MAX_FAMILIES) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Server at maximum family capacity' }));
          return;
        }

        // Check devices per family limit
        const familyTokens = familyDeviceTokens.get(familyId);
        if (familyTokens && familyTokens.size >= MAX_DEVICES_PER_FAMILY) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Family at maximum device capacity' }));
          return;
        }

        // Mark invite as used (replay protection). Keep the entry until the
        // invite's own expiry passes; the hourly sweep evicts it after that.
        usedInviteSignatures.set(inviteReplayKey, expiresAt);

        // Record the founding signer for a previously-unseen familyId, and
        // register the joiner's proven signing key as a member who may invite.
        if (!familyFounderKeys.has(familyId)) {
          familyFounderKeys.set(familyId, new Set([inviterDeviceId]));
        }
        if (signingKey) {
          familyFounderKeys.get(familyId).add(signingKey);
        }

        // Generate a relay token (opaque routing token)
        const relayToken = crypto.randomBytes(32).toString('hex');

        // Store enrollment with TTL
        const now = Date.now();
        enrolledDevices.set(relayToken, {
          deviceId: deviceToken,
          familyId,
          enrolledAt: now,
          expiresAt: now + TOKEN_TTL_MS,
        });

        // Track family device count
        if (!familyDeviceTokens.has(familyId)) {
          familyDeviceTokens.set(familyId, new Set());
        }
        familyDeviceTokens.get(familyId).add(relayToken);

        persistState();

        console.log(`[enroll] Device "${deviceToken.slice(0, 12)}..." enrolled in family "${familyId}"`);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          relayToken,
          familyId,
        }));
      } catch (err) {
        console.warn(`[enroll] Error: ${err.message}`);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
    });
    return;
  }

  // Delete the family's stored (encrypted) lists, on request from its phone.
  if (req.url === '/family/delete-copy' && req.method === 'POST') {
    handleDeleteCopy(req, res);
    return;
  }

  // Stats page — authenticated, aggregate counters only.
  // Previously this endpoint was unauthenticated and returned every active
  // familyId plus a 12-char prefix of each connected device id (a stable
  // fingerprint), readable by any web page thanks to the server-wide
  // Access-Control-Allow-Origin: *. It now requires an enrolled device's
  // relayToken (the same fail-closed mechanism as POST /relay/request-token),
  // returns no per-family data at all, and suppresses the wildcard CORS
  // header on the response.
  if (req.url === '/stats' && req.method === 'GET') {
    // No cross-origin reads of operational data
    res.removeHeader('Access-Control-Allow-Origin');

    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing or invalid Authorization header. Expected: Bearer <relayToken>' }));
      return;
    }

    const statsToken = authHeader.slice('Bearer '.length).trim();
    const statsEnrollment = enrolledDevices.get(statsToken);
    if (!statsEnrollment || Date.now() > statsEnrollment.expiresAt) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid relay token' }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      uptime: process.uptime(),
      totalFamilies: familyDeviceTokens.size,
      totalClients: clientInfo.size,
      totalEnrolled: enrolledDevices.size,
      rateLimiters: rateLimiters.size,
      config: {
        maxFamilies: MAX_FAMILIES,
        maxDevicesPerFamily: MAX_DEVICES_PER_FAMILY,
        maxClientsPerFamily: MAX_CLIENTS_PER_FAMILY,
        rateLimitMessagesPerMin: RATE_LIMIT_MESSAGES,
        rateLimitUpdatesPerMin: RATE_LIMIT_UPDATES,
        tokenTtlDays: Math.round(TOKEN_TTL_MS / 86400000),
      },
    }));
    return;
  }

  // Pool endpoints (unauthenticated, identity-free) — only when sharing port
  if (POOL_PORT === RELAY_PORT && req.url.startsWith('/api/pool/')) {
    return handlePoolRequest(req, res, poolStore);
  }

  // POST /api/extract/flyer — authenticated flyer price extraction
  if (req.url === '/api/extract/flyer' && req.method === 'POST') {
    const { handleExtractRequest } = require('./extract/extract-server');
    return handleExtractRequest(req, res, enrolledDevices);
  }

  // GET /api/prices/{deals,shelf}?fsa= — live prices from the operator's
  // scraper, read server-side from Turso (fails closed without TURSO_* env).
  if (req.url.startsWith('/api/prices/')) {
    return handlePricesRequest(req, res, enrolledDevices);
  }

  // Opt-in Beta-only sanitized error logging routes (off by default).
  if (!BETA_ERROR_LOGS && req.url.startsWith('/api/beta/')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Beta error logging is disabled on this relay' }));
    return;
  }

  if (req.url === '/api/beta/error' && req.method === 'POST') {
    res.removeHeader('Access-Control-Allow-Origin');
    if (rejectIfRateLimited(req, res, 'beta-error', BETA_ERROR_RATE_LIMIT)) return;
    collectBody(req, 4096).then((body) => {
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid beta error report' }));
        return;
      }
      const entry = validateAndSanitizeReport(parsed);
      if (!entry) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid beta error report' }));
        return;
      }
      const stored = betaErrorStore.add(entry);
      console.error('[beta-error]', JSON.stringify(stored));
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }

  const reqPath = req.url.split('?')[0];
  if (reqPath === '/api/beta/errors' && req.method === 'GET') {
    res.removeHeader('Access-Control-Allow-Origin');
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing or invalid Authorization header' }));
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    let authorized = false;

    if (BETA_ERROR_LOG_TOKEN) {
      const providedBuf = Buffer.from(token, 'utf8');
      const expectedBuf = Buffer.from(BETA_ERROR_LOG_TOKEN, 'utf8');
      if (
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf)
      ) {
        authorized = true;
      }
    }

    if (!authorized) {
      const enrollment = enrolledDevices.get(token);
      if (enrollment && Date.now() <= enrollment.expiresAt) {
        authorized = true;
      }
    }

    if (!authorized) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid authorization token' }));
      return;
    }

    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const limitParam = Number.parseInt(reqUrl.searchParams.get('limit') || '50', 10);
    const errors = betaErrorStore.list(Number.isFinite(limitParam) ? limitParam : 50);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      count: errors.length,
      totalStored: betaErrorStore.size(),
      errors,
    }));
    return;
  }

  // Tester feedback and diagnostics routes (off by default).
  if (
    !REPORTS_ENABLED &&
    (req.url === '/api/feedback' || req.url === '/api/diagnostics')
  ) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Tester reports are disabled on this relay' }));
    return;
  }

  if (req.url === '/api/feedback' && req.method === 'POST') {
    res.removeHeader('Access-Control-Allow-Origin');
    if (rejectIfRateLimited(req, res, 'reports-feedback', REPORTS_FEEDBACK_LIMIT)) return;
    collectBody(req, FEEDBACK_BODY_LIMIT).then((body) => {
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid feedback report' }));
        return;
      }
      const feedback = validateFeedback(parsed);
      if (!feedback) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid feedback report' }));
        return;
      }
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      if (githubReporter) githubReporter.reportFeedback(feedback).catch(() => {});
    });
    return;
  }

  if (req.url === '/api/diagnostics' && req.method === 'POST') {
    res.removeHeader('Access-Control-Allow-Origin');
    if (rejectIfRateLimited(req, res, 'reports-diagnostics', REPORTS_DIAGNOSTICS_LIMIT)) return;
    collectBody(req, DIAGNOSTICS_BODY_LIMIT).then((body) => {
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid diagnostics report' }));
        return;
      }
      const events = validateDiagnostics(parsed);
      if (!events) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid diagnostics report' }));
        return;
      }
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));

      const flowEvents = [];
      for (const event of events) {
        if (event.type === 'flow') {
          flowEvents.push(event);
        } else if (githubReporter) {
          githubReporter.reportGrouped(event, fingerprint(event)).catch(() => {});
        }
      }
      if (flowEvents.length > 0) {
        try {
          onFlowEvents(flowEvents);
        } catch (err) {
          console.error(`[reports] flow handler failed: ${err.message}`);
        }
      }
    });
    return;
  }

  // Voice-assistant + OAuth account-linking endpoints (see ASSISTANT_INTEGRATION
  // above for why these are off by default).
  if (
    !ASSISTANT_INTEGRATION &&
    (req.url.startsWith('/api/assistant/') ||
      req.url.startsWith('/oauth/') ||
      req.url.startsWith('/api/oauth/') ||
      req.url.startsWith('/api/link/'))
  ) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Voice assistant integration is disabled on this relay' }));
    return;
  }

  // GET /api/assistant/public-key — returns the voice-assistant PUBLIC key.
  // Fails closed if no public key has been provisioned (the relay never
  // generates one — see assistant-keygen.js).
  //
  // With ?code=<pairing code> it returns the key that session should be sealed
  // to: a local client's own key (POST /api/link/start), or the global
  // assistant key for an ordinary OAuth session.
  if (
    (req.url === '/api/assistant/public-key' || req.url.startsWith('/api/assistant/public-key?')) &&
    req.method === 'GET'
  ) {
    const code = new URL(req.url, 'http://relay').searchParams.get('code');
    if (code !== null) {
      const found = findPairingSession(code.trim().toUpperCase());
      if (!found) {
        if (rejectIfRateLimited(req, res, 'oauth-miss', OAUTH_MISS_LIMIT)) return;
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid or expired pairing code' }));
        return;
      }
      if (found.session.clientPublicKey) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(found.session.clientPublicKey);
        return;
      }
    }
    const pubKey = getAssistantPublicKey();
    if (!pubKey) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: 'Voice assistant public key not provisioned. Generate a keypair with assistant-keygen.js and set ASSISTANT_PUBLIC_KEY; the private key goes to the webhook only.',
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(pubKey);
    return;
  }

  // POST /api/link/start — a local client (the Home Assistant integration)
  // registers its own RSA public key and gets a pairing code to show the
  // user, plus a claim secret only it knows. The app seals the family key to
  // that key (GET /api/assistant/public-key?code=), so the client, not a cloud
  // webhook, holds the only private key that can open it.
  if (req.url === '/api/link/start' && req.method === 'POST') {
    if (rejectIfRateLimited(req, res, 'oauth-authorize', OAUTH_AUTHORIZE_LIMIT)) return;
    collectBody(req, 8192).then((body) => {
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Request body too large (max 8192 bytes)' }));
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
        return;
      }
      const clientPublicKey = normalizeClientPublicKey(parsed && parsed.publicKey);
      if (!clientPublicKey) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'publicKey must be an RSA SPKI PEM of 2048-4096 bits' }));
        return;
      }
      if (oauthSessions.size >= OAUTH_MAX_SESSIONS) {
        cleanOauthSessions();
        if (oauthSessions.size >= OAUTH_MAX_SESSIONS) {
          res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '60' });
          res.end(JSON.stringify({ error: 'Too many pending linking sessions. Try again shortly.' }));
          return;
        }
      }
      const clientName = typeof parsed.name === 'string'
        ? parsed.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 40)
        : '';
      const claimSecret = crypto.randomBytes(32).toString('hex');
      const pairingCode = generatePairingCodeString();
      oauthSessions.set(pairingCode, {
        redirectUri: null,
        state: null,
        scope: '',
        clientId: 'local',
        clientPublicKey,
        clientName,
        claimSecretHash: crypto.createHash('sha256').update(claimSecret).digest(),
        linked: false,
        familyId: null,
        encryptedMasterKey: null,
        authCode: null,
        createdAt: Date.now(),
        attempts: 0,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        pairingCode,
        claimSecret,
        expiresIn: Math.floor(OAUTH_SESSION_TTL_MS / 1000),
      }));
    });
    return;
  }

  // POST /api/link/claim — the local client polls with its code and claim
  // secret. 202 until the app has paired, then a Bearer token plus the sealed
  // family key, once (the session is deleted).
  if (req.url === '/api/link/claim' && req.method === 'POST') {
    if (rejectIfRateLimited(req, res, 'oauth-status', OAUTH_POLL_LIMIT)) return;
    collectBody(req, 4096).then((body) => {
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Request body too large (max 4096 bytes)' }));
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
        return;
      }
      const { pairingCode, claimSecret } = parsed || {};
      const found = typeof pairingCode === 'string' ? findPairingSession(pairingCode) : null;
      const secretOk = Boolean(
        found &&
        found.session.claimSecretHash &&
        typeof claimSecret === 'string' &&
        crypto.timingSafeEqual(
          crypto.createHash('sha256').update(claimSecret).digest(),
          found.session.claimSecretHash,
        ),
      );
      if (!secretOk) {
        if (rejectIfRateLimited(req, res, 'oauth-miss', OAUTH_MISS_LIMIT)) return;
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid or expired pairing code' }));
        return;
      }
      const session = found.session;
      if (!session.linked) {
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'pending' }));
        return;
      }
      const accessToken = mintAccessToken(session);
      oauthSessions.delete(found.code);
      persistState();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_S,
        familyId: session.familyId,
        encryptedMasterKey: session.encryptedMasterKey,
      }));
    });
    return;
  }

  // POST /api/assistant/revoke — a linked client unlinks itself.
  if (req.url === '/api/assistant/revoke' && req.method === 'POST') {
    const auth = bearerTokenData(req);
    if (!auth) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid or expired access token' }));
      return;
    }
    oauthTokens.delete(auth.accessToken);
    persistState();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true }));
    return;
  }

  // GET /oauth/authorize — account linking HTML page showing pairing code
  if (req.url.startsWith('/oauth/authorize') && req.method === 'GET') {
    // This is the only unauthenticated route that allocates server state, so it
    // is limited first — before the allowlist check, so a rejected caller
    // cannot probe which redirect_uris are registered for free either.
    if (rejectIfRateLimited(req, res, 'oauth-authorize', OAUTH_AUTHORIZE_LIMIT)) return;

    const reqUrl = new URL(req.url, `http://${req.headers.host}`);
    const redirectUri = reqUrl.searchParams.get('redirect_uri');
    const state = reqUrl.searchParams.get('state');
    const scope = reqUrl.searchParams.get('scope') || '';
    const clientId = reqUrl.searchParams.get('client_id') || '';

    if (!redirectUri || !state) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Missing redirect_uri or state parameters');
      return;
    }

    // Exact match against the operator's registered URIs. Prefix matching would
    // accept https://oauth.example.com/cb.evil.net/, so it is deliberately not
    // used. An unset allowlist means no assistant client is registered and
    // every link attempt is refused.
    if (!ASSISTANT_REDIRECT_URIS.includes(redirectUri)) {
      // Logged so the operator can read the exact URI the client sent.
      // Control chars stripped, length capped.
      const shown = String(redirectUri).replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 200);
      console.warn(`[oauth] rejected redirect_uri: ${shown}`);
      // Static page: the URI is deliberately not interpolated into the HTML.
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<title>PantryRun</title></head><body style="font-family:sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">' +
        "<h1>Can't link yet</h1><p>PantryRun's server isn't set up for this voice assistant yet.</p>" +
        '<p>Please contact <a href="mailto:support@pantryrun.app">support@pantryrun.app</a>.</p>' +
        '<p style="color:#666;font-size:.85rem">Reason: redirect_uri is not registered on this relay.</p></body></html>'
      );
      return;
    }

    // Hard bound on allocated state. Sweep first (cheap, and most of the map is
    // usually expired), then refuse rather than grow without limit: an
    // unbounded map is both an OOM on a relay that also carries every family's
    // WebSocket sync and an unbounded cost for findPairingSession's scan.
    if (oauthSessions.size >= OAUTH_MAX_SESSIONS) {
      cleanOauthSessions();
      if (oauthSessions.size >= OAUTH_MAX_SESSIONS) {
        res.writeHead(503, { 'Content-Type': 'text/plain', 'Retry-After': '60' });
        res.end('Too many pending account-linking sessions. Try again shortly.');
        return;
      }
    }

    const pairingCode = generatePairingCodeString();
    oauthSessions.set(pairingCode, {
      redirectUri,
      state,
      scope,
      clientId,
      linked: false,
      familyId: null,
      encryptedMasterKey: null,
      authCode: null,
      createdAt: Date.now(),
      attempts: 0
    });

    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(getAuthorizeHtml(pairingCode));
    return;
  }

  // GET /oauth/status — poll endpoint for pairing screen.
  //
  // Two budgets, because they bound different attacks: OAUTH_POLL_LIMIT caps
  // total polls per IP (the linking page needs ~40/min), and OAUTH_MISS_LIMIT
  // caps *misses* per IP across this endpoint and /api/oauth/pair. A legitimate
  // client polls a code it already has and never misses, so the miss budget is
  // spent only by someone walking the keyspace.
  if (req.url.startsWith('/oauth/status') && req.method === 'GET') {
    if (rejectIfRateLimited(req, res, 'oauth-status', OAUTH_POLL_LIMIT)) return;

    const reqUrl = new URL(req.url, `http://${req.headers.host}`);
    const pairingCode = reqUrl.searchParams.get('pairingCode');
    if (!pairingCode) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing pairingCode' }));
      return;
    }

    // A local-client session (POST /api/link/start) has no redirect and is
    // claimed with its secret, never through here: knowing the code it shows
    // must not yield an OAuth code.
    const found = findPairingSession(pairingCode);
    if (!found || found.session.clientPublicKey) {
      if (rejectIfRateLimited(req, res, 'oauth-miss', OAUTH_MISS_LIMIT)) return;
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Session not found or expired' }));
      return;
    }
    const session = found.session;

    if (session.linked) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        linked: true,
        redirectUri: `${session.redirectUri}${session.redirectUri.includes('?') ? '&' : '?'}code=${session.authCode}&state=${session.state}`
      }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ linked: false }));
    return;
  }

  // POST /api/oauth/pair — pairing submission from mobile app
  if (req.url === '/api/oauth/pair' && req.method === 'POST') {
    if (rejectIfRateLimited(req, res, 'oauth-status', OAUTH_POLL_LIMIT)) return;

    collectBody(req, 4096).then((body) => {
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Request body too large (max 4096 bytes)' }));
        return;
      }
      try {
        const { pairingCode, familyId, encryptedMasterKey } = JSON.parse(body);

        // Resolve the code BEFORE validating the rest of the payload, so that a
        // malformed submission still costs the code one of its attempts —
        // otherwise the attempt budget below could be sidestepped by always
        // omitting a field.
        const found = pairingCode ? findPairingSession(pairingCode) : null;
        if (!found) {
          if (rejectIfRateLimited(req, res, 'oauth-miss', OAUTH_MISS_LIMIT)) return;
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid or expired pairing code' }));
          return;
        }
        const session = found.session;

        // A pairing code links exactly one family. Without this, anyone who
        // learned the code after the legitimate link could overwrite familyId
        // and encryptedMasterKey and have the pending authorization mint a
        // token for THEIR family instead.
        //
        // Checked BEFORE the attempt counter is touched, deliberately: once a
        // session is linked its remaining budget is irrelevant, and burning it
        // would let a third party who knows the code destroy an
        // already-successful link before the vendor exchanges the authCode.
        if (session.linked) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'This pairing code has already been linked' }));
          return;
        }

        // Bounded attempts per code: a real app submits once. Anything past the
        // budget destroys the session, so a code that leaks (shoulder-surfed
        // off the linking page, say) cannot be probed indefinitely.
        //
        // Counted before the payload is validated, so the budget cannot be
        // sidestepped by always omitting a field.
        //
        // ponytail: known ceiling — a third party who learns an UNLINKED code
        // can spend its budget and force the owner to restart linking. That is
        // a denial of the link, not a hijack of it, the window is
        // OAUTH_SESSION_TTL_MS, and the alternative is per-caller attempt
        // state. Add that only if link-restart abuse is ever observed.
        session.attempts = (session.attempts || 0) + 1;
        if (session.attempts > OAUTH_PAIR_MAX_ATTEMPTS) {
          oauthSessions.delete(found.code);
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Too many attempts for this pairing code. Start linking again.' }));
          return;
        }

        if (!familyId || !encryptedMasterKey) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'pairingCode, familyId, and encryptedMasterKey are required' }));
          return;
        }

        const authCode = crypto.randomBytes(16).toString('hex');
        session.linked = true;
        session.familyId = familyId;
        session.encryptedMasterKey = encryptedMasterKey;
        session.authCode = authCode;

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
      }
    });
    return;
  }

  // POST /oauth/token — oauth2 token exchange
  if (req.url === '/oauth/token' && req.method === 'POST') {
    collectBody(req, 4096).then((body) => {
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Request body too large (max 4096 bytes)' }));
        return;
      }
      try {
        let params;
        const contentType = req.headers['content-type'] || '';
        if (contentType.includes('application/x-www-form-urlencoded')) {
          params = new URLSearchParams(body);
        } else {
          const parsed = JSON.parse(body);
          params = {
            get(key) { return parsed[key]; }
          };
        }

        const grantType = params.get('grant_type');
        const code = params.get('code');

        if (grantType !== 'authorization_code' || !code) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unsupported grant_type or missing authorization code' }));
          return;
        }

        // This path matches on authCode, not on the pairing code, so it does
        // not go through findPairingSession — which means it has to apply
        // OAUTH_SESSION_TTL_MS itself. Without this an expired-but-linked
        // session stayed exchangeable for a 1-year access token until the
        // hourly sweep happened to run, so the real window was ~1 hour rather
        // than the 10 minutes the TTL advertises.
        let foundCode = null;
        let foundSession = null;
        const nowMs = Date.now();
        for (const [pCode, session] of oauthSessions.entries()) {
          if (session.authCode === code && !session.clientPublicKey) {
            if (nowMs - session.createdAt > OAUTH_SESSION_TTL_MS) {
              oauthSessions.delete(pCode);
              break; // expired: treat as no match
            }
            foundCode = pCode;
            foundSession = session;
            break;
          }
        }

        if (!foundSession) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid or expired authorization code' }));
          return;
        }

        const accessToken = mintAccessToken(foundSession);
        oauthSessions.delete(foundCode);
        persistState();

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: ACCESS_TOKEN_TTL_S
        }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Failed to exchange token: ' + err.message }));
      }
    });
    return;
  }

  // GET /api/assistant/list-data — fetches encrypted key and all Yjs updates
  if (req.url === '/api/assistant/list-data' && req.method === 'GET') {
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized. Missing Bearer token' }));
      return;
    }

    const accessToken = authHeader.slice('Bearer '.length).trim();
    const tokenData = oauthTokens.get(accessToken);

    if (!tokenData || Date.now() > tokenData.expiresAt) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid or expired access token' }));
      return;
    }

    const { familyId, encryptedMasterKey } = tokenData;
    const { getAllUpdates } = require('./encrypted-store');
    const updates = getAllUpdates(familyId);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      encryptedMasterKey,
      updates
    }));
    return;
  }

  // POST /api/assistant/submit-update — appends Yjs update and relays to WebSocket
  if (req.url === '/api/assistant/submit-update' && req.method === 'POST') {
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized. Missing Bearer token' }));
      return;
    }

    const accessToken = authHeader.slice('Bearer '.length).trim();
    const tokenData = oauthTokens.get(accessToken);

    if (!tokenData || Date.now() > tokenData.expiresAt) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid or expired access token' }));
      return;
    }

    const { familyId } = tokenData;

    // Encrypted Yjs updates are small; 1MB is generous headroom while still
    // bounding what an authenticated-but-hostile webhook peer can buffer.
    collectBody(req, 1024 * 1024).then((body) => {
      if (body === null) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Request body too large (max 1MB)' }));
        return;
      }
      try {
        const { listId, payload } = JSON.parse(body);
        if (!listId || !payload) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'listId and payload are required' }));
          return;
        }

        // Unlinked while the body was still arriving, so nothing more is stored.
        if (oauthTokens.get(accessToken) !== tokenData) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid or expired access token' }));
          return;
        }

        const { addUpdate } = require('./encrypted-store');
        const stored = addUpdate(familyId, listId, payload);

        // Broadcast to online family room clients
        const room = familyRooms.get(familyId);
        let relayed = 0;
        if (room) {
          room.forEach((client) => {
            if (client.readyState === client.OPEN) {
              sendTo(client, {
                type: 'update',
                familyId,
                deviceId: 'assistant-cloud',
                listId,
                payload,
                seq: stored.seq,
              });
              relayed++;
            }
          });
        }

        console.log(`[assistant-update] Update persisted for family "${familyId}" list "${listId}". Relayed to ${relayed} clients.`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Failed to process update: ' + err.message }));
      }
    });
    return;
  }

  // Default 404
  res.writeHead(404);
  res.end('Not Found');
});

// ─── Pool HTTP Server (separate port for transport isolation) ──────────────
// When POOL_PORT differs from RELAY_PORT, bind a dedicated HTTP server for
// pool endpoints. This keeps contributions isolated from authenticated relay traffic.

let poolServer = null;
if (POOL_PORT !== RELAY_PORT) {
  poolServer = createServer((req, res) => {
    handlePoolRequest(req, res, poolStore);
  });
}

// ─── WebSocket Server ────────────────────────────────────────────────────────

const wss = new WebSocketServer({
  server,
  maxPayload: 10 * 1024 * 1024, // 10MB max payload
});

wss.on('connection', (ws, req) => {
  console.log(`[connect] New WebSocket connection`);

  // Authentication is done via 'auth' message (not URL parameter).
  // Client sends { type: 'auth', relayToken: '...' } after WebSocket connects.
  // If auth doesn't arrive within 10s, close the connection.
  ws._authTimeout = setTimeout(() => {
    if (!ws._relayToken) {
      console.warn(`[auth] Connection timed out — closing unauthenticated socket`);
      sendTo(ws, {
        type: 'error',
        message: 'Authentication timeout. Send auth message within 10s.',
      });
      try { ws.close(4001, 'Authentication timeout'); } catch (_) {}
    }
  }, 10_000);

  ws.on('message', (raw) => {
    try {
      const message = JSON.parse(raw.toString());
      handleMessage(ws, message);
    } catch (err) {
      console.warn(`[error] Failed to parse message: ${err.message}`);
      sendTo(ws, {
        type: 'error',
        message: 'Invalid message format',
      });
    }
  });

  ws.on('close', () => {
    console.log(`[disconnect] Client disconnected`);
    removeClient(ws);
  });

  ws.on('error', (err) => {
    console.warn(`[error] WebSocket error: ${err.message}`);
    removeClient(ws);
  });

  // Ping/pong for keepalive
  ws._pingInterval = setInterval(() => {
    if (ws.readyState === ws.OPEN) {
      ws.ping();
    }
  }, 30_000);
});

// ─── Message Handling ────────────────────────────────────────────────────────

/**
 * Handle an incoming relay message from a client.
 */
function handleMessage(sender, message) {
  switch (message.type) {
    case 'auth': {
      // Authenticate via relayToken in message body
      const { relayToken } = message;

      if (!relayToken) {
        sendTo(sender, {
          type: 'error',
          message: 'auth message requires relayToken',
        });
        return;
      }

      const enrollment = enrolledDevices.get(relayToken);
      if (!enrollment) {
        sendTo(sender, {
          type: 'error',
          message: 'Invalid relay token',
        });
        return;
      }

      // Check token expiry with sliding window
      if (Date.now() > enrollment.expiresAt) {
        enrolledDevices.delete(relayToken);
        // Also clean up from family device tracking
        const familyTokens = familyDeviceTokens.get(enrollment.familyId);
        if (familyTokens) {
          familyTokens.delete(relayToken);
          if (familyTokens.size === 0) familyDeviceTokens.delete(enrollment.familyId);
        }
        persistState();
        sendTo(sender, {
          type: 'error',
          message: 'Relay token has expired. Re-enroll to continue.',
        });
        console.log(`[auth] Rejected expired token for device "${enrollment.deviceId.slice(0, 12)}..."`);
        return;
      }

      // Sliding-window TTL: refresh expiry on successful auth
      enrollment.expiresAt = Date.now() + TOKEN_TTL_MS;
      // Only a phone that syncs its lists opens a socket.
      delete enrollment.stoppedSync;
      persistState();

      sender._relayToken = relayToken;
      sender._enrollment = enrollment;
      // Clear auth timeout since we're authenticated
      clearTimeout(sender._authTimeout);

      sendTo(sender, {
        type: 'auth_ack',
        message: 'Authenticated',
        familyId: enrollment.familyId,
      });
      console.log(`[auth] WebSocket authenticated via message`);
      break;
    }

    case 'identity': {
      // Check authentication
      if (!sender._relayToken) {
        sendTo(sender, {
          type: 'error',
          message: 'Not authenticated. Send auth message first.',
        });
        return;
      }

      // Check rate limit
      if (!checkRateLimit(sender._relayToken)) {
        sendTo(sender, {
          type: 'error',
          message: 'Rate limit exceeded (max 100 messages/min)',
        });
        return;
      }

      const enrollment = sender._enrollment;
      const { deviceId, familyId } = message;

      if (!familyId || !deviceId) {
        sendTo(sender, {
          type: 'error',
          message: 'identity message requires familyId and deviceId',
        });
        return;
      }

      // Verify the claimed deviceId matches the enrolled token's deviceId
      // Prevents a token-holder from impersonating a sibling device
      if (deviceId !== enrollment.deviceId) {
        sendTo(sender, {
          type: 'error',
          message: 'deviceId does not match enrollment',
        });
        console.warn(`[identity] Device "${deviceId.slice(0, 12)}..." tried to impersonate enrollment device "${enrollment.deviceId.slice(0, 12)}..."`);
        return;
      }

      // Verify the claimed familyId matches enrollment
      if (familyId !== enrollment.familyId) {
        sendTo(sender, {
          type: 'error',
          message: 'familyId does not match enrollment',
        });
        return;
      }

      // ── Zombie socket cleanup ──────────────────────────────────────
      const oldSocket = deviceSockets.get(deviceId);
      if (oldSocket && oldSocket !== sender) {
        console.log(`[identity] Device "${deviceId.slice(0, 12)}..." re-identifying — closing old socket`);
        removeClient(oldSocket);
        try {
          oldSocket.close();
        } catch (_) {
          // already closed
        }
      }

      // Remove from old room if re-identifying
      const oldInfo = clientInfo.get(sender);
      if (oldInfo) {
        const oldRoom = familyRooms.get(oldInfo.familyId);
        if (oldRoom) oldRoom.delete(sender);
        const currentSocket = deviceSockets.get(oldInfo.deviceId);
        if (currentSocket === sender) {
          deviceSockets.delete(oldInfo.deviceId);
        }
      }

      // Join family room
      if (!familyRooms.has(familyId)) {
        familyRooms.set(familyId, new Set());
      }

      const room = familyRooms.get(familyId);

      // Enforce max clients per room
      if (room.size >= MAX_CLIENTS_PER_FAMILY) {
        sendTo(sender, {
          type: 'error',
          message: `Family room "${familyId}" is full (max ${MAX_CLIENTS_PER_FAMILY})`,
        });
        return;
      }

      room.add(sender);
      clientInfo.set(sender, { familyId, deviceId, relayToken: sender._relayToken });
      deviceSockets.set(deviceId, sender);

      console.log(`[identity] Device "${deviceId.slice(0, 12)}..." joined family "${familyId}" (${room.size} clients)`);

      sendTo(sender, {
        type: 'ack',
        message: 'Connected to relay',
        familyId,
        deviceId,
      });

      // Send stored update history to the client upon joining
      try {
        const { getAllUpdates } = require('./encrypted-store');
        const familyUpdates = getAllUpdates(familyId);
        let sentHistoryCount = 0;
        for (const [lId, updates] of Object.entries(familyUpdates)) {
          for (const update of updates) {
            sendTo(sender, {
              type: 'update',
              familyId,
              deviceId: 'stored-history',
              listId: lId,
              payload: { ciphertext: update.ciphertext, iv: update.iv, tag: update.tag },
              seq: update.seq,
              snapshot: update.snapshot === true,
            });
            sentHistoryCount++;
          }
        }
        if (sentHistoryCount > 0) {
          console.log(`[identity] Sent ${sentHistoryCount} historical updates to device "${deviceId.slice(0, 12)}..."`);
        }
      } catch (err) {
        console.warn(`[identity] Failed to load update history: ${err.message}`);
      }
      // Marks the end of the replay. Everything up to here is now applied on
      // the client, which is the moment it can safely publish a snapshot that
      // covers it (see addUpdate in encrypted-store.js).
      sendTo(sender, { type: 'history_complete', familyId });

      break;
    }

    case 'notification':
    case 'sync_request':
    case 'recovery_request':
    case 'recovery_response': {
      const senderInfo = clientInfo.get(sender);
      if (!sender._relayToken || !senderInfo || senderInfo.familyId !== message.familyId) {
        sendTo(sender, { type: 'error', message: 'Not authenticated for this family room' });
        return;
      }
      if (!checkRateLimit(sender._relayToken)) {
        sendTo(sender, { type: 'error', message: 'Rate limit exceeded (max 100 messages/min)' });
        return;
      }
      const { listId, payload } = message;
      if (typeof listId !== 'string' || !listId || !payload ||
          !['ciphertext', 'iv', 'tag'].every(field => typeof payload[field] === 'string' && payload[field])) {
        sendTo(sender, { type: 'error', message: 'Sync control message requires listId and encrypted payload' });
        return;
      }
      // The relay forwards opaque control ciphertext only and never stores it;
      // notifications reach whoever is online right now. A completed recovery
      // snapshot and its nonce are authenticated by family devices inside it.
      // Bind sender identity to enrollment, never to the caller's deviceId.
      for (const client of familyRooms.get(senderInfo.familyId) || []) {
        if (client !== sender && client.readyState === client.OPEN) {
          sendTo(client, { type: message.type, familyId: senderInfo.familyId,
            deviceId: senderInfo.deviceId, listId, payload });
        }
      }
      break;
    }

    case 'update': {
      // Clients that need to know whether an update was stored (the offline
      // queue only deletes its copy on success) tag it with a msgId, echoed
      // on the ack or error that answers it. Bounded so it cannot be used to
      // reflect arbitrary payloads back.
      const msgId = typeof message.msgId === 'string' && message.msgId.length <= 64 ? message.msgId : undefined;

      // Check authentication
      if (!sender._relayToken) {
        sendTo(sender, {
          type: 'error',
          message: 'Not authenticated. Send auth message first.',
          msgId,
        });
        return;
      }

      // Check rate limit (own budget — see RATE_LIMIT_UPDATES)
      if (!checkRateLimit(`update:${sender._relayToken}`, RATE_LIMIT_UPDATES)) {
        sendTo(sender, {
          type: 'error',
          message: `Rate limit exceeded (max ${RATE_LIMIT_UPDATES} updates/min)`,
          msgId,
          retryAfterMs: RATE_LIMIT_WINDOW_MS,
        });
        return;
      }

      const { familyId, deviceId, listId, payload } = message;

      if (!familyId || !listId || !payload) {
        sendTo(sender, {
          type: 'error',
          message: 'update message requires familyId, listId, and payload',
          msgId,
        });
        return;
      }

      // Verify sender is in the claimed family room
      const senderInfo = clientInfo.get(sender);
      if (!senderInfo || senderInfo.familyId !== familyId) {
        sendTo(sender, {
          type: 'error',
          message: 'Not authenticated for this family room',
          msgId,
        });
        return;
      }

      // A snapshot is the sender's full state for the list; it replaces the
      // stored entries the sender says it has applied (seq <= coversSeq). The
      // relay cannot verify that, and does not need to: only authenticated
      // family devices write here.
      const snapshot = message.snapshot === true;
      const coversSeq = snapshot && Number.isFinite(message.coversSeq) ? message.coversSeq : 0;

      // Save update to encrypted-store (100% zero-knowledge persistence).
      // Stored before it is relayed and acknowledged: an ack is the sender's
      // licence to forget the update, so it must only follow a durable write.
      let stored = null;
      try {
        const { addUpdate } = require('./encrypted-store');
        stored = addUpdate(familyId, listId, payload, { snapshot, coversSeq });
      } catch (err) {
        console.warn(`[ws-update] Failed to save update: ${err.message}`);
      }

      // Relay to all OTHER clients in the same family room
      const room = familyRooms.get(familyId);
      if (room) {
        let relayed = 0;
        room.forEach((client) => {
          if (client !== sender && client.readyState === client.OPEN) {
            sendTo(client, {
              type: 'update',
              familyId,
              deviceId,
              listId,
              payload,
              seq: stored ? stored.seq : undefined,
            });
            relayed++;
          }
        });
        console.log(`[relay] Device "${String(deviceId).slice(0, 12)}..." → family "${familyId}" list "${listId}" → ${relayed} peers`);
      }

      if (stored) {
        sendTo(sender, {
          type: 'ack',
          message: 'Update relayed',
          msgId,
          seq: stored.seq,
        });
      } else {
        sendTo(sender, {
          type: 'error',
          message: 'Relay could not store this update; it will be retried',
          msgId,
          retryAfterMs: 30_000,
        });
      }
      break;
    }

    default:
      sendTo(sender, {
        type: 'error',
        message: `Unknown message type: ${message.type}`,
      });
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sendTo(ws, data) {
  if (ws.readyState === ws.OPEN) {
    try {
      ws.send(JSON.stringify(data));
    } catch (err) {
      console.warn(`[error] Failed to send message: ${err.message}`);
    }
  }
}

// ─── Blind RSA Token Request Handler ────────────────────────────────────────

/**
 * Handle POST /relay/request-token.
 *
 * Authentication: extract relayToken from Authorization header.
 * Per-device rate limit: N tokens per hour (default: 10).
 * Body: { blindedMsg: "<base64>" }
 * Response: { blindSignature: "<base64>" }
 */
async function handleTokenRequest(req, res) {
  // 1. Authenticate via relayToken
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing or invalid Authorization header. Expected: Bearer <relayToken>' }));
    return;
  }

  const relayToken = authHeader.slice('Bearer '.length).trim();
  const enrollment = enrolledDevices.get(relayToken);

  if (!enrollment) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid relay token' }));
    return;
  }

  // 2. Check token expiry (same sliding window as WebSocket auth)
  if (Date.now() > enrollment.expiresAt) {
    enrolledDevices.delete(relayToken);
    const familyTokens = familyDeviceTokens.get(enrollment.familyId);
    if (familyTokens) {
      familyTokens.delete(relayToken);
      if (familyTokens.size === 0) familyDeviceTokens.delete(enrollment.familyId);
    }
    persistState();
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Relay token has expired. Re-enroll to continue.' }));
    return;
  }

  // 3. Per-enrollment rate limit check.
  //
  // Keyed on relayToken, NOT enrollment.deviceId (audit H11). /enroll stores
  // deviceId verbatim from the request body — nothing signs it, since the
  // invite's Ed25519 signature covers the *inviter's* deviceId, never the
  // enrollee's — and a deviceId is public inside a family (it is the base64
  // signing key embedded in every invite). Keying on it therefore let any
  // family member enroll while claiming a peer's deviceId and spend that
  // peer's hourly budget, 429ing a victim who had issued nothing. relayToken
  // is 32 CSPRNG bytes minted server-side and is not attacker-choosable.
  //
  // This does not raise the issuance ceiling in any meaningful way: a fresh
  // bucket still costs a fresh enrollment, which is what MAX_DEVICES_PER_FAMILY
  // and the /enroll limiter bound.
  if (!checkTokenRateLimit(relayToken)) {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      error: `Token rate limit exceeded. Max ${TOKEN_RATE_LIMIT} tokens per hour per device.`,
    }));
    return;
  }

  // 4. Parse body (streaming cap — see lib/collect-body.js)
  const body = await collectBody(req, 4096);
  if (body === null) {
    res.writeHead(413, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Request body too large (max 4096 bytes)' }));
    return;
  }

  {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON' }));
      return;
    }

    const { blindedMsg } = parsed;
    if (!blindedMsg || typeof blindedMsg !== 'string') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'blindedMsg field is required and must be a base64 string' }));
      return;
    }

    // 5. Decode blinded message and blind-sign
    try {
      await ensureIssuerLoaded();

      const blindMsgBytes = Buffer.from(blindedMsg, 'base64');
      const blindSignature = await _blindRsaSuite.blindSign(_issuerPrivateKey, new Uint8Array(blindMsgBytes));

      // 6. Return the blind signature (base64-encoded)
      const blindSigBase64 = Buffer.from(blindSignature).toString('base64');

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ blindSignature: blindSigBase64 }));
    } catch (err) {
      console.warn('[token] Blind signing error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed to sign token' }));
    }
  }
}

// ─── Start ────────────────────────────────═══════════════════════════════════

// Load persisted state from disk (enrollments, invite signatures)
loadStateFromDisk();

// Voice-assistant public key is loaded lazily on first request. The relay
// never generates or holds the assistant private key (see getAssistantPublicKey
// and assistant-keygen.js); if ASSISTANT_INTEGRATION is on but no public key is
// provisioned, the public-key endpoint fails closed.

// Load the used tokens store (non-blocking)
usedTokensStore.loadOnStartup().catch((err) => {
  console.warn(`[used-tokens] Startup error: ${err.message}`);
});

// Periodic cleanup of token rate limiters (every 2 hours)
setInterval(cleanTokenRateLimiters, 2 * 60 * 60 * 1000);

server.listen(RELAY_PORT, () => {
  const protocol = TLS_CERT_PATH && TLS_KEY_PATH ? 'wss' : 'ws';
  const httpProtocol = TLS_CERT_PATH && TLS_KEY_PATH ? 'https' : 'http';
  console.log(`\n╔══════════════════════════════════════════════════════════════╗
  ║      GroceryApp Relay Server v2                             ║
  ║      Listening on port ${String(RELAY_PORT).padEnd(5)}                               ║
  ║      Identity-aware WebSocket relay for Yjs sync            ║
  ╚══════════════════════════════════════════════════════════════╝

  WebSocket: ${protocol}://localhost:${RELAY_PORT}
  Health:    ${httpProtocol}://localhost:${RELAY_PORT}/health
  Stats:     ${httpProtocol}://localhost:${RELAY_PORT}/stats
  Enroll:    POST ${httpProtocol}://localhost:${RELAY_PORT}/enroll  { deviceToken, familyInviteToken }

  Rate limit:       ${RATE_LIMIT_MESSAGES} messages/min, ${RATE_LIMIT_UPDATES} updates/min per device
  Max families:     ${MAX_FAMILIES}
  Max devices/family: ${MAX_DEVICES_PER_FAMILY}
  Max clients/family: ${MAX_CLIENTS_PER_FAMILY}
  Token TTL:        ${Math.round(TOKEN_TTL_MS / 86400000)} days
  Auth via:         message (type: 'auth', relayToken: '...')
  TLS:              ${TLS_CERT_PATH && TLS_KEY_PATH ? 'enabled' : 'disabled (use reverse proxy)'}
  `);

    // Periodic cleanup of expired tokens (every hour)
    setInterval(() => {
      const now = Date.now();
      let cleaned = 0;
      for (const [token, enrollment] of enrolledDevices) {
        if (now > enrollment.expiresAt) {
          enrolledDevices.delete(token);
          const familyTokens = familyDeviceTokens.get(enrollment.familyId);
          if (familyTokens) {
            familyTokens.delete(token);
            if (familyTokens.size === 0) familyDeviceTokens.delete(enrollment.familyId);
          }
          cleaned++;
        }
      }
      // Prune used-invite entries whose invite expiry has passed (an expired
      // invite is rejected by the expiry check before the replay set is
      // consulted, so the entry is no longer needed).
      let prunedInvites = 0;
      for (const [inviteKey, inviteExpiresAt] of usedInviteSignatures) {
        if (typeof inviteExpiresAt !== 'number' || now > inviteExpiresAt) {
          usedInviteSignatures.delete(inviteKey);
          prunedInvites++;
        }
      }
      if (cleaned > 0 || prunedInvites > 0) {
        console.log(`[cleanup] Removed ${cleaned} expired token(s) and ${prunedInvites} expired invite(s)`);
        persistState();
      }
      // Pairing sessions past their TTL. Expiry is already enforced on every
      // read (findPairingSession); this sweep only keeps the map from holding
      // abandoned sessions until restart.
      const prunedSessions = cleanOauthSessions();
      if (prunedSessions > 0) {
        console.log(`[cleanup] Removed ${prunedSessions} expired pairing session(s)`);
      }
      // Retention: age out stored encrypted updates (ciphertext-only, but
      // don't keep them forever). Default 30 days, override via UPDATE_TTL_MS.
      // A list's latest snapshot is never aged out — see encrypted-store.js.
      try {
        const { cleanupExpiredUpdates } = require('./encrypted-store');
        const updateTtlMs = parseInt(process.env.UPDATE_TTL_MS || '2592000000', 10);
        const removedUpdates = cleanupExpiredUpdates(updateTtlMs);
        if (removedUpdates > 0) {
          console.log(`[cleanup] Removed ${removedUpdates} encrypted update(s) past retention (${Math.round(updateTtlMs / 86400000)}d)`);
        }
      } catch (err) {
        console.error('[cleanup] Encrypted-update retention sweep failed:', err.message);
      }
    }, 60 * 60 * 1000);
});

// ─── Graceful Shutdown ────────────────────────────────────────────────────────

function gracefulShutdown() {
  console.log('[shutdown] Flushing state...');
  // Write synchronously: persistState() only re-arms the 500ms debounce, which
  // never fires once the process exits, so a just-made enrollment was lost.
  if (_saveTimeout) {
    clearTimeout(_saveTimeout);
    _saveTimeout = null;
    try {
      writeStateFile();
    } catch (err) {
      console.warn(`[shutdown] Failed to save state: ${err.message}`);
    }
  }
  usedTokensStore.shutdown();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000);
}
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// Start the pool HTTP server on a separate port
if (POOL_PORT !== RELAY_PORT) {
  poolServer.listen(POOL_PORT, () => {
    console.log(`  Pool API:  http://localhost:${POOL_PORT}/api/pool/contribute`);
  });
} else {
  // When ports are the same, pool is served on the main server (no isolation needed)
  console.log(`  Pool API:  same server (POOL_PORT=${POOL_PORT})`);
}

function getAuthorizeHtml(pairingCode) {
  const safeCode = String(pairingCode).replace(/[^A-Za-z0-9]/g, '');
  const deepLink = `pantryrun://link-voice?code=${encodeURIComponent(safeCode)}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Link your voice assistant | PantryRun</title>
  <style>
    :root {
      --primary: #7cb342;
      --primary-hover: #8bc34a;
      --emerald: #10b981;
      --bg: #0b0f19;
      --card-bg: #131a2a;
      --card-border: #25324d;
      --text: #f8fafc;
      --muted: #94a3b8;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: radial-gradient(circle at top, #152538 0%, var(--bg) 60%);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }

    .container {
      width: 100%;
      max-width: 440px;
    }

    .card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 24px;
      padding: 36px 26px;
      box-shadow: 0 20px 45px rgba(0, 0, 0, 0.5);
      text-align: center;
      transition: border-color 0.3s ease, box-shadow 0.3s ease;
    }

    .logo {
      font-weight: 800;
      font-size: 28px;
      letter-spacing: -0.5px;
      color: #a3e635;
      margin-bottom: 10px;
    }

    .title {
      font-size: 21px;
      font-weight: 700;
      margin-bottom: 10px;
    }

    .description {
      font-size: 14px;
      color: var(--muted);
      line-height: 1.55;
      margin-bottom: 24px;
    }

    .cta-btn {
      display: block;
      width: 100%;
      padding: 16px 20px;
      border-radius: 14px;
      background: var(--primary);
      color: #0b0f19;
      font-size: 16px;
      font-weight: 800;
      text-decoration: none;
      margin-bottom: 18px;
      transition: background 0.15s ease, transform 0.1s ease;
    }

    .cta-btn:hover {
      background: var(--primary-hover);
    }

    .cta-btn:active {
      transform: scale(0.99);
    }

    .fallback-label {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 8px;
    }

    .code-container {
      background: rgba(11, 15, 25, 0.7);
      border: 1px solid var(--card-border);
      border-radius: 14px;
      padding: 14px;
      margin-bottom: 22px;
    }

    .code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 34px;
      font-weight: 800;
      letter-spacing: 8px;
      color: #fff;
    }

    .status-container {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      font-size: 14px;
      color: #a3e635;
    }

    .spinner {
      width: 16px;
      height: 16px;
      border: 2px solid rgba(163, 230, 53, 0.25);
      border-top-color: #a3e635;
      border-radius: 50%;
      animation: spin 1s infinite linear;
    }

    @keyframes spin {
      to { transform: rotate(360deg); }
    }

    .success-card {
      border-color: rgba(16, 185, 129, 0.5);
      box-shadow: 0 20px 45px rgba(16, 185, 129, 0.18);
    }

    .success {
      color: #34d399 !important;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="card" id="card">
      <div class="logo">PantryRun</div>
      <h1 class="title">Link your voice assistant</h1>
      <p class="description">
        Tap below to open PantryRun and link your encrypted family shopping list automatically — no code typing needed.
      </p>

      <a class="cta-btn" href="${deepLink}">
        Connect PantryRun Automatically
      </a>

      <div class="fallback-label">
        On another device? Enter this pairing code in PantryRun's Family tab:
      </div>
      <div class="code-container">
        <div class="code">${safeCode}</div>
      </div>

      <div class="status-container" id="status-box">
        <div class="spinner" id="status-icon"></div>
        <span id="status">Waiting for approval in PantryRun...</span>
      </div>
    </div>
  </div>

  <script>
    const pairingCode = "${safeCode}";
    const poll = setInterval(async () => {
      try {
        const res = await fetch(\`/oauth/status?pairingCode=\` + pairingCode);
        if (res.ok) {
          const data = await res.json();
          if (data.linked && data.redirectUri) {
            clearInterval(poll);
            document.getElementById('status').innerText = 'Connected! Returning to your voice assistant...';
            document.getElementById('status').classList.add('success');
            document.getElementById('status-icon').style.display = 'none';
            document.getElementById('card').classList.add('success-card');
            setTimeout(() => {
              window.location.href = data.redirectUri;
            }, 900);
          }
        }
      } catch (e) {
        console.error(e);
      }
    }, 1500);
  </script>
</body>
</html>`;
}