const fs = require('fs');
const os = require('os');
const path = require('path');

const { createGithubReporter } = require('./lib/github-reports');

const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gh-reports-'));
}

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function mockFetch(route) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const call = {
      url,
      method: opts.method || 'GET',
      body: opts.body ? JSON.parse(opts.body) : null,
    };
    calls.push(call);
    return route(call);
  };
  return { calls, fetchImpl };
}

function readQueue(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'github-report-queue.json'), 'utf8'));
  } catch {
    return [];
  }
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test('commits the screenshot and opens a feedback issue', async () => {
  const dir = tmpDir();
  let issueNumber = 0;
  const { calls, fetchImpl } = mockFetch((call) => {
    if (call.method === 'PUT' && call.url.includes('/contents/screenshots/')) {
      return response(201, { content: { path: 'ok' } });
    }
    if (call.method === 'POST' && call.url.endsWith('/issues')) {
      issueNumber += 1;
      return response(201, { number: issueNumber });
    }
    return response(200, {});
  });
  const reporter = createGithubReporter({
    token: 'token',
    repo: 'acme/reports',
    dataDir: dir,
    fetchImpl,
    now: () => Date.UTC(2026, 11, 12),
  });

  await reporter.reportFeedback({
    message: 'Save did nothing',
    category: 'bug',
    screenshot: JPEG_BASE64,
    appVersion: '1.31.0',
    platform: 'android',
    breadcrumbs: [{ t: 1, kind: 'press', screen: 'Edit', id: 'list.addItem' }],
  });

  expect(calls).toHaveLength(2);
  expect(calls[0].method).toBe('PUT');
  expect(calls[0].url).toMatch(/\/repos\/acme\/reports\/contents\/screenshots\/2026-12\/[a-f0-9]+\.jpg$/);
  expect(calls[0].body.content).toBe(JPEG_BASE64);

  expect(calls[1].method).toBe('POST');
  expect(calls[1].url).toMatch(/\/repos\/acme\/reports\/issues$/);
  expect(calls[1].body.labels).toEqual(['feedback', 'needs-triage', 'bug']);
  expect(calls[1].body.body).toContain('screenshots/2026-12/');
  expect(readQueue(dir)).toEqual([]);

  cleanup(dir);
});

test('opens one issue per fingerprint, then comments at most hourly with an occurrence count', async () => {
  const dir = tmpDir();
  let clock = Date.UTC(2026, 11, 12, 8, 0, 0);
  const { calls, fetchImpl } = mockFetch((call) => {
    if (call.method === 'POST' && call.url.endsWith('/issues')) {
      return response(201, { number: 42 });
    }
    if (call.method === 'POST' && call.url.endsWith('/comments')) {
      return response(201, {});
    }
    if (call.method === 'PATCH' && call.url.endsWith('/issues/42')) {
      return response(200, {});
    }
    return response(200, {});
  });
  const reporter = createGithubReporter({
    token: 'token',
    repo: 'acme/reports',
    dataDir: dir,
    fetchImpl,
    now: () => clock,
  });
  const event = {
    type: 'crash',
    name: 'TypeError',
    message: 'boom',
    stack: 'at foo (App.ts:1)',
    screen: 'List',
    appVersion: '1.31.0',
  };

  await reporter.reportGrouped(event, 'fp1');
  expect(calls).toHaveLength(1);
  expect(calls[0].body.labels).toEqual(['crash', 'needs-triage']);

  clock += 10 * 60 * 1000;
  await reporter.reportGrouped(event, 'fp1');
  expect(calls).toHaveLength(1);

  clock += 61 * 60 * 1000;
  await reporter.reportGrouped(event, 'fp1');
  expect(calls).toHaveLength(3);

  const comment = calls.find((call) => call.url.endsWith('/comments'));
  const patch = calls.find((call) => call.method === 'PATCH');
  expect(comment.url).toMatch(/\/issues\/42\/comments$/);
  expect(comment.body.body).toContain('**2** more times');
  expect(patch.body.title).toContain('(x3)');

  cleanup(dir);
});

test('queues a report on 503 and sends it on retry', async () => {
  const dir = tmpDir();
  let failing = true;
  let issues = 0;
  const { calls, fetchImpl } = mockFetch((call) => {
    if (call.method === 'POST' && call.url.endsWith('/issues')) {
      if (failing) return response(503, { message: 'unavailable' });
      issues += 1;
      return response(201, { number: issues });
    }
    return response(200, {});
  });
  const reporter = createGithubReporter({
    token: 'token',
    repo: 'acme/reports',
    dataDir: dir,
    fetchImpl,
  });

  await reporter.reportFeedback({ message: 'hi', category: 'idea' });
  expect(readQueue(dir)).toHaveLength(1);
  expect(issues).toBe(0);

  failing = false;
  await reporter.flushQueue();
  expect(issues).toBe(1);
  expect(readQueue(dir)).toEqual([]);
  expect(calls.filter((call) => call.method === 'POST')).toHaveLength(2);

  cleanup(dir);
});

test('never throws to callers when GitHub is unreachable', async () => {
  const dir = tmpDir();
  const reporter = createGithubReporter({
    token: 'token',
    repo: 'acme/reports',
    dataDir: dir,
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });

  await expect(
    reporter.reportFeedback({ message: 'x', category: 'bug' }),
  ).resolves.toBeUndefined();
  await expect(
    reporter.reportGrouped({ type: 'interaction', kind: 'rage-tap', screen: 'List' }, 'fp'),
  ).resolves.toBeUndefined();
  expect(readQueue(dir)).toHaveLength(2);

  cleanup(dir);
});
