/**
 * Rolling seven-day flow analytics for tester diagnostics.
 *
 * Flow events are append-only on disk. At report time the last seven days are
 * grouped per app version into screen-view counts, screen transitions, screens
 * left quickly, back-and-forth loops and tracked-press failures. Every Monday
 * at 09:00 UTC the aggregator opens one "Flow report — week of <date>" issue
 * through the GitHub reporter, then clears its events.
 *
 * Events carry screen/route names, control ids and timings only; nothing the
 * app's diagnostics module has not already sanitized is interpreted here.
 */

const fs = require('fs');
const path = require('path');

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_MS = 7 * DAY_MS;
const QUICK_LEAVE_MS = 5000;
const LOOP_WINDOW_MS = 30 * 1000;
const TOP_N = 10;
const MONDAY = 1;
const REPORT_HOUR_UTC = 9;

// shortcut: cap stored flow events so disk use stays bounded; raise if traffic grows.
const MAX_EVENTS = 20000;

function emptyState() {
  return { events: [], lastReportAt: null };
}

function readState(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      events: Array.isArray(parsed.events) ? parsed.events : [],
      lastReportAt:
        typeof parsed.lastReportAt === 'number' ? parsed.lastReportAt : null,
    };
  } catch {
    return emptyState();
  }
}

function writeState(file, state) {
  fs.writeFileSync(file, JSON.stringify(state));
}

function normalizeTs(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function normalizeStored(raw, fallbackTs) {
  if (!raw || typeof raw !== 'object') return null;
  const text = (value) => (typeof value === 'string' ? value : '');
  return {
    ts: normalizeTs(raw.ts, fallbackTs),
    kind: text(raw.kind),
    screen: text(raw.screen),
    route: text(raw.route),
    previousRoute: text(raw.previousRoute),
    control: text(raw.control),
    appVersion: text(raw.appVersion) || 'unknown',
    installId: text(raw.installId),
    failed: raw.failed === true || raw.success === false,
  };
}

function screenOf(event) {
  return event.route || event.screen || 'unknown';
}

function isScreenView(event) {
  return (
    event.kind === 'screen-view' ||
    event.kind === 'screen_view' ||
    (event.kind === '' && Boolean(event.route))
  );
}

function isPressFailure(event) {
  return (
    event.failed === true ||
    event.kind === 'press-error' ||
    event.kind === 'press_failure' ||
    event.kind === 'press-failure'
  );
}

function increment(map, key, by = 1) {
  map[key] = (map[key] || 0) + by;
}

function normalizePair(a, b) {
  return [a, b].sort().join(' ↔ ');
}

function emptyVersion() {
  return {
    screenViews: {},
    transitions: {},
    quickLeaves: {},
    loops: {},
    pressFailures: {},
  };
}

/**
 * Group flow events into per-version counters. Pure; safe to call in tests.
 *
 * @param {Array<object>} events
 * @param {{ windowStart?: number, now?: number }} [window]
 */
function aggregateFlow(events, window = {}) {
  const windowStart = Number.isFinite(window.windowStart) ? window.windowStart : -Infinity;
  const now = Number.isFinite(window.now) ? window.now : Infinity;
  const versions = {};
  const streams = new Map();

  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue;
    if (event.ts < windowStart || event.ts > now) continue;

    const version = event.appVersion || 'unknown';
    if (!versions[version]) versions[version] = emptyVersion();
    const bucket = versions[version];

    if (isScreenView(event)) {
      increment(bucket.screenViews, screenOf(event));
      const key = `${event.installId || ''}\u0000${version}`;
      if (!streams.has(key)) streams.set(key, []);
      streams.get(key).push(event);
    }

    if (isPressFailure(event)) {
      increment(bucket.pressFailures, event.control || event.kind || 'unknown');
    }
  }

  for (const [key, rawStream] of streams) {
    const version = key.slice(key.indexOf('\u0000') + 1);
    const bucket = versions[version];
    const stream = rawStream.slice().sort((a, b) => a.ts - b.ts);

    for (let i = 0; i < stream.length; i++) {
      const event = stream[i];
      const screen = screenOf(event);
      const previous =
        event.previousRoute || (i > 0 ? screenOf(stream[i - 1]) : '');
      if (previous && previous !== screen) {
        increment(bucket.transitions, `${previous} → ${screen}`);
      }

      const next = stream[i + 1];
      if (
        next &&
        next.ts >= event.ts &&
        next.ts - event.ts <= QUICK_LEAVE_MS &&
        screenOf(next) !== screen
      ) {
        increment(bucket.quickLeaves, screen);
      }

      const third = stream[i + 2];
      if (third) {
        const a = screen;
        const b = screenOf(next);
        const c = screenOf(third);
        if (a === c && a !== b && third.ts - event.ts <= LOOP_WINDOW_MS) {
          increment(bucket.loops, normalizePair(a, b));
        }
      }
    }
  }

  return versions;
}

function topEntries(map, limit = TOP_N) {
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit);
}

