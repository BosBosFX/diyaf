import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdapterFailure } from '../src/errors';
import { createAiGateway } from '../src/gateway';
import { createProviderRegistry } from '../src/registry';
import type { AdapterEvent, GatewayEvent, ProviderAdapter } from '../src/types';
import { collect, completed, creds, request, scripted, silentLogger } from './helpers';

function gw(adapter: ProviderAdapter, over: Partial<Parameters<typeof createAiGateway>[0]> = {}) {
  const sleeps: number[] = [];
  const gateway = createAiGateway({
    registry: createProviderRegistry([adapter]),
    credentials: { resolve: async () => creds() },
    logger: silentLogger,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0.5, // no jitter
    ...over,
  });
  return { gateway, sleeps };
}

const ok = (text: string) =>
  async function* (): AsyncIterable<AdapterEvent> {
    yield { type: 'text_delta', text };
    yield completed;
  };
const failing = (kind: Parameters<typeof createAdapterFailure>[0], extra = {}) =>
  // eslint-disable-next-line require-yield
  async function* (): AsyncIterable<AdapterEvent> {
    throw createAdapterFailure(kind, extra);
  };
const terminals = (ev: GatewayEvent[]) =>
  ev.filter((e) => e.type === 'completed' || e.type === 'failed');

afterEach(() => vi.useRealTimers());

describe('gateway stream', () => {
  it('streams text then exactly one completed with latency and attempts', async () => {
    const { gateway } = gw(scripted([ok('hello')]));
    const ev = await collect(gateway.stream(request()));
    expect(ev.map((e) => e.type)).toEqual(['text_delta', 'completed']);
    expect(ev[1]).toMatchObject({ type: 'completed', attempts: 1, providerRequestId: 'req_1' });
  });

  it('retries a retryable failure before any event (backoff 500, 1000) then succeeds', async () => {
    const a = scripted([failing('unavailable'), failing('rate_limited'), ok('x')]);
    const { gateway, sleeps } = gw(a);
    const ev = await collect(gateway.stream(request()));
    expect(a.calls).toBe(3);
    expect(sleeps).toEqual([500, 1000]);
    expect(terminals(ev)).toHaveLength(1);
    expect(ev.at(-1)).toMatchObject({ type: 'completed', attempts: 3 });
  });

  it('gives up after retries (2) with one failed event', async () => {
    const a = scripted([failing('unavailable')]);
    const { gateway } = gw(a);
    const ev = await collect(gateway.stream(request()));
    expect(a.calls).toBe(3);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      type: 'failed',
      attempts: 3,
      error: { kind: 'unavailable', retryable: true },
    });
  });

  it('does not retry non-retryable kinds', async () => {
    for (const kind of [
      'auth',
      'bad_request',
      'quota_exhausted',
      'model_not_found',
      'context_too_long',
    ] as const) {
      const a = scripted([failing(kind)]);
      const ev = await collect(gw(a).gateway.stream(request()));
      expect(a.calls).toBe(1);
      expect(ev[0]).toMatchObject({ type: 'failed', error: { kind, retryable: false } });
    }
  });

  it('never retries after text started (no duplicated text)', async () => {
    const a = scripted([
      async function* () {
        yield { type: 'text_delta', text: 'par' } as AdapterEvent;
        throw createAdapterFailure('unavailable');
      },
      ok('again'),
    ]);
    const ev = await collect(gw(a).gateway.stream(request()));
    expect(a.calls).toBe(1);
    expect(ev.map((e) => e.type)).toEqual(['text_delta', 'failed']);
  });

  it('never retries after a tool call was yielded', async () => {
    const a = scripted([
      async function* () {
        yield {
          type: 'tool_call',
          call: { callId: 'c', name: 't', argumentsJson: '{}' },
        } as AdapterEvent;
        throw createAdapterFailure('rate_limited');
      },
    ]);
    const ev = await collect(gw(a).gateway.stream(request()));
    expect(a.calls).toBe(1);
    expect(ev.at(-1)?.type).toBe('failed');
  });

  it('honours Retry-After up to 5 s, and does not retry above it', async () => {
    const a = scripted([failing('rate_limited', { retryAfterMs: 2000 }), ok('x')]);
    const r = gw(a);
    await collect(r.gateway.stream(request()));
    expect(r.sleeps).toEqual([2000]);

    const b = scripted([failing('rate_limited', { retryAfterMs: 6000 }), ok('x')]);
    const ev = await collect(gw(b).gateway.stream(request()));
    expect(b.calls).toBe(1);
    expect(ev[0]).toMatchObject({
      type: 'failed',
      error: { kind: 'rate_limited', retryAfterMs: 6000 },
    });
  });

  it('applies ±20 % jitter', async () => {
    const a = scripted([failing('unavailable'), ok('x')]);
    const low = gw(a, { random: () => 0 });
    await collect(low.gateway.stream(request()));
    expect(low.sleeps).toEqual([400]);
    const b = scripted([failing('unavailable'), ok('x')]);
    const high = gw(b, { random: () => 1 });
    await collect(high.gateway.stream(request()));
    expect(high.sleeps).toEqual([600]);
  });

  it('a non-AdapterFailure error is classified unknown, status errors by status', async () => {
    const a = scripted([
      // eslint-disable-next-line require-yield
      async function* () {
        throw new Error('boom: sk-leaked-key-9999');
      },
    ]);
    const ev = await collect(gw(a).gateway.stream(request()));
    expect(ev[0]).toMatchObject({ type: 'failed', error: { kind: 'unknown' } });
    expect(JSON.stringify(ev)).not.toContain('sk-leaked');

    const b = scripted([
      // eslint-disable-next-line require-yield
      async function* () {
        throw Object.assign(new Error('Incorrect API key provided: sk-abc***def'), { status: 401 });
      },
    ]);
    const evb = await collect(gw(b).gateway.stream(request()));
    expect(evb[0]).toMatchObject({ type: 'failed', error: { kind: 'auth', httpStatus: 401 } });
    expect(JSON.stringify(evb)).not.toContain('sk-');
  });

  it('a provider stream ending without a terminal event is unavailable', async () => {
    const a = scripted([
      async function* () {
        yield { type: 'text_delta', text: 'x' } as AdapterEvent;
      },
    ]);
    const ev = await collect(gw(a).gateway.stream(request()));
    expect(ev.at(-1)).toMatchObject({ type: 'failed', error: { kind: 'unavailable' } });
  });

  it('not_configured: null credentials, missing key, unknown adapter, resolver throwing', async () => {
    const adapter = scripted([ok('x')]);
    const cases = [
      async () => null,
      async () => creds({ apiKey: null }),
      async () => creds({ adapter: 'nope' }),
      async () => {
        throw new Error('db down');
      },
    ];
    for (const resolve of cases) {
      const ev = await collect(gw(adapter, { credentials: { resolve } }).gateway.stream(request()));
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({
        type: 'failed',
        error: { kind: 'not_configured', retryable: false },
      });
    }
    expect(adapter.calls).toBe(0);
  });

  it('a needsKey=false adapter works without a key', async () => {
    const a = scripted([ok('x')], { needsKey: false });
    const ev = await collect(
      gw(a, { credentials: { resolve: async () => creds({ apiKey: null }) } }).gateway.stream(
        request(),
      ),
    );
    expect(ev.at(-1)?.type).toBe('completed');
  });
});

