import { newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiUsage } from '../src/db/schema';
import { ask, createDemoCtx, parseSse, type DemoCtx } from './ai-helpers';

/** Real HTTP: streaming over the wire, client abort, the per-user rate limit and the concurrency guard. */
let c: DemoCtx;
let base = '';

beforeAll(async () => {
  c = await createDemoCtx('aistream', { AI_FAKE_DELAY_MS: '120', AI_ASK_RATE_LIMIT: '3' });
  await c.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = c.app.server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/api/v1`;
}, 300_000);
afterAll(async () => {
  await c.close();
});

const post = (token: string, id: string, question: string, signal?: AbortSignal) =>
  fetch(`${base}/ai/ask`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ id, question, history: [], branchId: null, locale: 'en' }),
    ...(signal ? { signal } : {}),
  });

describe('streaming over HTTP', () => {
  it('answers arrive as separate chunks over time (a real stream), ending with exactly one terminal event', async () => {
    const res = await post(c.tokens.owner, newId(), 'sales trend');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(res.headers.get('x-request-id')).toBeTruthy();
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    const stamps: number[] = [];
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      stamps.push(Date.now());
      text += dec.decode(value);
    }
    const events = parseSse(text);
    expect(events.filter((e) => e.type === 'done' || e.type === 'error')).toHaveLength(1);
    expect(events.at(-1)?.type).toBe('done');
    expect(events.filter((e) => e.type === 'delta').length).toBeGreaterThan(3);
    expect(stamps.length).toBeGreaterThan(3);
    expect(stamps.at(-1)! - stamps[0]!).toBeGreaterThan(200);
  });

  it('a client abort mid-answer cancels the provider call: the step gets a cancelled ledger row and the guards are released', async () => {
    const id = newId();
    const ctl = new AbortController();
    const res = await post(c.tokens.jeddah, id, 'sales trend', ctl.signal);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = '';
    while (!text.includes('event: delta')) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value);
    }
    ctl.abort();
    await reader.cancel().catch(() => undefined);
    let rows: (typeof aiUsage.$inferSelect)[] = [];
    for (let i = 0; i < 40 && !rows.some((r) => r.outcome === 'cancelled'); i++) {
      await new Promise((r) => setTimeout(r, 100));
      rows = await c.db.select().from(aiUsage).where(eq(aiUsage.requestId, id));
    }
    expect(rows.map((r) => r.outcome).sort()).toEqual(['cancelled', 'ok']);
    expect(rows.find((r) => r.outcome === 'cancelled')).toMatchObject({
      errorKind: 'cancelled',
      step: 2,
    });
    for (
      let i = 0;
      i < 20 && (c.app.ai.inflight.users.size > 0 || c.app.ai.inflight.tenants.size > 0);
      i++
    )
      await new Promise((r) => setTimeout(r, 50));
    expect(c.app.ai.inflight.users.size).toBe(0);
    expect(c.app.ai.inflight.tenants.size).toBe(0);
  });

  it('a second concurrent ask by the same user → 429 RATE_LIMITED ai_busy; a different user is fine', async () => {
    const first = await post(c.tokens.manager, newId(), 'sales trend');
    const reader = first.body!.getReader();
    await reader.read(); // the stream has started
    const second = await post(c.tokens.manager, newId(), 'sales');
    expect(second.status).toBe(429);
    expect(
      ((await second.json()) as { error: { code: string; details: unknown } }).error,
    ).toMatchObject({ code: 'RATE_LIMITED', details: { reason: 'ai_busy' } });
    const other = await post(c.tokens.owner, newId(), 'sales');
    expect(other.status).toBe(200);
    await other.text();
    for (;;) if ((await reader.read()).done) break;
  });

  it('the 4th ask within a minute by one user → 429 RATE_LIMITED ai_rate_limit with retryAfterS', async () => {
    // the owner already asked twice above; one more is allowed (limit 3 per minute)
    for (let i = 0; i < 1; i++)
      expect((await ask(c.app, c.tokens.owner, 'sales')).res.statusCode).toBe(200);
    const limited = await ask(c.app, c.tokens.owner, 'sales');
    expect(limited.res.statusCode).toBe(429);
    const err = limited.res.json().error as {
      code: string;
      details: { reason: string; retryAfterS: number };
    };
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.details.reason).toBe('ai_rate_limit');
    expect(err.details.retryAfterS).toBeGreaterThan(0);
  });

  it('a client that disconnects right after the headers aborts the ask: no provider call survives and the user is not stuck busy', async () => {
    const ctl = new AbortController();
    const res = await post(c.tokens.jeddah, newId(), 'sales trend', ctl.signal);
    expect(res.status).toBe(200);
    ctl.abort();
    for (let i = 0; i < 40 && c.app.ai.inflight.users.size > 0; i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(c.app.ai.inflight.users.size).toBe(0);
  });
});
