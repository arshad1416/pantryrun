/**
 * Opt-in Beta-only sanitized error log store & validator.
 *
 * Accepts error reports ONLY from `.qa` Family Beta builds
 * (`com.shiftlogichq.pantryrun.qa`), strips secrets/keys/tokens/blobs
 * and control characters, retains only a strict metadata/message/stack
 * allowlist, and buffers the most recent reports in an in-memory FIFO
 * ring buffer so relay operators can diagnose live Beta failures without
 * ever storing family keys or grocery data.
 */

const BETA_APP_ID = 'com.shiftlogichq.pantryrun.qa';
const MAX_ENTRIES = 100;

/**
 * Strip ANSI sequences, control chars, keys, tokens, and long blobs from text.
 * @param {unknown} text
 * @param {number} maxLen
 * @param {boolean} [allowNewlines=false]
 * @returns {string}
 */
function sanitizeText(text, maxLen, allowNewlines = false) {
  if (typeof text !== 'string') return '';
  let out = text
    // Strip ANSI escape codes
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

  // Strip ASCII control characters (optionally preserving \n = 0x0a)
  out = allowNewlines
    ? out.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '')
    : out.replace(/[\x00-\x1f\x7f]/g, ' ');

  // Redact PEM blocks
  out = out.replace(/-{5}BEGIN[\s\S]*?-{5}END[^\n]*/g, '[REDACTED_KEY]');
  // Redact Bearer tokens
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  // Redact key/token/secret fields
  out = out.replace(
    /\b(token|familyKey|masterKey|relayToken|password|passphrase|secret|privateKey)\s*([:=])\s*["']?[^"',&\s}\]]+/gi,
    '$1$2[REDACTED]',
  );
  // Redact long opaque base64/hex blobs (>= 40 chars)
  out = out.replace(/[A-Za-z0-9+/=_-]{40,}/g, '[REDACTED_BLOB]');

  return out.trim().slice(0, maxLen);
}

/**
 * Validate and sanitize an incoming beta error report against a strict allowlist.
 * Returns null if invalid or not from `com.shiftlogichq.pantryrun.qa`.
 * @param {unknown} raw
 */
function validateAndSanitizeReport(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = /** @type {Record<string, unknown>} */ (raw);
  if (obj.appId !== BETA_APP_ID) {
    return null;
  }

  const message = sanitizeText(obj.message, 500, false);
  if (!message) {
    return null;
  }

  const rawPlatform = typeof obj.platform === 'string' ? obj.platform.toLowerCase() : '';
  const platform =
    rawPlatform === 'android' || rawPlatform === 'ios' ? rawPlatform : 'unknown';

  return {
    appId: BETA_APP_ID,
    appVersion: sanitizeText(obj.appVersion, 32, false),
    runtimeVersion: sanitizeText(obj.runtimeVersion, 32, false),
    updateId: sanitizeText(obj.updateId, 64, false),
    platform,
    source: sanitizeText(obj.source, 48, false) || 'unknown',
    fatal: Boolean(obj.fatal),
    message,
    stack: sanitizeText(obj.stack, 1500, true),
  };
}

/**
 * Create an in-memory FIFO ring buffer for sanitized beta error reports.
 * @param {number} [maxEntries=MAX_ENTRIES]
 */
function createBetaErrorStore(maxEntries = MAX_ENTRIES) {
  const cap = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : MAX_ENTRIES;
  const entries = [];

  return {
    /**
     * @param {ReturnType<typeof validateAndSanitizeReport>} entry
     */
    add(entry) {
      const stored = {
        ...entry,
        receivedAt: new Date().toISOString(),
      };
      entries.push(stored);
      while (entries.length > cap) {
        entries.shift();
      }
      return stored;
    },

    /**
     * Return up to `limit` most recent reports, newest first.
     * @param {number} [limit=50]
     */
    list(limit = 50) {
      const n = Number.isFinite(limit)
        ? Math.max(1, Math.min(cap, Math.floor(limit)))
        : 50;
      return entries.slice(-n).reverse();
    },

    size() {
      return entries.length;
    },
  };
}

module.exports = {
  BETA_APP_ID,
  MAX_ENTRIES,
  sanitizeText,
  validateAndSanitizeReport,
  createBetaErrorStore,
};
