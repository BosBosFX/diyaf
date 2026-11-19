import { KDS_STREAM_IDLE_TIMEOUT_MS } from '@diyaf/shared';
import { API_BASE, ApiError } from './api-client';
import type { ErrorCode } from './types';

/*
 * Fetch-based Server-Sent Events reader (M3.0 contract; offline-sync-engineer, M3.3b).
 * ARCHITECTURE §12.2, decisions #22/#86. `EventSource` cannot send headers and tokens never go in
 * URLs, so this uses fetch + ReadableStream with `Authorization: Bearer <device token>`.
 * Generic: it knows nothing about KDS events; feeds (sync/kds-feed.ts, sync/kitchen-feed.ts)
 * parse `data` with the shared zod schemas.
 *
 * Behaviour (connectSse):
 *  - GET `${API_BASE}${path}` with headers Accept: text/event-stream, Authorization (getToken()
 *    read at EVERY (re)connect; null token → state 'unauthorized', no request), cache 'no-store',
 *    credentials 'same-origin', an AbortController per attempt.
 *  - Non-2xx: parse the error envelope into ApiError. 401/403 → state 'unauthorized' with the
 *    error and NO automatic retry (the feed handles DEVICE_REVOKED via handleDeviceRevoked());
 *    429/5xx/network/stream end → reconnect with backoff.
 *  - Backoff: initialMs (1 000) × 2 per failed attempt, capped at maxMs (30 000), ±20 % jitter;
 *    reset to initialMs once a message (any event, not a comment) has been received.
 *  - Idle watchdog: no bytes (events or `: ping` comments) for idleTimeoutMs (45 000 =
 *    KDS_STREAM_IDLE_TIMEOUT_MS) → abort and reconnect.
 *  - Offline: on window 'offline' abort, state 'offline', no retries; on 'online' reconnect
 *    immediately with the backoff reset. navigator.onLine === false at start → 'offline'.
 *  - close(): abort, remove listeners and timers, state 'closed'; no further callbacks.
 *  - reconnectNow(): abort the current attempt/stream and connect immediately (backoff reset).
 * Parsing (createSseParser): UTF-8 streaming decode; lines split on \n, \r\n or \r; a line
 * starting with ':' is a comment (heartbeat: resets the watchdog, not dispatched); `event:` sets
 * the name, `data:` lines are joined with '\n' (one leading space after the colon is removed);
 * `id:`/`retry:` are ignored; a blank line dispatches when data is non-empty (default event name
 * 'message'), then resets name and data.
 */

export type SseState =
  | 'connecting' // request in flight
  | 'open' // 2xx received, stream reading
  | 'reconnecting' // waiting for the next attempt (backoff)
  | 'offline' // navigator offline; waits for 'online'
  | 'unauthorized' // 401/403 or no token; stopped until reconnectNow() / a new connectSse
  | 'closed'; // close() was called

export interface SseMessage {
  event: string;
  /** The raw data string (JSON for our streams). */
  data: string;
}

export interface SseOptions {
  /** Path under API_BASE, e.g. '/kds/stream'. */
  path: string;
  /** The device token; read at each (re)connect. */
  getToken: () => string | null;
  onMessage: (msg: SseMessage) => void;
  /** Every state change; `error` for 'unauthorized' and failed attempts. */
  onStateChange?: (state: SseState, info: { attempt: number; error?: ApiError }) => void;
  /** Default KDS_STREAM_IDLE_TIMEOUT_MS. */
  idleTimeoutMs?: number;
  /** Defaults { initialMs: 1000, maxMs: 30000 }. */
  backoff?: { initialMs?: number; maxMs?: number };
}

export interface SseConnection {
  readonly state: SseState;
  close(): void;
  reconnectNow(): void;
}

const DEFAULT_INITIAL_MS = 1_000;
const DEFAULT_MAX_MS = 30_000;
const JITTER = 0.2;

