/**
 * In-memory ring buffer of the last 50 app events (screen views, tracked
 * presses, errors) plus a best-effort copy on disk.
 *
 * The disk copy exists only for the unclean-exit heuristic: if the app dies
 * without going to the background, the next launch restores the last saved
 * crumbs and sends them with the crash event. It is persisted every 10 s and
 * whenever the current screen changes, so a native crash loses at most a few
 * seconds of context.
 */

export interface Breadcrumb {
  t: number;
  kind: string;
  screen: string;
  id?: string;
}

export const MAX_BREADCRUMBS = 50;
const STORAGE_KEY = 'pantryrun.diagnostics.breadcrumbs';
const PERSIST_INTERVAL_MS = 10_000;

let buffer: Breadcrumb[] = [];
let currentScreen = '';
let restored = false;
let persistTimer: ReturnType<typeof setInterval> | null = null;

interface Store {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync?: (key: string) => Promise<void>;
}

function getStore(): Store {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('expo-secure-store') as Store;
}

function clean(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.slice(0, maxLen) : '';
}

function normalize(raw: unknown): Breadcrumb | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<Breadcrumb>;
  const kind = clean(value.kind, 32);
  const screen = clean(value.screen, 64);
  if (!kind || !screen) return null;
  const id = clean(value.id, 80);
  return {
    t: typeof value.t === 'number' && Number.isFinite(value.t) ? value.t : Date.now(),
    kind,
    screen,
    ...(id ? { id } : {}),
  };
}

/** Append one breadcrumb, dropping the oldest when the buffer is full. */
export function addBreadcrumb(kind: string, screen: string, id?: string, t?: number): Breadcrumb {
  const crumb: Breadcrumb = {
    t: typeof t === 'number' ? t : Date.now(),
    kind: clean(kind, 32) || 'event',
    screen: clean(screen, 64),
    ...(id ? { id: clean(id, 80) } : {}),
  };
  buffer.push(crumb);
  if (buffer.length > MAX_BREADCRUMBS) {
    buffer.splice(0, buffer.length - MAX_BREADCRUMBS);
  }
  return crumb;
}

/** The last 50 breadcrumbs, oldest first. */
export function snapshot(): Breadcrumb[] {
  return buffer.map((crumb) => ({ ...crumb }));
}

export function getScreen(): string {
  return currentScreen;
}

/** Record a screen view and persist immediately. No-op for the same screen. */
export function setScreen(screen: string): void {
  const name = clean(screen, 64);
  if (!name || name === currentScreen) return;
  currentScreen = name;
  addBreadcrumb('screen', name);
  void persist();
}

/** Best-effort write of the in-memory buffer to disk. */
export async function persist(): Promise<void> {
  try {
    await getStore().setItemAsync(STORAGE_KEY, JSON.stringify(buffer));
  } catch {
    // Diagnostics must never break the app.
  }
}

/** Load the persisted buffer once, e.g. at launch before recording new crumbs. */
export async function restore(): Promise<void> {
  if (restored) return;
  restored = true;
  try {
    const raw = await getStore().getItemAsync(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const loaded = parsed
      .map(normalize)
      .filter((crumb): crumb is Breadcrumb => crumb !== null)
      .slice(-MAX_BREADCRUMBS);
    if (buffer.length === 0) buffer = loaded;
  } catch {
    // A corrupt or unavailable store just means no restore.
  }
}

/** Persist the buffer every `intervalMs` (10 s by default). */
export function startPersistence(intervalMs = PERSIST_INTERVAL_MS): () => void {
  stopPersistence();
  persistTimer = setInterval(() => {
    void persist();
  }, intervalMs);
  return stopPersistence;
}

export function stopPersistence(): void {
  if (persistTimer) {
    clearInterval(persistTimer);
    persistTimer = null;
  }
}

export function _resetBreadcrumbsForTests(): void {
  stopPersistence();
  buffer = [];
  currentScreen = '';
  restored = false;
}
