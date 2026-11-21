import { kdsSnapshotSchema, kdsStatusResponseSchema, newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { branches, orderLines, orders, users } from '../src/db/schema';
import { DOMAIN_EVENT_CHANNEL, domainEvents, type DomainEvent } from '../src/services/events';
import { bearer, createTestApp, createTestTenant, registerDevice, type TestCtx } from './helpers';
import { api, errOf } from './m1-helpers';
import {
  addPosDevice,
  createFixture,
  makeLine,
  makeSettle,
  op,
  openShift,
  pushOps,
  upsertOp,
  type Fixture,
  type PosDevice,
} from './m2-helpers';

/*
 * M3.1: GET /kds/tickets, POST /kds/tickets/:orderId/status, GET /kds/stream (ARCHITECTURE
 * §12.1, §12.2). The stream is read over a real socket (app.listen on a random port + fetch).
 */
let ctx: TestCtx;
let base = '';
const opened: AbortController[] = [];

beforeAll(async () => {
  ctx = await createTestApp();
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = ctx.app.server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
afterAll(async () => {
  for (const ac of opened) ac.abort();
  await ctx.close();
});

const S1 = newId();
const S2 = newId();

interface Kit {
  fx: Fixture;
  kds: PosDevice;
}
async function kit(label: string): Promise<Kit> {
  const fx = await createFixture(ctx, label);
  await openShift(ctx, fx);
  const reg = await registerDevice(ctx.app, fx.ownerToken, 'kds', `KDS ${label}`);
  return {
    fx,
    kds: { id: reg.body.device.id, code: reg.body.device.code, token: reg.body.deviceToken },
  };
}

/** Pushes one open takeaway order with sent lines for the given stations (null = none). */
async function sendOrder(
  fx: Fixture,
  stations: (string | null)[],
  o: { id?: string; version?: number; ticketNo?: number; extra?: Record<string, unknown> } = {},
) {
  const id = o.id ?? newId();
  const lines = stations.map((st, i) =>
    makeLine(fx, id, { lineNo: i + 1, sent: true, over: { stationId: st } }),
  );
  const payload = {
    id,
    lines,
    version: o.version ?? 1,
    over: { ticketNo: o.ticketNo ?? 1, ...(o.extra ?? {}) },
  };
  const r = await pushOps(ctx.app, fx.dev, [upsertOp(fx, payload)]);
  expect(r.results[0]?.status).toBe('applied');
  return { id, lines };
}

const status = (k: Kit, orderId: string, body: Record<string, unknown>, token = k.kds.token) =>
  ctx.app.inject({
    method: 'POST',
    url: `${api}/kds/tickets/${orderId}/status`,
    headers: bearer(token),
    payload: { userId: k.fx.tenant.kitchenId, ...body },
  });

const tickets = (token: string, q = '') =>
  ctx.app.inject({ method: 'GET', url: `${api}/kds/tickets${q}`, headers: bearer(token) });

// ───────────────────────────── REST ─────────────────────────────

describe('GET /kds/tickets', () => {
  it('lists order x station tickets; station filter shows the station AND the null-station ticket', async () => {
    const k = await kit('T1');
    const a = await sendOrder(k.fx, [S1, S2, null]);
    const res = await tickets(k.kds.token);
    expect(res.statusCode).toBe(200);
    const snap = kdsSnapshotSchema.parse(res.json());
    expect(snap.tickets.map((t) => t.id).sort()).toEqual(
      [`${a.id}:${S1}`, `${a.id}:${S2}`, `${a.id}:none`].sort(),
    );
    expect(snap.tickets[0]).toMatchObject({
      orderId: a.id,
      status: 'new',
      branchId: k.fx.tenant.branchId,
    });
    expect(snap.recent).toEqual([]);
    const f = kdsSnapshotSchema.parse((await tickets(k.kds.token, `?stationId=${S1}`)).json());
    expect(f.tickets.map((t) => t.stationId).sort()).toEqual([S1, null].sort());
    // a POS device may read it too
    expect((await tickets(k.fx.dev.token)).statusCode).toBe(200);
  });

  it('auth: 401 without token, 403 for a user token; revoked device 401', async () => {
    const k = await kit('T2');
    expect((await ctx.app.inject({ method: 'GET', url: `${api}/kds/tickets` })).statusCode).toBe(
      401,
    );
    expect((await tickets(k.fx.ownerToken)).statusCode).toBe(403);
    await k.fx.A.post(`/devices/${k.kds.id}/revoke`);
    const r = await tickets(k.kds.token);
    expect(r.statusCode).toBe(401);
    expect(errOf(r).code).toBe('DEVICE_REVOKED');
  });

  it('only this tenant/branch, never cancelled or unsent orders; line removal drops the ticket', async () => {
    const k = await kit('T3');
    const other = await kit('T3-other');
    await sendOrder(other.fx, [S1]);
    const unsentId = newId();
    await pushOps(ctx.app, k.fx.dev, [
      upsertOp(k.fx, { id: unsentId, lines: [makeLine(k.fx, unsentId)], version: 1 }),
    ]);
    const a = await sendOrder(k.fx, [S1, S2]);
    const snap = kdsSnapshotSchema.parse((await tickets(k.kds.token)).json());
    expect(snap.tickets.map((t) => t.orderId)).toEqual([a.id, a.id]);
    // POS removes the S2 line (v2 without it)
    const first = a.lines[0]!;
    await pushOps(ctx.app, k.fx.dev, [upsertOp(k.fx, { id: a.id, lines: [first], version: 2 })]);
    const after = kdsSnapshotSchema.parse((await tickets(k.kds.token)).json());
    expect(after.tickets.map((t) => t.id)).toEqual([`${a.id}:${S1}`]);
    // cancel (sent order -> approver)
    await pushOps(ctx.app, k.fx.dev, [
      upsertOp(k.fx, {
        id: a.id,
        lines: [first],
        version: 3,
        status: 'cancelled',
        over: {
          cancelApprovedBy: k.fx.managerId,
          cancelledAt: new Date().toISOString(),
          cancelReason: 'x',
        },
      }),
    ]);
    expect(kdsSnapshotSchema.parse((await tickets(k.kds.token)).json()).tickets).toEqual([]);
  });
});

describe('POST /kds/tickets/:orderId/status', () => {
  it('forward-only and idempotent: preparing -> ready, repeats change nothing, never back', async () => {
    const k = await kit('S1');
    const a = await sendOrder(k.fx, [S1, S1]);
    const events: DomainEvent[] = [];
    const fn = (e: DomainEvent) => events.push(e);
    domainEvents.on(DOMAIN_EVENT_CHANNEL, fn);
    const [orderBefore] = await ctx.db.select().from(orders).where(eq(orders.id, a.id));

    const p = await status(k, a.id, { stationId: S1, status: 'preparing' });
    expect(p.statusCode).toBe(200);
    const body = kdsStatusResponseSchema.parse(p.json());
    expect(body.changedLineIds.sort()).toEqual(a.lines.map((l) => l.id).sort());
    expect(body.ticket.status).toBe('preparing');
    expect(body.ticket.lines.every((l) => l.preparingAt !== null && l.readyAt === null)).toBe(true);

    const again = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'preparing' })).json(),
    );
    expect(again.changedLineIds).toEqual([]);

    const ready = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'ready' })).json(),
    );
    expect(ready.changedLineIds).toHaveLength(2);
    expect(ready.ticket).toMatchObject({ status: 'ready' });
    expect(ready.ticket.readyAt).not.toBeNull();
    expect(ready.ticket.clearAt).not.toBeNull();
    // back to preparing: untouched
    const back = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'preparing' })).json(),
    );
    expect(back.changedLineIds).toEqual([]);
    expect(back.ticket.status).toBe('ready');
    domainEvents.off(DOMAIN_EVENT_CHANNEL, fn);

    // events only for real changes
    expect(events.filter((e) => e.type === 'kitchen.changed')).toHaveLength(2);
    expect(events[0]).toMatchObject({
      tenantId: k.fx.tenant.tenantId,
      branchId: k.fx.tenant.branchId,
      orderId: a.id,
    });
    // orders.version (device-owned) untouched, line bookkeeping bumped
    const [orderAfter] = await ctx.db.select().from(orders).where(eq(orders.id, a.id));
    expect(orderAfter?.version).toBe(orderBefore?.version);
    const lines = await ctx.db.select().from(orderLines).where(eq(orderLines.orderId, a.id));
    expect(lines.every((l) => l.version === 3 && l.kitchenStatus === 'ready')).toBe(true);
  });

  it('ready straight from new keeps preparing_at null; lineIds narrows, foreign ids are ignored', async () => {
    const k = await kit('S2');
    const a = await sendOrder(k.fx, [S1, S1]);
    const [l1, l2] = a.lines as [(typeof a.lines)[number], (typeof a.lines)[number]];
    const one = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'ready', lineIds: [l1.id, newId()] })).json(),
    );
    expect(one.changedLineIds).toEqual([l1.id]);
    expect(one.ticket.status).toBe('new'); // lowest line status
    const row1 = one.ticket.lines.find((l) => l.id === l1.id);
    expect(row1).toMatchObject({ kitchenStatus: 'ready', preparingAt: null });
    expect(row1?.readyAt).not.toBeNull();
    const none = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'ready', lineIds: [newId()] })).json(),
    );
    expect(none.changedLineIds).toEqual([]);
    const rest = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'ready' })).json(),
    );
    expect(rest.changedLineIds).toEqual([l2.id]);
  });

  it('served (X2): only ready lines, timestamp not a status, idempotent, no orders.version write, push never writes it', async () => {
    const k = await kit('SV1');
    const a = await sendOrder(k.fx, [S1, S1]);
    const [l1, l2] = a.lines as [(typeof a.lines)[number], (typeof a.lines)[number]];
    // nothing is ready yet: served changes nothing (no implicit ready)
    const none = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'served' })).json(),
    );
    expect(none.changedLineIds).toEqual([]);
    expect(none.ticket.lines.every((l) => l.kitchenStatus === 'new' && !l.servedAt)).toBe(true);

    await status(k, a.id, { stationId: S1, status: 'ready', lineIds: [l1.id] });
    const [orderBefore] = await ctx.db.select().from(orders).where(eq(orders.id, a.id));
    const events: DomainEvent[] = [];
    const fn = (e: DomainEvent) => events.push(e);
    domainEvents.on(DOMAIN_EVENT_CHANNEL, fn);
    const one = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'served' })).json(),
    );
    expect(one.changedLineIds).toEqual([l1.id]); // l2 is not ready: untouched
    const r1 = one.ticket.lines.find((l) => l.id === l1.id);
    expect(r1).toMatchObject({ kitchenStatus: 'ready' });
    expect(r1?.servedAt).toBeTruthy();
    expect(one.ticket.lines.find((l) => l.id === l2.id)?.servedAt ?? null).toBeNull();
    // repeat: idempotent, no event
    const again = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'served' })).json(),
    );
    expect(again.changedLineIds).toEqual([]);
    domainEvents.off(DOMAIN_EVENT_CHANNEL, fn);
    expect(events.filter((e) => e.type === 'kitchen.changed')).toHaveLength(1);

    const rows = await ctx.db.select().from(orderLines).where(eq(orderLines.orderId, a.id));
    const row1 = rows.find((r) => r.id === l1.id);
    expect(row1).toMatchObject({ kitchenStatus: 'ready', version: 3 });
    expect(row1?.servedAt).not.toBeNull();
    expect(rows.find((r) => r.id === l2.id)?.servedAt).toBeNull();
    const [orderAfter] = await ctx.db.select().from(orders).where(eq(orders.id, a.id));
    expect(orderAfter?.version).toBe(orderBefore?.version);

    // the rest, after it is ready; a later push of the order never touches served_at
    await status(k, a.id, { stationId: S1, status: 'ready' });
    const rest = kdsStatusResponseSchema.parse(
      (await status(k, a.id, { stationId: S1, status: 'served' })).json(),
    );
    expect(rest.changedLineIds).toEqual([l2.id]);
    expect(rest.ticket.servedAt).toBeTruthy();
    const resend = await pushOps(ctx.app, k.fx.dev, [
      upsertOp(k.fx, { id: a.id, lines: a.lines, version: 2 }),
    ]);
    expect(resend.results[0]?.status).toBe('applied');
    const after = await ctx.db.select().from(orderLines).where(eq(orderLines.orderId, a.id));
    expect(after.every((r) => r.servedAt !== null && r.kitchenStatus === 'ready')).toBe(true);

    // the snapshot (recall window) holds the served ticket with servedAt, and rejects bad users
    const snap = kdsSnapshotSchema.parse((await tickets(k.kds.token)).json());
    const t = [...snap.tickets, ...snap.recent].find((x) => x.orderId === a.id);
    expect(t?.servedAt).toBeTruthy();
    const bad = await status(k, a.id, {
      stationId: S1,
      status: 'served',
      userId: k.fx.tenant.cashierId,
    });
    expect(bad.statusCode).toBe(403);
  });

  it('a null-station ticket is addressed with stationId null; wrong station -> 404', async () => {
    const k = await kit('S3');
    const a = await sendOrder(k.fx, [null]);
    expect((await status(k, a.id, { stationId: S1, status: 'ready' })).statusCode).toBe(404);
    const ok = await status(k, a.id, { stationId: null, status: 'preparing' });
    expect(ok.statusCode).toBe(200);
    expect(kdsStatusResponseSchema.parse(ok.json()).ticket.stationId).toBeNull();
  });

  it('userId rules: cashier, unknown, other tenant, inactive, other-branch -> 403 user_not_allowed; kitchen/manager/owner ok', async () => {
    const k = await kit('S4');
    const a = await sendOrder(k.fx, [S1]);
    const foreign = await createTestTenant(ctx.db, 'S4-F');
    const inactive = newId();
    const otherBranch = newId();
    const bId = newId();
    await ctx.db.insert(branches).values({
      id: bId,
      tenantId: k.fx.tenant.tenantId,
      changeSeq: 0,
      code: 'B02',
      nameAr: 'ف',
      nameEn: 'B2',
    });
    await ctx.db.insert(users).values([
      {
        id: inactive,
        tenantId: k.fx.tenant.tenantId,
        changeSeq: 0,
        branchId: k.fx.tenant.branchId,
        nameAr: 'غ',
        nameEn: 'Off',
        role: 'kitchen',
        isActive: false,
      },
      {
        id: otherBranch,
        tenantId: k.fx.tenant.tenantId,
        changeSeq: 0,
        branchId: bId,
        nameAr: 'ب',
        nameEn: 'Other',
        role: 'kitchen',
      },
    ]);
    for (const userId of [
      k.fx.tenant.cashierId,
      newId(),
      foreign.kitchenId,
      inactive,
      otherBranch,
    ]) {
      const r = await status(k, a.id, { stationId: S1, status: 'preparing', userId });
      expect(r.statusCode).toBe(403);
      expect(errOf(r).details).toEqual({ reason: 'user_not_allowed' });
    }
    for (const userId of [k.fx.tenant.kitchenId, k.fx.managerId, k.fx.tenant.ownerId]) {
      expect(
        (await status(k, a.id, { stationId: S1, status: 'preparing', userId })).statusCode,
      ).toBe(200);
    }
    const lines = await ctx.db.select().from(orderLines).where(eq(orderLines.orderId, a.id));
    expect(lines[0]?.kitchenStatus).toBe('preparing');
  });

  it("tenancy: another tenant's order, another branch's order and soft-deleted orders are 404", async () => {
    const k = await kit('S5');
    const other = await kit('S5-other');
    const theirs = await sendOrder(other.fx, [S1]);
    const r = await status(k, theirs.id, { stationId: S1, status: 'ready' });
    expect(r.statusCode).toBe(404);
    expect((await status(k, newId(), { stationId: S1, status: 'ready' })).statusCode).toBe(404);
    // untouched
    const [l] = await ctx.db.select().from(orderLines).where(eq(orderLines.orderId, theirs.id));
    expect(l?.kitchenStatus).toBe('new');

    const mine = await sendOrder(k.fx, [S1]);
    const bId = newId();
    await ctx.db.insert(branches).values({
      id: bId,
      tenantId: k.fx.tenant.tenantId,
      changeSeq: 0,
      code: 'B09',
      nameAr: 'ف',
      nameEn: 'B',
    });
    await ctx.db.update(orders).set({ branchId: bId }).where(eq(orders.id, mine.id));
    expect((await status(k, mine.id, { stationId: S1, status: 'ready' })).statusCode).toBe(404);
    await ctx.db
      .update(orders)
      .set({ branchId: k.fx.tenant.branchId, deletedAt: new Date() })
      .where(eq(orders.id, mine.id));
    expect((await status(k, mine.id, { stationId: S1, status: 'ready' })).statusCode).toBe(404);
  });

  it('cancelled order -> 409 order_cancelled; paid takeaway can still be bumped; validation and auth', async () => {
    const k = await kit('S6');
    const c = await sendOrder(k.fx, [S1]);
    await pushOps(ctx.app, k.fx.dev, [
      upsertOp(k.fx, {
        id: c.id,
        lines: c.lines,
        version: 2,
        status: 'cancelled',
        over: {
          cancelApprovedBy: k.fx.managerId,
          cancelledAt: new Date().toISOString(),
          cancelReason: 'x',
        },
      }),
    ]);
    const r = await status(k, c.id, { stationId: S1, status: 'ready' });
    expect(r.statusCode).toBe(409);
    expect(errOf(r)).toMatchObject({ code: 'CONFLICT', details: { reason: 'order_cancelled' } });

    // pay-first takeaway: settled before it is cooked
    const id = newId();
    const line = makeLine(k.fx, id, { sent: true, over: { stationId: S1 } });
    const settle = makeSettle(k.fx, { orderId: id, lines: [line], counter: 1 });
    expect(
      (await pushOps(ctx.app, k.fx.dev, [op('order', 'settle', settle)])).results[0]?.status,
    ).toBe('applied');
    const ok = kdsStatusResponseSchema.parse(
      (await status(k, id, { stationId: S1, status: 'ready' })).json(),
    );
    expect(ok.ticket.paidAt).not.toBeNull();
    expect(ok.ticket.clearAt).not.toBeNull();

    // validation
    const bad = await status(k, id, { stationId: S1, status: 'done' });
    expect(bad.statusCode).toBe(400);
    const dup = newId();
    expect(
      (await status(k, id, { stationId: S1, status: 'ready', lineIds: [dup, dup] })).statusCode,
    ).toBe(400);
    // auth: user token 403, no token 401
    expect(
      (await status(k, id, { stationId: S1, status: 'ready' }, k.fx.ownerToken)).statusCode,
    ).toBe(403);
    const anon = await ctx.app.inject({
      method: 'POST',
      url: `${api}/kds/tickets/${id}/status`,
      payload: { stationId: S1, status: 'ready', userId: k.fx.tenant.kitchenId },
    });
    expect(anon.statusCode).toBe(401);
  });
});

