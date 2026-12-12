const fs = require('fs');
const os = require('os');
const path = require('path');

const { createFlowAggregator, isWeeklyReportDue } = require('./lib/flow-aggregate');
const { createGithubReporter } = require('./lib/github-reports');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'flow-aggregate-'));
}

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function mockFetch() {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const call = {
      url,
      method: opts.method || 'GET',
      body: opts.body ? JSON.parse(opts.body) : null,
    };
    calls.push(call);
    if (call.method === 'POST' && call.url.endsWith('/issues')) {
      return response(201, { number: 7 });
    }
    return response(200, {});
  };
  return { calls, fetchImpl };
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

// 2026-12-14 is a Monday. 09:00 UTC is the weekly report slot.
const MONDAY_0900 = Date.UTC(2026, 11, 14, 9, 0, 0);

function screenView(ts, route, previousRoute, extra = {}) {
  return { type: 'flow', kind: 'screen-view', ts, route, previousRoute, appVersion: '1.0', ...extra };
}

function flowEvents(base) {
  return [
    screenView(base, 'Home', ''),
    screenView(base + 2000, 'List', 'Home'),
    screenView(base + 3000, 'Home', 'List'),
    screenView(base + 4000, 'List', 'Home'),
    screenView(base + 10000, 'Home', 'List'),
    { type: 'flow', kind: 'press', ts: base + 11000, screen: 'List', control: 'list.addItem', appVersion: '1.0' },
    {
      type: 'flow',
      kind: 'press-error',
      ts: base + 12000,
      screen: 'List',
      control: 'list.addItem',
      appVersion: '1.0',
    },
    screenView(base + 13000, 'Settings', 'Home', { appVersion: '1.1' }),
  ];
}

test('aggregates a week of flow events and opens one flow issue on Monday 09:00', async () => {
  const dir = tmpDir();
  const { calls, fetchImpl } = mockFetch();
  const now = () => MONDAY_0900;
  const reporter = createGithubReporter({
    token: 'token',
    repo: 'acme/reports',
    dataDir: dir,
    fetchImpl,
    now,
  });
  const aggregator = createFlowAggregator({ dataDir: dir, reporter, now });

  aggregator.record(flowEvents(MONDAY_0900 - HOUR));

  await expect(aggregator.check()).resolves.toBe(true);

  expect(calls).toHaveLength(1);
  const issue = calls[0];
  expect(issue.method).toBe('POST');
  expect(issue.url).toMatch(/\/repos\/acme\/reports\/issues$/);
  expect(issue.body.labels).toEqual(['flow']);
  expect(issue.body.title).toBe('Flow report — week of 2026-12-14');

  const body = issue.body.body;
  // Screen views, grouped per app version.
  expect(body).toContain('## App version 1.0');
  expect(body).toContain('| Home | 3 |');
  expect(body).toContain('| List | 2 |');
  expect(body).toContain('## App version 1.1');
  expect(body).toContain('| Settings | 1 |');
  // Transitions.
  expect(body).toContain('| Home | List | 2 |');
  expect(body).toContain('| List | Home | 2 |');
  // Screens left within 5 s.
  expect(body).toContain('| Home | 2 |');
  expect(body).toContain('| List | 1 |');
  // Back-and-forth loops (A -> B -> A within 30 s).
  expect(body).toContain('| Home ↔ List | 3 |');
  // Only the failed tracked press is counted.
  expect(body).toContain('| list.addItem | 1 |');

  // Report resets the aggregate; the same slot does not report twice.
  expect(aggregator.snapshot()).toEqual([]);
  await expect(aggregator.check()).resolves.toBe(false);
  expect(calls).toHaveLength(1);

  cleanup(dir);
});

test('is due only on Monday at or after 09:00 UTC, once per week', () => {
  expect(isWeeklyReportDue(Date.UTC(2026, 11, 13, 10, 0, 0), null)).toBe(false); // Sunday
  expect(isWeeklyReportDue(Date.UTC(2026, 11, 14, 8, 59, 0), null)).toBe(false); // Monday before 09:00
  expect(isWeeklyReportDue(MONDAY_0900, null)).toBe(true);
  expect(isWeeklyReportDue(MONDAY_0900 + HOUR, MONDAY_0900)).toBe(false);
  expect(isWeeklyReportDue(MONDAY_0900 + 7 * DAY, MONDAY_0900)).toBe(true);
});

test('drops flow events older than the rolling 7-day window', async () => {
  const dir = tmpDir();
  const { calls, fetchImpl } = mockFetch();
  const now = () => MONDAY_0900;
  const reporter = createGithubReporter({
    token: 'token',
    repo: 'acme/reports',
    dataDir: dir,
    fetchImpl,
    now,
  });
  const aggregator = createFlowAggregator({ dataDir: dir, reporter, now });

  aggregator.record([screenView(MONDAY_0900 - 8 * DAY, 'Home', '')]);
  expect(aggregator.snapshot()).toEqual([]);

  await expect(aggregator.check()).resolves.toBe(false);
  expect(calls).toHaveLength(0);

  cleanup(dir);
});
