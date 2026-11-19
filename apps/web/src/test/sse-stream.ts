import { vi } from 'vitest';

/*
 * A fake `fetch` for SSE endpoints: every call gets a controllable ReadableStream body (or a
 * scripted error response). Aborting the request errors the stream, like a browser does.
 */

export interface FakeStream {
  url: string;
  headers: Record<string, string>;
  init: RequestInit;
  /** Write raw SSE text to the stream. */
  send(text: string): void;
  /** Convenience: `event: <name>\ndata: <json>\n\n`. */
  event(name: string, data: unknown): void;
  /** End the stream normally (server closed it). */
  end(): void;
  readonly aborted: boolean;
}

export type Responder = (
  call: number,
  init: RequestInit,
  url: string,
) => Response | Promise<Response> | 'stream' | Error;

export function fakeSseFetch(responder: Responder = () => 'stream') {
  const streams: FakeStream[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  const enc = new TextEncoder();

  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const r = await responder(calls.length, init, url);
    if (r instanceof Error) throw r;
    if (r !== 'stream') return r;
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    let aborted = false;
    let done = false;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
      cancel() {
        done = true;
      },
    });
    init.signal?.addEventListener('abort', () => {
      aborted = true;
      if (done) return;
      done = true;
      try {
        ctrl.error(new DOMException('aborted', 'AbortError'));
      } catch {
        /* already closed */
      }
    });
    const s: FakeStream = {
      url,
      headers: (init.headers ?? {}) as Record<string, string>,
      init,
      send(text) {
        if (!done) ctrl.enqueue(enc.encode(text));
      },
      event(name, data) {
        s.send(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
      },
      end() {
        if (done) return;
        done = true;
        ctrl.close();
      },
      get aborted() {
        return aborted;
      },
    };
    streams.push(s);
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    streams,
    calls,
    get last(): FakeStream | undefined {
      return streams[streams.length - 1];
    },
  };
}

export const errorResponse = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { code, message: code, requestId: 'r1' } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** Lets queued microtasks and stream reads run (real timers). */
export const flush = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

export function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}