// ───────────────────────────── SSE ─────────────────────────────

interface Ev {
  event: string;
  data: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
async function openStream(token: string, view?: string) {
  const ac = new AbortController();
  opened.push(ac);
  const res = await fetch(`${base}${api}/kds/stream${view ? `?view=${view}` : ''}`, {
    headers: bearer(token),
    signal: ac.signal,
  });
  const events: Ev[] = [];
  const pings = { n: 0 };
  if (res.status === 200 && res.body) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (block.startsWith(':')) pings.n++;
          else {
            const ev = /^event: (.+)$/m.exec(block)?.[1];
            const data = /^data: (.+)$/m.exec(block)?.[1];
            if (ev && data) events.push({ event: ev, data: JSON.parse(data) });
          }
        }
      }
    })().catch(() => {});
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const waitFor = async (event: string, pred: (d: any) => boolean = () => true, from = 0) => {
    const t0 = Date.now();
    for (;;) {
      const i = events.findIndex((e, idx) => idx >= from && e.event === event && pred(e.data));
      if (i >= 0) return { ev: events[i]!, index: i };
      if (Date.now() - t0 > 8000)
        throw new Error(
          `timeout waiting for ${event}; got ${events.map((e) => e.event).join(',')}`,
        );
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { res, events, waitFor, close: () => ac.abort() };
}
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));

