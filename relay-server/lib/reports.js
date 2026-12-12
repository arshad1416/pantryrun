/**
 * Pure validation, sanitizing and fingerprinting for tester feedback and
 * diagnostics reports. No I/O here so the HTTP routes stay thin and testable.
 *
 * Reports may carry screen names, control ids, timings and app metadata only.
 * Secrets, tokens, emails and long opaque blobs are redacted before storage.
 */

const crypto = require('crypto');

const MAX_MESSAGE_CHARS = 4000;
const MAX_SCREENSHOT_BYTES = Math.floor(1.5 * 1024 * 1024);
const MAX_BREADCRUMBS = 50;
const MAX_EVENTS = 100;

const CATEGORIES = new Set(['bug', 'confusing', 'idea']);
const EVENT_TYPES = new Set(['crash', 'interaction', 'flow']);

const STRING_FIELDS = {
  appVersion: 32,
  buildNumber: 32,
  runtimeVersion: 64,
  installId: 64,
  screen: 64,
  name: 160,
  message: 2000,
  stack: 8000,
  kind: 40,
  control: 80,
  from: 64,
  to: 64,
  route: 64,
  previousRoute: 64,
};

const NUMBER_FIELDS = new Set(['duration', 'x', 'y']);
const BOOL_FIELDS = new Set(['fatal', 'testerBuild']);

const EVENT_FIELDS = {
  crash: new Set([
    'type',
    'ts',
    'appVersion',
    'buildNumber',
    'runtimeVersion',
    'platform',
    'testerBuild',
    'installId',
    'screen',
    'name',
    'message',
    'stack',
    'fatal',
    'kind',
    'breadcrumbs',
  ]),
  interaction: new Set([
    'type',
    'ts',
    'appVersion',
    'buildNumber',
    'runtimeVersion',
    'platform',
    'testerBuild',
    'installId',
    'screen',
    'kind',
    'control',
    'duration',
    'x',
    'y',
    'message',
    'name',
  ]),
  flow: new Set([
    'type',
    'ts',
    'appVersion',
    'buildNumber',
    'runtimeVersion',
    'platform',
    'testerBuild',
    'installId',
    'screen',
    'kind',
    'control',
    'duration',
    'from',
    'to',
    'route',
    'previousRoute',
  ]),
};

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Strip secrets from arbitrary text while keeping newlines for stacks.
 * @param {unknown} value
 * @returns {string}
 */
function redact(value) {
  if (typeof value !== 'string') return '';

  let out = value
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');

  out = out.replace(/-{5}BEGIN[\s\S]*?-{5}END[^\n]*/g, '[REDACTED_KEY]');
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(
    /\b(token|familyKey|masterKey|relayToken|password|passphrase|secret|privateKey|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*([:=])\s*["']?[^"',&\s}\]]+/gi,
    '$1$2[REDACTED]',
  );
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
  out = out.replace(/\b[A-Fa-f0-9]{32,}\b/g, '[REDACTED_HEX]');
  out = out.replace(/[A-Za-z0-9+/=_-]{40,}/g, '[REDACTED_BLOB]');

  return out;
}

function sanitizeText(value, maxLen, allowNewlines = false) {
  if (typeof value !== 'string') return '';
  let out = redact(value);
  if (!allowNewlines) {
    out = out.replace(/[\r\n\t]+/g, ' ');
  }
  return out.trim().slice(0, maxLen);
}

function normalizePlatform(value) {
  const raw = typeof value === 'string' ? value.toLowerCase() : '';
  return raw === 'android' || raw === 'ios' ? raw : 'unknown';
}

function normalizeBool(value) {
  return value === true || value === 'true' || value === 1;
}

function normalizeTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const out = sanitizeText(value, 40);
    return out || undefined;
  }
  return undefined;
}

