/**
 * Lightweight client error journal. Catches render crashes (via error boundaries),
 * uncaught errors and unhandled promise rejections, keeps the last entries in
 * localStorage so the user can see / copy what went wrong from Ayar → Sistem Durumu.
 */
export interface ClientErrorEntry {
  at: number;
  source: 'render' | 'window' | 'promise' | 'chunk';
  module?: string;
  message: string;
  stack?: string;
  count: number;
}

const KEY = 'nexus_qe_error_log_v1';
const MAX = 40;
type Listener = (entries: ClientErrorEntry[]) => void;
const listeners = new Set<Listener>();

function read(): ClientErrorEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(entries: ClientErrorEntry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX)));
  } catch {
    /* quota or private mode: ignore */
  }
  listeners.forEach((l) => {
    try {
      l(entries);
    } catch {
      /* ignore */
    }
  });
}

export function getErrorLog(): ClientErrorEntry[] {
  return read();
}

export function clearErrorLog(): void {
  write([]);
}

export function subscribeErrorLog(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function toMessage(err: unknown): { message: string; stack?: string } {
  if (err instanceof Error) return { message: err.message || err.name, stack: err.stack?.slice(0, 1200) };
  if (typeof err === 'string') return { message: err };
  try {
    return { message: JSON.stringify(err).slice(0, 400) };
  } catch {
    return { message: String(err) };
  }
}

export function recordClientError(
  err: unknown,
  source: ClientErrorEntry['source'],
  module?: string
): void {
  const { message, stack } = toMessage(err);
  if (!message) return;
  const entries = read();
  const now = Date.now();
  const dup = entries.find((e) => e.message === message && e.module === module && now - e.at < 10 * 60_000);
  if (dup) {
    dup.count += 1;
    dup.at = now;
    write([dup, ...entries.filter((e) => e !== dup)]);
    return;
  }
  write([{ at: now, source, module, message: message.slice(0, 500), stack, count: 1 }, ...entries]);
}

/** Network noise that is already handled by fallbacks and should not alarm the user. */
const BENIGN = [
  /Failed to fetch/i,
  /NetworkError/i,
  /Load failed/i,
  /AbortError/i,
  /signal is aborted/i,
  /The operation was aborted/i,
  /timed? ?out/i,
  /ResizeObserver loop/i,
  /HTTP 4\d\d|HTTP 5\d\d/,
];

export function isBenignError(err: unknown): boolean {
  const { message } = toMessage(err);
  return BENIGN.some((re) => re.test(message));
}

export function isChunkLoadError(err: unknown): boolean {
  const { message } = toMessage(err);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk/i.test(
    message
  );
}

const RELOAD_FLAG = 'nexus_qe_chunk_reload_at';

/** After a redeploy, an open tab can request old asset hashes: reload once to pick up the new build. */
export function reloadOnceForChunkError(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_FLAG) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOAD_FLAG, String(Date.now()));
  } catch {
    /* ignore */
  }
  window.location.reload();
  return true;
}

let installed = false;
export function installGlobalErrorHandlers(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (ev) => {
    // Resource load errors (img/script) bubble here without an error object.
    const err = ev.error ?? ev.message;
    if (!err) return;
    if (isChunkLoadError(err)) {
      recordClientError(err, 'chunk');
      reloadOnceForChunkError();
      return;
    }
    if (isBenignError(err)) return;
    recordClientError(err, 'window');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const err = ev.reason;
    if (isChunkLoadError(err)) {
      recordClientError(err, 'chunk');
      ev.preventDefault();
      reloadOnceForChunkError();
      return;
    }
    // Background fetch failures are already handled by data-source fallbacks;
    // keep them out of the console noise and out of the journal.
    if (isBenignError(err)) {
      ev.preventDefault();
      return;
    }
    recordClientError(err, 'promise');
  });
}