describe('GET /kds/stream', () => {
  it('headers, hello, snapshot on every connect (KDS), auth failures', async () => {
    const k = await kit('E1');
    const a = await sendOrder(k.fx, [S1, null]);
    const s = await openStream(k.kds.token);
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(s.res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(s.res.headers.get('x-accel-buffering')).toBe('no');
    expect(s.res.headers.get('x-request-id')).toBeTruthy();
    const hello = await s.waitFor('hello');
    expect(hello.index).toBe(0);
    expect(hello.ev.data).toMatchObject({
      deviceId: k.kds.id,
      deviceType: 'kds',
      branchId: k.fx.tenant.branchId,
      pingIntervalMs: 20000,
    });
    const snap = kdsSnapshotSchema.parse((await s.waitFor('snapshot')).ev.data);
    expect(snap.tickets.map((t) => t.orderId)).toEqual([a.id, a.id]);
    s.close();
    // reconnect -> hello + a fresh full snapshot
    const s2 = await openStream(k.kds.token);
    expect(kdsSnapshotSchema.parse((await s2.waitFor('snapshot')).ev.data).tickets).toHaveLength(2);

    const user = await fetch(`${base}${api}/kds/stream`, { headers: bearer(k.fx.ownerToken) });
    expect(user.status).toBe(403);
    expect((await fetch(`${base}${api}/kds/stream`)).status).toBe(401);
    await k.fx.A.post(`/devices/${k.kds.id}/revoke`);
    const rev = await fetch(`${base}${api}/kds/stream`, { headers: bearer(k.kds.token) });
    expect(rev.status).toBe(401);
    expect(((await rev.json()) as { error: { code: string } }).error.code).toBe('DEVICE_REVOKED');
  });

  it('KDS gets a ticket after a push and after a bump; ticket_removed on cancel; paid after ready', async () => {
    const k = await kit('E2');
    const s = await openStream(k.kds.token);
    await s.waitFor('snapshot');

    // push -> ticket
    const a = await sendOrder(k.fx, [S1]);
    const t1 = await s.waitFor('ticket', (d) => d.ticket.orderId === a.id);
    expect(t1.ev.data.ticket).toMatchObject({ id: `${a.id}:${S1}`, status: 'new' });

    // bump through the API -> ticket again with the new status
    await status(k, a.id, { stationId: S1, status: 'preparing' });
    const t2 = await s.waitFor(
      'ticket',
      (d) => d.ticket.orderId === a.id && d.ticket.status === 'preparing',
    );
    expect(t2.index).toBeGreaterThan(t1.index);

    // ready, then the order is paid -> removed with reason paid + last state
    await status(k, a.id, { stationId: S1, status: 'ready' });
    await s.waitFor('ticket', (d) => d.ticket.orderId === a.id && d.ticket.status === 'ready');
    const settleData = makeSettle(k.fx, {
      orderId: a.id,
      lines: a.lines.map((l) => ({ ...l, kitchenStatus: 'new' as const })),
      counter: 1,
    });
    expect(
      (await pushOps(ctx.app, k.fx.dev, [op('order', 'settle', settleData)])).results[0]?.status,
    ).toBe('applied');
    const rm = await s.waitFor('ticket_removed', (d) => d.orderId === a.id);
    expect(rm.ev.data).toMatchObject({ ticketId: `${a.id}:${S1}`, stationId: S1, reason: 'paid' });
    expect(rm.ev.data.ticket.status).toBe('ready');

    // a second order, cancelled -> ticket_removed cancelled (no ticket payload)
    const b = await sendOrder(k.fx, [S1, null]);
    await s.waitFor('ticket', (d) => d.ticket.orderId === b.id);
    await pushOps(ctx.app, k.fx.dev, [
      upsertOp(k.fx, {
        id: b.id,
        lines: b.lines,
        version: 2,
        status: 'cancelled',
        over: {
          cancelApprovedBy: k.fx.managerId,
          cancelledAt: new Date().toISOString(),
          cancelReason: 'x',
        },
      }),
    ]);
    await s.waitFor('ticket_removed', (d) => d.ticketId === `${b.id}:none`);
    const rmS1 = await s.waitFor('ticket_removed', (d) => d.ticketId === `${b.id}:${S1}`);
    expect(rmS1.ev.data).toMatchObject({ reason: 'cancelled', ticket: null });

    // line removed on the POS -> 'removed'
    const c = await sendOrder(k.fx, [S1, S2]);
    await s.waitFor('ticket', (d) => d.ticket.orderId === c.id && d.ticket.stationId === S2);
    await pushOps(ctx.app, k.fx.dev, [
      upsertOp(k.fx, { id: c.id, lines: [c.lines[0]!], version: 2 }),
    ]);
    const rmC = await s.waitFor('ticket_removed', (d) => d.ticketId === `${c.id}:${S2}`);
    expect(rmC.ev.data).toMatchObject({ reason: 'removed', ticket: null });
  });

  it('POS device: kitchen_snapshot of its own open-shift orders, kitchen_status only for its own orders', async () => {
    const k = await kit('E3');
    const p2 = await addPosDevice(k.fx, 'P2');
    const own = await sendOrder(k.fx, [S1]);
    const unsent = newId();
    await pushOps(ctx.app, k.fx.dev, [
      upsertOp(k.fx, { id: unsent, lines: [makeLine(k.fx, unsent)], version: 1 }),
    ]);
    // another device's sent order in the same branch
    const sh2 = newId();
    const { shiftOpenPayload } = await import('./m2-helpers');
    await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(k.fx, sh2))]);
    const fx2: Fixture = { ...k.fx, dev: p2, shiftId: sh2 };
    const theirs = await sendOrder(fx2, [S1]);

    const pos = await openStream(k.fx.dev.token);
    const pos2 = await openStream(p2.token);
    const kds = await openStream(k.kds.token);
    const ks = (await pos.waitFor('kitchen_snapshot')).ev.data;
    expect(ks.orders.map((o: { orderId: string }) => o.orderId)).toEqual([own.id]);
    expect(ks.orders[0]).toMatchObject({ state: 'new', ticketLabel: `${k.fx.dev.code}-1` });
    expect(ks.orders[0].lines).toHaveLength(1);
    expect(ks.orders[0].lines[0]).toMatchObject({ id: own.lines[0]!.id, kitchenStatus: 'new' });
    const ks2 = (await pos2.waitFor('kitchen_snapshot')).ev.data;
    expect(ks2.orders.map((o: { orderId: string }) => o.orderId)).toEqual([theirs.id]);
    // KDS devices never get kitchen_* and POS devices never get ticket events
    await kds.waitFor('snapshot');

    await status(k, own.id, { stationId: S1, status: 'ready' });
    const ev = (await pos.waitFor('kitchen_status', (d) => d.orderId === own.id)).ev.data;
    expect(ev).toMatchObject({ orderId: own.id, state: 'ready' });
    expect(ev.readyAt).not.toBeNull();
    await kds.waitFor('ticket', (d) => d.ticket.orderId === own.id && d.ticket.status === 'ready');
    await settle();
    expect(pos2.events.some((e) => e.event === 'kitchen_status')).toBe(false);
    expect(pos.events.some((e) => e.event === 'ticket' || e.event === 'snapshot')).toBe(false);
    expect(kds.events.some((e) => e.event.startsWith('kitchen_'))).toBe(false);
  });

  it('served (X2): KDS gets ticket_removed cleared with servedAt, the owning POS gets kitchen_status servedAt', async () => {
    const k = await kit('E4');
    const own = await sendOrder(k.fx, [S1]);
    const pos = await openStream(k.fx.dev.token);
    const kds = await openStream(k.kds.token);
    await pos.waitFor('kitchen_snapshot');
    await kds.waitFor('snapshot');
    await status(k, own.id, { stationId: S1, status: 'ready' });
    const ready = (await pos.waitFor('kitchen_status', (d) => d.orderId === own.id)).ev.data;
    expect(ready.servedAt ?? null).toBeNull();
    await status(k, own.id, { stationId: S1, status: 'served' });
    const ev = (await pos.waitFor('kitchen_status', (d) => d.orderId === own.id && !!d.servedAt)).ev
      .data;
    expect(ev).toMatchObject({ state: 'ready' });
    expect(ev.lines[0].servedAt).toBeTruthy();
    const rm = await kds.waitFor('ticket_removed', (d) => d.orderId === own.id);
    expect(rm.ev.data).toMatchObject({ stationId: S1, reason: 'cleared' });
    expect(rm.ev.data.ticket.servedAt).toBeTruthy();
  });

  it('is branch/tenant scoped: another tenant sees nothing of these orders', async () => {
    const a = await kit('E4a');
    const b = await kit('E4b');
    const sb = await openStream(b.kds.token);
    const snapB = kdsSnapshotSchema.parse((await sb.waitFor('snapshot')).ev.data);
    expect(snapB.tickets).toEqual([]);
    const sa = await openStream(a.kds.token);
    await sa.waitFor('snapshot');
    const o = await sendOrder(a.fx, [S1]);
    await sa.waitFor('ticket', (d) => d.ticket.orderId === o.id);
    await status(a, o.id, { stationId: S1, status: 'ready' });
    await sa.waitFor('ticket', (d) => d.ticket.status === 'ready');
    await settle();
    expect(sb.events.map((e) => e.event)).toEqual(['hello', 'snapshot']);
  });

  it('events are delivered in state order even when pushes and bumps race', async () => {
    const k = await kit('E5');
    const s = await openStream(k.kds.token);
    await s.waitFor('snapshot');
    const a = await sendOrder(k.fx, [S1]);
    await Promise.all([
      status(k, a.id, { stationId: S1, status: 'preparing' }),
      pushOps(ctx.app, k.fx.dev, [upsertOp(k.fx, { id: a.id, lines: a.lines, version: 2 })]),
    ]);
    await status(k, a.id, { stationId: S1, status: 'ready' });
    await s.waitFor('ticket', (d) => d.ticket.status === 'ready');
    await settle();
    const statuses = s.events.filter((e) => e.event === 'ticket').map((e) => e.data.ticket.status);
    // the last delivered state is the latest committed state; no regression after 'ready'
    expect(statuses[statuses.length - 1]).toBe('ready');
    const firstReady = statuses.indexOf('ready');
    expect(statuses.slice(firstReady).every((x) => x === 'ready')).toBe(true);
  });

  it('?view= chooses the projection: a POS device with view=kds gets the KDS board; bad value 400', async () => {
    const k = await kit('E7');
    const a = await sendOrder(k.fx, [S1]);
    const s = await openStream(k.fx.dev.token, 'kds');
    const snap = kdsSnapshotSchema.parse((await s.waitFor('snapshot')).ev.data);
    expect(snap.tickets.map((t) => t.orderId)).toEqual([a.id]);
    const b = await sendOrder(k.fx, [S1]);
    await s.waitFor('ticket', (d) => d.ticket.orderId === b.id);
    await status(k, a.id, { stationId: S1, status: 'ready' });
    await s.waitFor('ticket', (d) => d.ticket.orderId === a.id && d.ticket.status === 'ready');
    expect(s.events.some((e) => e.event.startsWith('kitchen_'))).toBe(false);
    // default for a POS device is unchanged; a KDS device may ask for view=pos
    const d = await openStream(k.fx.dev.token);
    await d.waitFor('kitchen_snapshot');
    const kp = await openStream(k.kds.token, 'pos');
    await kp.waitFor('kitchen_snapshot');
    const bad = await fetch(`${base}${api}/kds/stream?view=x`, { headers: bearer(k.kds.token) });
    expect(bad.status).toBe(400);
  });

  it('recall after reconnect keeps a dine-in ticket paid long after it was ready', async () => {
    const k = await kit('E8');
    const id = newId();
    const line = makeLine(k.fx, id, { sent: true, over: { stationId: S1 } });
    const settleData = makeSettle(k.fx, { orderId: id, lines: [line], counter: 1 });
    await pushOps(ctx.app, k.fx.dev, [op('order', 'settle', settleData)]);
    await status(k, id, { stationId: S1, status: 'ready' });
    const old = new Date(Date.now() - 50 * 60_000);
    await ctx.db.update(orderLines).set({ readyAt: old }).where(eq(orderLines.orderId, id));
    // paid 10 min ago, after being ready 50 min ago -> clearAt = paidAt, inside the recall window
    await ctx.db
      .update(orders)
      .set({ paidAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(orders.id, id));
    const snap = kdsSnapshotSchema.parse((await tickets(k.kds.token)).json());
    expect(snap.tickets).toEqual([]);
    expect(snap.recent.map((t) => t.orderId)).toEqual([id]);
  });

  it('closing the app with open streams does not hang (connections are ended)', async () => {
    const c = await createTestApp();
    await c.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = c.app.server.address();
    const url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}${api}/kds/stream`;
    const k = await createFixture(c, 'E6');
    const reg = await registerDevice(c.app, k.ownerToken, 'kds', 'K');
    const ac = new AbortController();
    const res = await fetch(url, { headers: bearer(reg.body.deviceToken), signal: ac.signal });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    await reader.read(); // hello
    const closed = c.close();
    await expect(
      Promise.race([closed.then(() => 'closed'), settle(5000).then(() => 'hung')]),
    ).resolves.toBe('closed');
    ac.abort();
  });
});