function table(headers, rows) {
  const alignment = headers.map((_, index) => (index === 0 ? '---' : '---:'));
  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${alignment.join(' | ')} |`,
  ];
  if (rows.length === 0) {
    lines.push(`| _No data._ |${headers.slice(1).map(() => ' |').join('')}`);
    return lines.join('\n');
  }
  for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
  return lines.join('\n');
}

function isoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Build the markdown body for the weekly flow issue.
 * @param {ReturnType<typeof aggregateFlow>} versions
 */
function buildFlowSummary(versions) {
  const names = Object.keys(versions).sort();
  if (names.length === 0) return 'No flow events were recorded this week.';

  const parts = ['Rolling 7-day flow aggregate from tester diagnostics.'];
  for (const name of names) {
    const bucket = versions[name];
    parts.push(
      '',
      `## App version ${name}`,
      '',
      '### Screen views',
      '',
      table(
        ['Screen', 'Views'],
        topEntries(bucket.screenViews).map(([screen, count]) => [screen, count]),
      ),
      '',
      '### Top transitions',
      '',
      table(
        ['From', 'To', 'Count'],
        topEntries(bucket.transitions).map(([key, count]) => {
          const [from, to] = key.split(' → ');
          return [from, to, count];
        }),
      ),
      '',
      '### Screens left within 5 s',
      '',
      table(
        ['Screen', 'Left quickly'],
        topEntries(bucket.quickLeaves).map(([screen, count]) => [screen, count]),
      ),
      '',
      '### Back-and-forth loops (A→B→A within 30 s)',
      '',
      table(
        ['Screens', 'Loops'],
        topEntries(bucket.loops).map(([screens, count]) => [screens, count]),
      ),
      '',
      '### Tracked-press failures',
      '',
      table(
        ['Control', 'Failures'],
        topEntries(bucket.pressFailures).map(([control, count]) => [control, count]),
      ),
    );
  }
  return parts.join('\n');
}

/** Most recent Monday 09:00 UTC at or before `now` (or today's if it is Monday). */
function mondayNine(now) {
  const date = new Date(now);
  const day = date.getUTCDay();
  const diff = (day - MONDAY + 7) % 7;
  return Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() - diff,
    REPORT_HOUR_UTC,
    0,
    0,
    0,
  );
}

/**
 * True only on Monday at/after 09:00 UTC when no report has been sent since
 * that boundary. The hourly timer can therefore fire safely at any hour.
 */
function isWeeklyReportDue(now, lastReportAt) {
  const date = new Date(now);
  if (date.getUTCDay() !== MONDAY || date.getUTCHours() < REPORT_HOUR_UTC) {
    return false;
  }
  const boundary = mondayNine(now);
  return !(typeof lastReportAt === 'number' && lastReportAt >= boundary);
}

/**
 * Disk-backed aggregator. `record` appends sanitized flow events, `check` sends
 * the weekly report when due and then resets. Never throws to its caller.
 */
function createFlowAggregator(options = {}) {
  const { dataDir, reporter, now } = options;
  const clock = typeof now === 'function' ? now : () => Date.now();
  const dir = dataDir || path.join(process.cwd(), 'data');
  fs.mkdirSync(dir, { recursive: true });
  const stateFile = path.join(dir, 'flow-aggregate.json');
  let state = readState(stateFile);
  let reporting = false;

  function prune(at) {
    const cutoff = at - WINDOW_MS;
    state.events = state.events.filter((event) => event.ts >= cutoff);
    if (state.events.length > MAX_EVENTS) {
      state.events = state.events.slice(state.events.length - MAX_EVENTS);
    }
  }

  function record(events) {
    if (!Array.isArray(events) || events.length === 0) return;
    const at = clock();
    for (const raw of events) {
      const stored = normalizeStored(raw, at);
      if (stored) state.events.push(stored);
    }
    prune(at);
    try {
      writeState(stateFile, state);
    } catch (err) {
      console.error(`[reports] failed to persist flow events: ${err.message}`);
    }
  }

  async function check() {
    if (!reporter || typeof reporter.reportFlow !== 'function' || reporting) {
      return false;
    }
    const at = clock();
    if (!isWeeklyReportDue(at, state.lastReportAt)) return false;

    prune(at);
    if (state.events.length === 0) return false;

    reporting = true;
    try {
      const summary = buildFlowSummary(
        aggregateFlow(state.events, { windowStart: at - WINDOW_MS, now: at }),
      );
      await reporter.reportFlow({
        title: `Flow report — week of ${isoDate(at)}`,
        body: summary,
      });
      state = { events: [], lastReportAt: at };
      writeState(stateFile, state);
      return true;
    } catch (err) {
      console.error(`[reports] flow report failed: ${err.message}`);
      return false;
    } finally {
      reporting = false;
    }
  }

  return {
    record,
    check,
    snapshot: () => state.events.map((event) => ({ ...event })),
    lastReportAt: () => state.lastReportAt,
  };
}

module.exports = {
  createFlowAggregator,
  aggregateFlow,
  buildFlowSummary,
  isWeeklyReportDue,
  mondayNine,
};