function normalizeBreadcrumb(raw) {
  if (!isObject(raw)) return null;
  const out = {};
  const t = normalizeTimestamp(raw.t);
  if (t !== undefined) out.t = t;
  const kind = sanitizeText(raw.kind, 32);
  if (kind) out.kind = kind;
  const screen = sanitizeText(raw.screen, 64);
  if (screen) out.screen = screen;
  const id = sanitizeText(raw.id, 80);
  if (id) out.id = id;
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeBreadcrumbs(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(normalizeBreadcrumb)
    .filter(Boolean)
    .slice(-MAX_BREADCRUMBS);
}

function normalizeScreenshot(raw) {
  if (typeof raw !== 'string') return null;
  let encoded = raw.trim();
  const dataUrl = /^data:image\/jpeg;base64,/i.exec(encoded);
  if (dataUrl) encoded = encoded.slice(dataUrl[0].length);
  encoded = encoded.replace(/\s+/g, '');
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;

  const decoded = Buffer.from(encoded, 'base64');
  if (decoded.length === 0 || decoded.length > MAX_SCREENSHOT_BYTES) return null;
  if (decoded.length < 3 || decoded[0] !== 0xff || decoded[1] !== 0xd8 || decoded[2] !== 0xff) {
    return null;
  }
  return encoded;
}

/**
 * Validate and sanitize a feedback report. Returns null when invalid.
 * @param {unknown} body
 */
function validateFeedback(body) {
  if (!isObject(body)) return null;

  if (typeof body.message !== 'string') return null;
  const rawMessage = body.message.trim();
  if (!rawMessage || rawMessage.length > MAX_MESSAGE_CHARS) return null;
  if (!CATEGORIES.has(body.category)) return null;

  const message = sanitizeText(rawMessage, MAX_MESSAGE_CHARS, true);
  if (!message) return null;

  let screenshot;
  if (body.screenshot !== undefined && body.screenshot !== null && body.screenshot !== '') {
    const normalized = normalizeScreenshot(body.screenshot);
    if (normalized === null) return null;
    screenshot = normalized;
  }

  return {
    message,
    category: body.category,
    screenshot,
    appVersion: sanitizeText(body.appVersion, 32),
    buildNumber: sanitizeText(body.buildNumber, 32),
    runtimeVersion: sanitizeText(body.runtimeVersion, 64),
    platform: normalizePlatform(body.platform),
    testerBuild: normalizeBool(body.testerBuild),
    screen: sanitizeText(body.screen, 64),
    breadcrumbs: normalizeBreadcrumbs(body.breadcrumbs),
  };
}

function normalizeEvent(raw) {
  if (!isObject(raw)) return null;
  const type = raw.type;
  if (!EVENT_TYPES.has(type)) return null;

  const allowed = EVENT_FIELDS[type];
  const out = { type };

  for (const field of allowed) {
    if (field === 'type') continue;

    if (field === 'breadcrumbs') {
      if (type === 'crash') out.breadcrumbs = normalizeBreadcrumbs(raw.breadcrumbs);
      continue;
    }

    if (field === 'platform') {
      if (raw.platform !== undefined) out.platform = normalizePlatform(raw.platform);
      continue;
    }

    if (field === 'ts') {
      const ts = normalizeTimestamp(raw.ts);
      if (ts !== undefined) out.ts = ts;
      continue;
    }

    if (BOOL_FIELDS.has(field)) {
      if (raw[field] !== undefined) out[field] = normalizeBool(raw[field]);
      continue;
    }

    if (NUMBER_FIELDS.has(field)) {
      if (typeof raw[field] === 'number' && Number.isFinite(raw[field])) {
        out[field] = raw[field];
      }
      continue;
    }

    const maxLen = STRING_FIELDS[field];
    if (maxLen === undefined) continue;
    const allowNewlines = field === 'stack' || field === 'message';
    const value = sanitizeText(raw[field], maxLen, allowNewlines);
    if (value) out[field] = value;
  }

  return out;
}

/**
 * Validate a diagnostics batch (array or `{ events: [...] }`).
 * Returns null when the batch or any event is invalid.
 * @param {unknown} body
 */
function validateDiagnostics(body) {
  let events;
  if (Array.isArray(body)) {
    events = body;
  } else if (isObject(body) && Array.isArray(body.events)) {
    events = body.events;
  } else {
    return null;
  }

  if (events.length > MAX_EVENTS) return null;

  const out = [];
  for (const raw of events) {
    const event = normalizeEvent(raw);
    if (!event) return null;
    out.push(event);
  }
  return out;
}

function normalizeStackFrame(line) {
  return String(line)
    .replace(/\?[^\s)]*/g, '')
    .replace(/([^\s():]+):\d+(?::\d+)?/g, '$1')
    .replace(/[-.][0-9a-f]{6,}(?=\.(?:js|mjs|cjs|jsx|tsx?|bundle)\b)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Stable grouping key. Crashes hash the error name plus the top three stack
 * frames with line/column numbers and bundler file hashes removed.
 * @param {unknown} event
 */
function fingerprint(event) {
  if (!isObject(event)) return '';

  if (event.type === 'crash') {
    const frames = String(event.stack || '')
      .split('\n')
      .filter((line) => /\bat\s/.test(line))
      .slice(0, 3)
      .map(normalizeStackFrame);
    const basis = [String(event.name || ''), ...frames].join('\n');
    return crypto.createHash('sha256').update(basis).digest('hex');
  }

  if (event.type === 'interaction') {
    return [event.screen || '', event.control || '', event.kind || ''].join('|');
  }

  return [event.type || '', event.screen || '', event.control || '', event.kind || ''].join('|');
}

module.exports = {
  validateFeedback,
  validateDiagnostics,
  redact,
  fingerprint,
};
