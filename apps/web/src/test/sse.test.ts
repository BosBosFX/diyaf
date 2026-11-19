import {
  connectSse as realConnectSse,
  createSseParser,
  sseBackoffDelay,
  type SseConnection,
  type SseMessage,
  type SseOptions,
  type SseState,
} from '../lib/sse';
import { errorResponse, fakeSseFetch, flush, setOnline } from './sse-stream';

/** Every connection is closed after its test, even when an assertion failed mid-test. */
const open: SseConnection[] = [];
const connectSse = (o: SseOptions) => {
  const c = realConnectSse(o);
  open.push(c);
  return c;
};

afterEach(() => {
  for (const c of open.splice(0)) c.close();
  setOnline(true);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('createSseParser', () => {
  function parse(chunks: string[]) {
    const msgs: SseMessage[] = [];
    const comments: string[] = [];
    const p = createSseParser(
      (m) => msgs.push(m),
      (c) => comments.push(c),
    );
    for (const c of chunks) p.push(c);
    return { msgs, comments, p };
  }

  it('parses event names, JSON data and the default event name', () => {
    const { msgs } = parse(['event: hello\ndata: {"a":1}\n\ndata: plain\n\n']);
    expect(msgs).toEqual([
      { event: 'hello', data: '{"a":1}' },
      { event: 'message', data: 'plain' },
    ]);
  });

  it('joins multi-line data with \\n and strips only one leading space', () => {
    const { msgs } = parse(['data: line1\ndata:line2\ndata:  two spaces\n\n']);
    expect(msgs).toEqual([{ event: 'message', data: 'line1\nline2\n two spaces' }]);
  });

  it('handles events split across arbitrary chunk boundaries (byte by byte)', () => {
    const text = 'event: ticket\ndata: {"x":"ضياف"}\n\n: ping\n\nevent: b\ndata: 2\n\n';
    const { msgs, comments } = parse([...text]);
    expect(msgs).toEqual([
      { event: 'ticket', data: '{"x":"ضياف"}' },
      { event: 'b', data: '2' },
    ]);
    expect(comments).toEqual(['ping']);
  });

  it('accepts \\r\\n and \\r line endings, including \\r\\n split between chunks', () => {
    const { msgs } = parse(['event: a\r', '\ndata: 1\r', '\n\r', '\nevent: b\rdata: 2\r\r']);
    expect(msgs).toEqual([
      { event: 'a', data: '1' },
      { event: 'b', data: '2' },
    ]);
  });

  it('comments are reported, never dispatched; id/retry/unknown fields are ignored', () => {
    const { msgs, comments } = parse([
      ': ping\n\nid: 7\nretry: 10\nfoo: bar\nevent: x\ndata: 1\n\n',
    ]);
    expect(comments).toEqual(['ping']);
    expect(msgs).toEqual([{ event: 'x', data: '1' }]);
  });

  it('a blank line without data dispatches nothing and resets the event name', () => {
    const { msgs } = parse(['event: lonely\n\ndata: 1\n\n']);
    expect(msgs).toEqual([{ event: 'message', data: '1' }]);
  });

  it('reset() drops a half-received event', () => {
    const { msgs, p } = parse(['event: a\ndata: partial']);
    p.reset();
    p.push('\n\ndata: fresh\n\n');
    expect(msgs).toEqual([{ event: 'message', data: 'fresh' }]);
  });
});

describe('sseBackoffDelay', () => {
  it('doubles from 1 s, caps at 30 s, with ±20 % jitter', () => {
    const mid = () => 0.5;
    expect([1, 2, 3, 4, 5, 6, 7].map((a) => sseBackoffDelay(a, 1000, 30_000, mid))).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000,
    ]);
    expect(sseBackoffDelay(1, 1000, 30_000, () => 0)).toBe(800);
    expect(sseBackoffDelay(1, 1000, 30_000, () => 1)).toBe(1200);
  });
});