describe('gateway timeouts and abort', () => {
  const never = () => new Promise<never>(() => undefined);

  it('first-byte timeout is retried, then reported as timeout', async () => {
    vi.useFakeTimers();
    const a = scripted([
      async function* () {
        await never();
        yield completed;
      },
    ]);
    const { gateway } = gw(a, {
      firstByteTimeoutMs: 1000,
      idleTimeoutMs: 5000,
      totalTimeoutMs: 60_000,
      sleep: async () => undefined,
    });
    const p = collect(gateway.stream(request()));
    await vi.advanceTimersByTimeAsync(5000);
    const ev = await p;
    expect(a.calls).toBe(3);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      type: 'failed',
      error: { kind: 'timeout', retryable: true },
      attempts: 3,
    });
  });

  it('idle timeout after text is a timeout failure without retry', async () => {
    vi.useFakeTimers();
    const a = scripted([
      async function* () {
        yield { type: 'text_delta', text: 'a' } as AdapterEvent;
        await never();
        yield completed;
      },
    ]);
    const { gateway } = gw(a, {
      firstByteTimeoutMs: 1000,
      idleTimeoutMs: 2000,
      totalTimeoutMs: 60_000,
    });
    const p = collect(gateway.stream(request()));
    await vi.advanceTimersByTimeAsync(3000);
    const ev = await p;
    expect(a.calls).toBe(1);
    expect(ev.map((e) => e.type)).toEqual(['text_delta', 'failed']);
    expect(ev[1]).toMatchObject({ error: { kind: 'timeout' } });
  });

  it('total timeout ends a slow trickle', async () => {
    vi.useFakeTimers();
    const a = scripted([
      async function* () {
        for (;;) {
          await new Promise((r) => setTimeout(r, 500));
          yield { type: 'text_delta', text: '.' } as AdapterEvent;
        }
      },
    ]);
    const { gateway } = gw(a, {
      firstByteTimeoutMs: 1000,
      idleTimeoutMs: 1000,
      totalTimeoutMs: 3000,
    });
    const p = collect(gateway.stream(request()));
    await vi.advanceTimersByTimeAsync(4000);
    const ev = await p;
    expect(ev.at(-1)).toMatchObject({ type: 'failed', error: { kind: 'timeout' } });
    expect(terminals(ev)).toHaveLength(1);
  });

  it('caller abort ends with failed/cancelled and aborts the adapter signal', async () => {
    let adapterSignal: AbortSignal | undefined;
    const a = scripted([
      async function* (ctx) {
        adapterSignal = ctx.signal;
        yield { type: 'text_delta', text: 'a' } as AdapterEvent;
        await never();
        yield completed;
      },
    ]);
    const ctl = new AbortController();
    const { gateway } = gw(a);
    const out: GatewayEvent[] = [];
    for await (const e of gateway.stream(request(), { signal: ctl.signal })) {
      out.push(e);
      if (e.type === 'text_delta') ctl.abort();
    }
    expect(out.map((e) => e.type)).toEqual(['text_delta', 'failed']);
    expect(out[1]).toMatchObject({ error: { kind: 'cancelled', retryable: false } });
    expect(adapterSignal?.aborted).toBe(true);
    expect(a.calls).toBe(1);
  });

  it('an already aborted signal yields one cancelled failure and never calls the adapter', async () => {
    const a = scripted([ok('x')]);
    const ctl = new AbortController();
    ctl.abort();
    const ev = await collect(gw(a).gateway.stream(request(), { signal: ctl.signal }));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ type: 'failed', error: { kind: 'cancelled' } });
    expect(a.calls).toBe(0);
  });

  it('breaking out of the loop aborts the adapter call', async () => {
    let adapterSignal: AbortSignal | undefined;
    const a = scripted([
      async function* (ctx) {
        adapterSignal = ctx.signal;
        yield { type: 'text_delta', text: 'a' } as AdapterEvent;
        yield { type: 'text_delta', text: 'b' } as AdapterEvent;
        yield completed;
      },
    ]);
    for await (const e of gw(a).gateway.stream(request())) {
      void e;
      break;
    }
    expect(adapterSignal?.aborted).toBe(true);
  });
});

