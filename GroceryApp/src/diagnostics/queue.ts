/**
 * Durable delivery queue for diagnostics events and user feedback.
 *
 * Events are batched (30 s or 50 events), crashes flush immediately, and
 * anything the relay cannot accept stays on disk. A failed flush retries with
 * exponential backoff; the queue holds at most 500 items, dropping the oldest
 * first so a long offline trip cannot grow without bound.
 */

import { getDiagnosticsConsent } from './consent';
import {
  sendDiagnostics as defaultSendDiagnostics,
  sendFeedback as defaultSendFeedback,
} from './transport';

export type DiagnosticsEventType = 'crash' | 'interaction' | 'flow';

export interface DiagnosticsEvent {
  type: DiagnosticsEventType;
  [key: string]: unknown;
}

export interface FeedbackReport {
  message: string;
  category?: string;
  [key: string]: unknown;
}

interface EventItem {
  id: string;
  kind: 'event';
  event: DiagnosticsEvent;
  createdAt: number;
}

interface FeedbackItem {
  id: string;
  kind: 'feedback';
  payload: FeedbackReport;
  createdAt: number;
}

type QueueItem = EventItem | FeedbackItem;

export const MAX_QUEUE_ITEMS = 500;
export const BATCH_SIZE = 50;
export const FLUSH_INTERVAL_MS = 30_000;
export const MAX_RETRY_DELAY_MS = 5 * 60_000;
const BASE_RETRY_DELAY_MS = 5_000;
const STORAGE_KEY = 'pantryrun.diagnostics.queue';

interface QueueStorage {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync?: (key: string) => Promise<void>;
}

export interface QueueDeps {
  sendDiagnostics?: (events: DiagnosticsEvent[]) => Promise<boolean>;
  sendFeedback?: (payload: FeedbackReport) => Promise<boolean>;
  now?: () => number;
  storage?: QueueStorage;
}

let deps: QueueDeps = {};
let items: QueueItem[] = [];
let loaded = false;
let flushing = false;
let attempts = 0;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let sequence = 0;

function getStore(): QueueStorage {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('expo-secure-store') as QueueStorage;
}

function storage(): QueueStorage {
  return deps.storage ?? getStore();
}

function isEventItem(item: QueueItem): item is EventItem {
  return item.kind === 'event';
}

function isFeedbackItem(item: QueueItem): item is FeedbackItem {
  return item.kind === 'feedback';
}

function isQueueItem(value: unknown): value is QueueItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as { id?: unknown; kind?: unknown };
  return typeof item.id === 'string' && (item.kind === 'event' || item.kind === 'feedback');
}

function nextId(): string {
  sequence += 1;
  return `${(deps.now?.() ?? Date.now()).toString(36)}-${sequence.toString(36)}`;
}

function trim(): void {
  if (items.length > MAX_QUEUE_ITEMS) {
    items = items.slice(items.length - MAX_QUEUE_ITEMS);
  }
}

function removeIds(ids: string[]): void {
  const drop = new Set(ids);
  items = items.filter((item) => !drop.has(item.id));
}

function countEvents(): number {
  return items.filter(isEventItem).length;
}

async function ensureLoaded(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await storage().getItemAsync(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    items = parsed.filter(isQueueItem).slice(-MAX_QUEUE_ITEMS);
  } catch {
    items = [];
  }
}

async function persist(): Promise<void> {
  try {
    await storage().setItemAsync(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Best effort: the in-memory queue still delivers during this session.
  }
}

/** Delay before retry number `attempt` (1-based), capped at 5 minutes. */
export function retryDelayMs(attempt: number): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 10));
  return Math.min(BASE_RETRY_DELAY_MS * 2 ** exponent, MAX_RETRY_DELAY_MS);
}

function clearRetryTimer(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry(): void {
  clearRetryTimer();
  const delay = retryDelayMs(attempts);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flush();
  }, delay);
}

/**
 * Send queued items. Successful batches are removed; a failure keeps the
 * remaining items on disk and schedules a backoff retry. Returns whether the
 * queue is now empty.
 */
export async function flush(): Promise<boolean> {
  if (flushing) return false;
  flushing = true;
  try {
    await ensureLoaded();

    // Consent may have been switched off after these events were queued:
    // never send diagnostics without it. Deliberately sent feedback still goes.
    if (!getDiagnosticsConsent() && items.some(isEventItem)) {
      items = items.filter(isFeedbackItem);
      await persist();
    }

    if (items.length === 0) {
      attempts = 0;
      return true;
    }

    const sendEvents =
      deps.sendDiagnostics ?? ((batch: DiagnosticsEvent[]) => defaultSendDiagnostics(batch));
    const sendOneFeedback =
      deps.sendFeedback ?? ((payload: FeedbackReport) => defaultSendFeedback(payload));

    while (true) {
      const batch = items.filter(isEventItem).slice(0, BATCH_SIZE);
      if (batch.length === 0) break;
      const ok = await sendEvents(batch.map((item) => item.event));
      if (!ok) {
        attempts += 1;
        scheduleRetry();
        return false;
      }
      removeIds(batch.map((item) => item.id));
      await persist();
    }

    while (true) {
      const feedback = items.filter(isFeedbackItem)[0];
      if (!feedback) break;
      const ok = await sendOneFeedback(feedback.payload);
      if (!ok) {
        attempts += 1;
        scheduleRetry();
        return false;
      }
      removeIds([feedback.id]);
      await persist();
    }

    attempts = 0;
    clearRetryTimer();
    return true;
  } finally {
    flushing = false;
  }
}

/** Queue diagnostics events; crashes flush right away. */
export async function enqueueDiagnostics(events: DiagnosticsEvent[]): Promise<void> {
  if (!Array.isArray(events) || events.length === 0 || !getDiagnosticsConsent()) return;
  await ensureLoaded();
  const now = deps.now?.() ?? Date.now();
  for (const event of events) {
    items.push({ id: nextId(), kind: 'event', event, createdAt: now });
  }
  trim();
  await persist();
  if (events.some((event) => event?.type === 'crash') || countEvents() >= BATCH_SIZE) {
    await flush();
  }
}

/** Queue a feedback report; a user who hits Send expects an immediate try. */
export async function enqueueFeedback(payload: FeedbackReport): Promise<void> {
  await ensureLoaded();
  items.push({
    id: nextId(),
    kind: 'feedback',
    payload,
    createdAt: deps.now?.() ?? Date.now(),
  });
  trim();
  await persist();
  await flush();
}

/** Start the 30 s flush timer. Returns a stop function. */
export function start(intervalMs = FLUSH_INTERVAL_MS): () => void {
  stop();
  flushTimer = setInterval(() => {
    void flush();
  }, intervalMs);
  return stop;
}

export function stop(): void {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  clearRetryTimer();
}

export function queueSize(): number {
  return items.length;
}

export function queueSnapshot(): QueueItem[] {
  return items.map((item) => ({ ...item }));
}

export function retryAttempts(): number {
  return attempts;
}

/** Test-only configuration; production uses the defaults above. */
export function configureQueue(next: QueueDeps): void {
  deps = { ...deps, ...next };
}

export async function _resetQueueForTests(): Promise<void> {
  stop();
  items = [];
  loaded = false;
  flushing = false;
  attempts = 0;
  sequence = 0;
  deps = {};
  try {
    const store = getStore();
    if (typeof store.deleteItemAsync === 'function') {
      await store.deleteItemAsync(STORAGE_KEY);
    }
  } catch {
    // No store in this environment.
  }
}
