/**
 * GitHub issue writer for tester feedback and grouped diagnostics.
 *
 * Feedback screenshots are committed through the Contents API, then one issue
 * is opened per feedback report. Crashes and interaction problems are grouped
 * by fingerprint: the first occurrence opens an issue, later ones comment at
 * most once an hour and update an occurrence count in the title (or are
 * ignored when GitHub is unreachable, so a failure never throws to callers).
 *
 * Retryable failures (network, 5xx, 429) are queued in dataDir and retried
 * with exponential backoff. Failures are logged to stderr once they have
 * persisted for 24 hours, so reports are never dropped silently.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const API_BASE = 'https://api.github.com';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const RETRY_BASE_MS = 30 * 1000;
const RETRY_MAX_MS = 6 * HOUR_MS;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value));
}

function monthKey(ms) {
  return new Date(ms).toISOString().slice(0, 7);
}

function isRetryableStatus(status) {
  return status >= 500 || status === 429;
}

function failure(label, out) {
  const err = new Error(`${label} failed (${out.status})`);
  err.retryable = isRetryableStatus(out.status);
  return err;
}

function metadataTable(fields) {
  const rows = Object.entries(fields).filter(
    ([, value]) => value !== undefined && value !== null && value !== '',
  );
  if (rows.length === 0) return '';
  return [
    '| Field | Value |',
    '| --- | --- |',
    ...rows.map(([key, value]) => `| ${key} | ${value} |`),
  ].join('\n');
}

function breadcrumbBlock(crumbs) {
  if (!Array.isArray(crumbs) || crumbs.length === 0) return '';
  const lines = crumbs.map((c) =>
    ['-', c.t, c.kind, c.screen, c.id].filter((part) => part !== undefined && part !== '').join(' '),
  );
  return [
    `<details><summary>Breadcrumbs (${crumbs.length})</summary>`,
    '',
    lines.join('\n'),
    '',
    '</details>',
  ].join('\n');
}

function appMetadata(event) {
  return {
    Platform: event.platform,
    'App version': event.appVersion,
    Build: event.buildNumber,
    Runtime: event.runtimeVersion,
    'Tester build':
      event.testerBuild === undefined ? undefined : event.testerBuild ? 'yes' : 'no',
    Screen: event.screen,
    Kind: event.kind,
    Control: event.control,
    'Duration (ms)': event.duration,
    'Install id': event.installId,
  };
}

function createGithubReporter(options = {}) {
  const { token = '', repo = '', dataDir, fetchImpl, now } = options;
  const clock = typeof now === 'function' ? now : () => Date.now();
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : (...args) => globalThis.fetch(...args);
  const dir = dataDir || path.join(process.cwd(), 'data');
  fs.mkdirSync(dir, { recursive: true });

  const stateFile = path.join(dir, 'github-report-issues.json');
  const queueFile = path.join(dir, 'github-report-queue.json');
  const state = readJson(stateFile, {});

  let retryTimer = null;
  let draining = null;

  async function request(method, apiPath, body) {
    const res = await doFetch(`${API_BASE}${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'pantryrun-relay-reports',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    if (res && typeof res.json === 'function') {
      try {
        data = await res.json();
      } catch {
        data = null;
      }
    }
    return { ok: Boolean(res && res.ok), status: res ? res.status : 0, data };
  }

  function saveState() {
    writeJson(stateFile, state);
  }

  async function uploadScreenshot(feedback) {
    if (!feedback.screenshot) return null;
    const filePath = `screenshots/${monthKey(clock())}/${crypto
      .randomBytes(8)
      .toString('hex')}.jpg`;
    const out = await request('PUT', `/repos/${repo}/contents/${filePath}`, {
      message: 'Add tester feedback screenshot',
      content: feedback.screenshot,
    });
    if (!out.ok) throw failure('screenshot upload', out);
    return filePath;
  }

  function feedbackBody(feedback, screenshotPath) {
    const parts = [`**Category:** ${feedback.category}`, '', feedback.message];
    const meta = metadataTable({
      Platform: feedback.platform,
      'App version': feedback.appVersion,
      Build: feedback.buildNumber,
      Runtime: feedback.runtimeVersion,
      'Tester build': feedback.testerBuild ? 'yes' : undefined,
      Screen: feedback.screen,
    });
    if (meta) parts.push('', meta);
    if (screenshotPath) {
      const url = `https://github.com/${repo}/raw/HEAD/${screenshotPath}`;
      parts.push('', `![screenshot](${url})`, '', `Screenshot: \`${screenshotPath}\``);
    }
    const crumbs = breadcrumbBlock(feedback.breadcrumbs);
    if (crumbs) parts.push('', crumbs);
    return parts.join('\n');
  }

  function feedbackTitle(feedback) {
    const firstLine = feedback.message.split('\n')[0].slice(0, 80);
    return `Feedback (${feedback.category}): ${firstLine}`;
  }

  async function createFeedbackIssue(feedback, screenshotPath) {
    const out = await request('POST', `/repos/${repo}/issues`, {
      title: feedbackTitle(feedback),
      body: feedbackBody(feedback, screenshotPath),
      labels: ['feedback', 'needs-triage', feedback.category],
    });
    if (!out.ok) throw failure('issue create', out);
  }

  async function createFlowIssue(title, body) {
    const out = await request('POST', `/repos/${repo}/issues`, {
      title,
      body: body || '',
      labels: ['flow'],
    });
    if (!out.ok) throw failure('issue create', out);
  }

  async function runFeedbackJob(job) {
    let screenshotPath = job.screenshotPath || null;
    if (!screenshotPath) screenshotPath = await uploadScreenshot(job.feedback);
    try {
      await createFeedbackIssue(job.feedback, screenshotPath);
    } catch (err) {
      err.screenshotPath = screenshotPath;
      throw err;
    }
  }

  async function reportFeedback(feedback) {
    if (!repo || !feedback) return;
    let screenshotPath = null;
    try {
      screenshotPath = await uploadScreenshot(feedback);
      await createFeedbackIssue(feedback, screenshotPath);
    } catch (err) {
      queueFailure(err, {
        kind: 'feedback',
        feedback,
        screenshotPath,
        attempts: 0,
        firstFailedAt: clock(),
      });
    }
  }

  async function reportFlow(report) {
    if (!repo || !report || !report.title) return;
    try {
      await createFlowIssue(report.title, report.body);
    } catch (err) {
      queueFailure(err, {
        kind: 'flow',
        title: report.title,
        body: report.body,
        attempts: 0,
        firstFailedAt: clock(),
      });
    }
  }

  function typeLabel(event) {
    return event.type === 'crash' ? 'crash' : 'interaction';
  }

  function groupedTitle(event, count) {
    const base =
      event.type === 'crash'
        ? `Crash${event.screen ? ` in ${event.screen}` : ''}: ${event.name || 'Error'}`
        : `Interaction on ${event.screen || 'unknown'}: ${
            event.control || event.kind || 'press'
          }`;
    return count > 1 ? `${base} (x${count})` : base;
  }

  function groupedBody(event) {
    const parts = [`**Type:** ${typeLabel(event)}`];
    if (event.kind) parts.push(`**Kind:** ${event.kind}`);
    if (event.message) parts.push('', event.message);
    if (event.stack) parts.push('', '```', event.stack, '```');
    const meta = metadataTable(appMetadata(event));
    if (meta) parts.push('', meta);
    const crumbs = breadcrumbBlock(event.breadcrumbs);
    if (crumbs) parts.push('', crumbs);
    return parts.join('\n');
  }

  async function createGroupedIssue(event, fingerprint) {
    const title = groupedTitle(event, 1);
    const out = await request('POST', `/repos/${repo}/issues`, {
      title,
      body: groupedBody(event),
      labels: [typeLabel(event), 'needs-triage'],
    });
    if (!out.ok) throw failure('issue create', out);
    if (out.data && out.data.number) {
      state[fingerprint] = {
        issueNumber: out.data.number,
        count: 1,
        title,
        lastCommentAt: clock(),
        lastCommentedCount: 1,
      };
      saveState();
    }
  }

  async function addOccurrence(event, fingerprint, record) {
    record.count += 1;
    saveState();

    if (record.commenting) return;
    if (clock() - record.lastCommentAt < HOUR_MS) return;

    record.commenting = true;
    try {
      const newOccurrences = record.count - record.lastCommentedCount;
      const comment = [
        `Seen **${newOccurrences}** more time${newOccurrences === 1 ? '' : 's'}.`,
        '',
        metadataTable(appMetadata(event)),
      ]
        .filter(Boolean)
        .join('\n');
      const title = groupedTitle(event, record.count);

      const [commentOut, titleOut] = await Promise.all([
        request('POST', `/repos/${repo}/issues/${record.issueNumber}/comments`, {
          body: comment,
        }),
        request('PATCH', `/repos/${repo}/issues/${record.issueNumber}`, { title }),
      ]);
      if (!commentOut.ok) throw failure('comment', commentOut);
      if (!titleOut.ok) throw failure('title update', titleOut);

      record.lastCommentAt = clock();
      record.lastCommentedCount = record.count;
      record.title = title;
    } finally {
      record.commenting = false;
      saveState();
    }
  }

  async function applyGrouped(event, fingerprint) {
    const record = state[fingerprint];
    if (record) {
      try {
        await addOccurrence(event, fingerprint, record);
      } catch (err) {
        console.error(`[reports] grouped update failed: ${err.message}`);
      }
      return;
    }
    await createGroupedIssue(event, fingerprint);
  }

  async function reportGrouped(event, fingerprint) {
    if (!repo || !event || !fingerprint) return;
    try {
      await applyGrouped(event, fingerprint);
    } catch (err) {
      queueFailure(err, {
        kind: 'grouped',
        event,
        fingerprint,
        attempts: 0,
        firstFailedAt: clock(),
      });
    }
  }

  function queueFailure(err, job) {
    if (err && err.retryable === false) {
      console.error(`[reports] dropped ${job.kind} report: ${err.message}`);
      return;
    }
    try {
      const queue = readJson(queueFile, []);
      queue.push({ ...job, nextAttemptAt: clock() + RETRY_BASE_MS });
      writeJson(queueFile, queue);
      scheduleDrain(RETRY_BASE_MS);
      console.error(`[reports] queued ${job.kind} report: ${err.message}`);
    } catch (queueErr) {
      console.error(`[reports] failed to queue ${job.kind} report: ${queueErr.message}`);
    }
  }

  function scheduleDrain(delayMs) {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      drain().catch(() => {});
    }, Math.max(delayMs, 250));
    if (typeof retryTimer.unref === 'function') retryTimer.unref();
  }

  async function drain({ force = false } = {}) {
    if (draining) return draining;
    draining = (async () => {
      const queue = readJson(queueFile, []);
      if (queue.length === 0) return;
      const nowMs = clock();
      const remaining = [];

      for (const job of queue) {
        if (!force && (job.nextAttemptAt || 0) > nowMs) {
          remaining.push(job);
          continue;
        }
        try {
          if (job.kind === 'feedback') {
            await runFeedbackJob(job);
          } else if (job.kind === 'flow') {
            await createFlowIssue(job.title, job.body);
          } else {
            await applyGrouped(job.event, job.fingerprint);
          }
        } catch (err) {
          if (err && err.retryable === false) {
            console.error(`[reports] dropped ${job.kind} report: ${err.message}`);
            continue;
          }
          const firstFailedAt = job.firstFailedAt || nowMs;
          const elapsed = nowMs - firstFailedAt;
          if (elapsed >= DAY_MS) {
            console.error(
              `[reports] ${job.kind} report still failing after ${Math.round(
                elapsed / HOUR_MS,
              )}h: ${err.message}`,
            );
          }
          const attempts = (job.attempts || 0) + 1;
          remaining.push({
            ...job,
            screenshotPath: err.screenshotPath || job.screenshotPath,
            attempts,
            firstFailedAt,
            nextAttemptAt:
              nowMs + Math.min(RETRY_BASE_MS * 2 ** attempts, RETRY_MAX_MS),
          });
        }
      }

      writeJson(queueFile, remaining);
      if (remaining.length > 0) {
        const earliest = Math.min(...remaining.map((job) => job.nextAttemptAt || nowMs));
        scheduleDrain(earliest - nowMs);
      }
    })().finally(() => {
      draining = null;
    });
    return draining;
  }

  if (readJson(queueFile, []).length > 0) scheduleDrain(0);

  return {
    reportFeedback,
    reportFlow,
    reportGrouped,
    flushQueue() {
      return drain({ force: true });
    },
  };
}

module.exports = { createGithubReporter };