describe('gateway misc', () => {
  it('lists adapters and logs no secrets', async () => {
    const a = scripted([failing('auth')]);
    const { gateway } = gw(a);
    expect(gateway.adapters()).toEqual([{ kind: 'test', displayName: 'Test', needsKey: true }]);
    silentLogger.lines.length = 0;
    await collect(
      gateway.stream(
        request({
          instructions: 'SECRET PROMPT',
          messages: [{ role: 'user', content: 'SECRET QUESTION' }],
        }),
      ),
    );
    const logged = JSON.stringify(silentLogger.lines);
    expect(logged).not.toContain('SECRET');
    expect(logged).not.toContain('sk-secret');
  });

  it('verify never throws and maps failures', async () => {
    const adapter: ProviderAdapter = {
      info: { kind: 'test', displayName: 'T', needsKey: true },
      stream: () => (async function* () {})(),
      verify: async (model) => {
        if (model === 'bad') throw createAdapterFailure('model_not_found', { httpStatus: 404 });
        if (model === 'boom') throw new Error('sk-leak');
      },
    };
    const { gateway } = gw(adapter);
    expect(await gateway.verify({ providerId: 'p1', model: null })).toMatchObject({
      ok: true,
      error: null,
    });
    expect(await gateway.verify({ providerId: 'p1', model: 'bad' })).toMatchObject({
      ok: false,
      error: { kind: 'model_not_found' },
    });
    const boom = await gateway.verify({ providerId: 'p1', model: 'boom' });
    expect(boom).toMatchObject({ ok: false, error: { kind: 'unknown' } });
    expect(JSON.stringify(boom)).not.toContain('sk-');
    const noCreds = createAiGateway({
      registry: createProviderRegistry([adapter]),
      credentials: { resolve: async () => null },
      logger: silentLogger,
    });
    expect(await noCreds.verify({ providerId: 'x', model: null })).toMatchObject({
      ok: false,
      error: { kind: 'not_configured' },
    });
  });

  it('registry rejects duplicates', () => {
    const a = scripted([ok('x')]);
    const r = createProviderRegistry([a]);
    expect(() => r.register(a)).toThrow(/already registered/);
    expect(r.get('test')).toBe(a);
  });
});