/** Backoff before reconnect attempt `attempt` (1-based): initial × 2^(attempt−1), capped, ±20 %. */
export function sseBackoffDelay(
  attempt: number,
  initialMs = DEFAULT_INITIAL_MS,
  maxMs = DEFAULT_MAX_MS,
  random: () => number = Math.random,
): number {
  const base = Math.min(maxMs, initialMs * 2 ** Math.max(0, attempt - 1));
  return Math.max(0, Math.round(base * (1 - JITTER + 2 * JITTER * random())));
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const j = (await res.json()) as {
      error?: { code?: ErrorCode; message?: string; details?: unknown; requestId?: string };
    };
    if (j.error) {
      return new ApiError(
        res.status,
        j.error.code ?? 'UNKNOWN',
        j.error.message ?? res.statusText,
        j.error.requestId,
        j.error.details,
      );
    }
  } catch {
    /* non-JSON body */
  }
  return new ApiError(res.status, res.status >= 500 ? 'INTERNAL' : 'UNKNOWN', res.statusText);
}

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Opens and maintains one SSE connection (behaviour above). */
export function connectSse(opts: SseOptions): SseConnection {
  const initialMs = opts.backoff?.initialMs ?? DEFAULT_INITIAL_MS;
  const maxMs = opts.backoff?.maxMs ?? DEFAULT_MAX_MS;
  const idleMs = opts.idleTimeoutMs ?? KDS_STREAM_IDLE_TIMEOUT_MS;

  let state: SseState = 'connecting';
  /** Failed attempts since the last received message (drives the backoff). */
  let failures = 0;
  /** Attempts made since the last received message (reported to onStateChange). */
  let attempt = 0;
  let closed = false;
  /** Bumped on every (re)connect/abort: callbacks of an older attempt are ignored. */
  let gen = 0;
  let ctrl: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const setState = (s: SseState, error?: ApiError) => {
    state = s;
    if (closed) return;
    opts.onStateChange?.(s, error ? { attempt, error } : { attempt });
  };

  const clearTimers = () => {
    if (retryTimer) clearTimeout(retryTimer);
    if (idleTimer) clearTimeout(idleTimer);
    retryTimer = null;
    idleTimer = null;
  };

  /** Invalidates the current attempt and aborts its request/stream. */
  const abortCurrent = () => {
    gen++;
    clearTimers();
    const c = ctrl;
    ctrl = null;
    c?.abort();
  };

  const scheduleRetry = (error: ApiError) => {
    abortCurrent();
    if (closed) return;
    if (isOffline()) {
      setState('offline');
      return;
    }
    failures++;
    setState('reconnecting', error);
    retryTimer = setTimeout(connect, sseBackoffDelay(failures, initialMs, maxMs));
  };

  const armIdle = (myGen: number) => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (myGen !== gen || closed) return;
      scheduleRetry(new ApiError(0, 'NETWORK', 'Stream idle timeout'));
    }, idleMs);
  };

  async function run(myGen: number, c: AbortController, token: string): Promise<void> {
    const stale = () => myGen !== gen || closed;
    let res: Response;
    try {
      res = await fetch(`${API_BASE}${opts.path}`, {
        method: 'GET',
        headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
        cache: 'no-store',
        credentials: 'same-origin',
        signal: c.signal,
      });
    } catch {
      if (!stale()) scheduleRetry(new ApiError(0, 'NETWORK', 'Network error'));
      return;
    }
    if (stale()) {
      void res.body?.cancel().catch(() => undefined);
      return;
    }
    if (!res.ok) {
      const err = await parseError(res);
      if (stale()) return;
      if (res.status === 401 || res.status === 403) {
        abortCurrent();
        setState('unauthorized', err);
        return;
      }
      scheduleRetry(err);
      return;
    }
    if (!res.body) {
      scheduleRetry(new ApiError(res.status, 'UNKNOWN', 'Empty stream body'));
      return;
    }

    setState('open');
    armIdle(myGen);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parser = createSseParser((msg) => {
      if (stale()) return;
      failures = 0;
      attempt = 0;
      opts.onMessage(msg);
    });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (stale()) {
          void reader.cancel().catch(() => undefined);
          return;
        }
        if (done) break;
        armIdle(myGen);
        parser.push(decoder.decode(value, { stream: true }));
      }
      parser.push(decoder.decode());
    } catch {
      /* aborted or the connection dropped: reconnect below */
    }
    if (!stale()) scheduleRetry(new ApiError(0, 'NETWORK', 'Stream ended'));
  }

  function connect(): void {
    abortCurrent();
    if (closed) return;
    if (isOffline()) {
      setState('offline');
      return;
    }
    const token = opts.getToken();
    if (!token) {
      setState('unauthorized', new ApiError(401, 'UNAUTHENTICATED', 'No device token'));
      return;
    }
    const myGen = gen;
    const c = new AbortController();
    ctrl = c;
    attempt++;
    setState('connecting');
    // A request that never answers is treated like a silent stream.
    armIdle(myGen);
    void run(myGen, c, token);
  }

  // 'unauthorized' is sticky: only reconnectNow() (e.g. after a re-registration) leaves it.
  const onOnline = () => {
    if (closed || state === 'unauthorized') return;
    failures = 0;
    attempt = 0;
    connect();
  };
  const onOffline = () => {
    if (closed || state === 'unauthorized') return;
    abortCurrent();
    setState('offline');
  };
  const hasWindow = typeof window !== 'undefined';
  if (hasWindow) {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  }

  connect();

  return {
    get state() {
      return state;
    },
    close() {
      if (closed) return;
      closed = true;
      abortCurrent();
      if (hasWindow) {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
      state = 'closed';
    },
    reconnectNow() {
      if (closed) return;
      failures = 0;
      attempt = 0;
      connect();
    },
  };
}

/**
 * Incremental parser: feed decoded text chunks of any size (events may span chunks); calls
 * `onMessage` per dispatched event and `onComment` per comment line (heartbeat).
 */
export function createSseParser(
  onMessage: (msg: SseMessage) => void,
  onComment?: (text: string) => void,
): { push(chunk: string): void; reset(): void } {
  let buf = '';
  let eventName = '';
  let data: string[] = [];
  /** The previous chunk ended with '\r': a leading '\n' belongs to that line break. */
  let skipLf = false;

  const line = (l: string) => {
    if (l === '') {
      if (data.length) onMessage({ event: eventName || 'message', data: data.join('\n') });
      eventName = '';
      data = [];
      return;
    }
    if (l.startsWith(':')) {
      onComment?.(l.slice(1).replace(/^ /, ''));
      return;
    }
    const i = l.indexOf(':');
    const field = i === -1 ? l : l.slice(0, i);
    let value = i === -1 ? '' : l.slice(i + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value;
    else if (field === 'data') data.push(value);
    // `id`, `retry` and unknown fields are ignored (decision #86: no Last-Event-ID).
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      if (skipLf) {
        skipLf = false;
        if (chunk.startsWith('\n')) chunk = chunk.slice(1);
      }
      buf += chunk;
      let start = 0;
      for (let i = 0; i < buf.length; i++) {
        const ch = buf[i];
        if (ch !== '\n' && ch !== '\r') continue;
        line(buf.slice(start, i));
        if (ch === '\r') {
          if (i + 1 < buf.length) {
            if (buf[i + 1] === '\n') i++;
          } else {
            skipLf = true;
          }
        }
        start = i + 1;
      }
      buf = buf.slice(start);
    },
    reset() {
      buf = '';
      eventName = '';
      data = [];
      skipLf = false;
    },
  };
}