describe('connectSse', () => {
  function track() {
    const states: { state: SseState; attempt: number; code?: string }[] = [];
    const msgs: SseMessage[] = [];
    return {
      states,
      msgs,
      onMessage: (m: SseMessage) => msgs.push(m),
      onStateChange: (state: SseState, info: { attempt: number; error?: { code: string } }) =>
        states.push({ state, attempt: info.attempt, code: info.error?.code }),
    };
  }

  it('sends the device token in the Authorization header (never in the URL) and streams events', async () => {
    const f = fakeSseFetch();
    const t = track();
    const c = connectSse({ path: '/kds/stream', getToken: () => 'dvt_x', ...t });
    await flush();
    expect(f.calls[0]!.url).toBe('/api/v1/kds/stream');
    expect(f.calls[0]!.url).not.toContain('dvt_x');
    expect(f.last!.headers).toMatchObject({
      Accept: 'text/event-stream',
      Authorization: 'Bearer dvt_x',
    });
    expect(f.last!.init).toMatchObject({ cache: 'no-store', credentials: 'same-origin' });
    expect(c.state).toBe('open');
    f.last!.event('hello', { ok: 1 });
    f.last!.send(': ping\n\n');
    await flush();
    expect(t.msgs).toEqual([{ event: 'hello', data: '{"ok":1}' }]);
    c.close();
    expect(c.state).toBe('closed');
    expect(f.last!.aborted).toBe(true);
  });

  it('no token → unauthorized without any request', async () => {
    const f = fakeSseFetch();
    const t = track();
    const c = connectSse({ path: '/kds/stream', getToken: () => null, ...t });
    await flush();
    expect(f.fetch).not.toHaveBeenCalled();
    expect(c.state).toBe('unauthorized');
    c.close();
  });

  it('401/403 stop with the error and never retry (also not on `online`)', async () => {
    vi.useFakeTimers();
    const f = fakeSseFetch(() => errorResponse(401, 'DEVICE_REVOKED'));
    const t = track();
    const c = connectSse({ path: '/kds/stream', getToken: () => 'dvt', ...t });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.state).toBe('unauthorized');
    expect(t.states.at(-1)).toMatchObject({ state: 'unauthorized', code: 'DEVICE_REVOKED' });
    await vi.advanceTimersByTimeAsync(120_000);
    setOnline(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    // reconnectNow (e.g. after a re-registration) leaves the state
    c.reconnectNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    c.close();
  });

  it('5xx and network errors reconnect with exponential backoff; a message resets it', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter
    let fail = 3;
    const f = fakeSseFetch(() => {
      if (fail-- > 0) return fail % 2 ? errorResponse(503, 'INTERNAL') : new TypeError('offline');
      return 'stream';
    });
    const t = track();
    const c = connectSse({ path: '/kds/stream', getToken: () => 'dvt', ...t });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(c.state).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(999);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); // 1 s
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1); // 2 s
    expect(f.fetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(4000); // 4 s
    expect(f.fetch).toHaveBeenCalledTimes(4);
    expect(c.state).toBe('open');
    expect(t.states.filter((s) => s.state === 'reconnecting').map((s) => s.code)).toEqual([
      'NETWORK',
      'INTERNAL',
      'NETWORK',
    ]);

    // a message resets the backoff: the next drop retries after 1 s again
    f.last!.event('hello', {});
    await vi.advanceTimersByTimeAsync(0);
    f.last!.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.state).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.fetch).toHaveBeenCalledTimes(5);
    c.close();
  });

  it('a comment (ping) does not reset the backoff, but keeps the idle watchdog quiet', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const f = fakeSseFetch();
    const t = track();
    const c = connectSse({ path: '/s', getToken: () => 'dvt', idleTimeoutMs: 45_000, ...t });
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(20_000);
      f.last!.send(': ping\n\n');
    }
    expect(f.fetch).toHaveBeenCalledTimes(1); // 100 s alive thanks to pings
    await vi.advanceTimersByTimeAsync(45_000); // silence → abort + reconnect
    expect(f.streams[0]!.aborted).toBe(true);
    expect(c.state).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    // the first stream ended without any message: the next failure backs off to 2 s
    f.last!.end();
    await vi.advanceTimersByTimeAsync(1999);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.fetch).toHaveBeenCalledTimes(3);
    c.close();
  });

  it('offline aborts and waits; online reconnects at once', async () => {
    vi.useFakeTimers();
    const f = fakeSseFetch();
    const t = track();
    const c = connectSse({ path: '/s', getToken: () => 'dvt', ...t });
    await vi.advanceTimersByTimeAsync(0);
    expect(c.state).toBe('open');
    setOnline(false);
    expect(c.state).toBe('offline');
    expect(f.streams[0]!.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    setOnline(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(c.state).toBe('open');
    c.close();
  });

  it('starts offline when navigator.onLine is false', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const f = fakeSseFetch();
    const c = connectSse({ path: '/s', getToken: () => 'dvt', onMessage: () => undefined });
    await flush();
    expect(c.state).toBe('offline');
    expect(f.fetch).not.toHaveBeenCalled();
    c.close();
  });

  it('close() stops callbacks, listeners and timers; reconnectNow() replaces the stream', async () => {
    vi.useFakeTimers();
    const f = fakeSseFetch();
    const t = track();
    const c = connectSse({ path: '/s', getToken: () => 'dvt', ...t });
    await vi.advanceTimersByTimeAsync(0);
    c.reconnectNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.streams[0]!.aborted).toBe(true);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    // events of the replaced stream are never delivered
    f.streams[0]!.event('old', {});
    f.streams[1]!.event('new', {});
    await vi.advanceTimersByTimeAsync(0);
    expect(t.msgs.map((m) => m.event)).toEqual(['new']);

    const before = t.states.length;
    c.close();
    f.streams[1]!.event('late', {});
    setOnline(false);
    setOnline(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.msgs.map((m) => m.event)).toEqual(['new']);
    expect(t.states.length).toBe(before);
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });

  it('a message handler that closes the connection stops further dispatch from the same chunk', async () => {
    const f = fakeSseFetch();
    const seen: string[] = [];
    const c: { conn?: ReturnType<typeof connectSse> } = {};
    c.conn = connectSse({
      path: '/s',
      getToken: () => 'dvt',
      onMessage: (m) => {
        seen.push(m.event);
        c.conn!.close();
      },
    });
    await flush();
    f.last!.send('event: a\ndata: 1\n\nevent: b\ndata: 2\n\n');
    await flush();
    expect(seen).toEqual(['a']);
  });
});
