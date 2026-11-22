import {
  invoiceDetailSchema,
  invoicesPageSchema,
  newId,
  openOrdersResponseSchema,
  orderDetailSchema,
  ordersPageSchema,
} from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addBranch, bearer, createTestApp, registerDevice, type TestCtx } from './helpers';
import { api, errOf, json } from './m1-helpers';
import {
  addPosDevice,
  createFixture,
  makeLine,
  makeRefund,
  makeSettle,
  op,
  openShift,
  pushOps,
  shiftOpenPayload,
  upsertOp,
  type Fixture,
  type PosDevice,
} from './m2-helpers';

let ctx: TestCtx;
let f: Fixture; // device P01 (branch 1), shift open
let p2: PosDevice; // second POS in branch 1
let f2: Fixture; // device in branch 2
let kds: string;
const ids: Record<string, string> = {};

async function seedOrder(
  fx: Fixture,
  o: { status?: 'open' | 'held' | 'billed' | 'cancelled'; type?: 'takeaway' | 'dine_in' } = {},
) {
  const id = newId();
  const line = makeLine(fx, id, { sent: o.status === 'cancelled' });
  const over: Record<string, unknown> = { status: o.status ?? 'open' };
  if (o.type === 'dine_in')
    Object.assign(over, { type: 'dine_in', tableId: fx.tableId, guests: 2 });
  if (o.status === 'held') over.status = 'held';
  if (o.status === 'billed') over.billedAt = new Date().toISOString();
  if (o.status === 'cancelled')
    Object.assign(over, {
      cancelledAt: new Date().toISOString(),
      cancelReason: 'x',
      cancelApprovedBy: fx.managerId,
      sentAt: new Date().toISOString(),
    });
  const r = await pushOps(ctx.app, fx.dev, [upsertOp(fx, { id, lines: [line], over })]);
  expect(r.results[0]?.status, JSON.stringify(r.results[0])).toBe('applied');
  return { id, line };
}

beforeAll(async () => {
  ctx = await createTestApp();
  f = await createFixture(ctx, 'RD');
  await openShift(ctx, f);
  p2 = await addPosDevice(f, 'P2');
  const sid = newId();
  await pushOps(ctx.app, p2, [op('shift', 'open', shiftOpenPayload(f, sid))]);
  const b2 = await addBranch(ctx.db, f.tenant);
  const d3 = json(await f.A.post('/devices', { name: 'B2', type: 'pos', branchId: b2.branchId }));
  const dev3: PosDevice = { id: d3.device.id, code: d3.device.code, token: d3.deviceToken };
  f2 = {
    ...f,
    tenant: { ...f.tenant, branchId: b2.branchId, cashierId: b2.cashierId },
    dev: dev3,
    managerId: b2.floatingId,
    tableId: f.tableId,
    shiftId: '',
  };
  await openShift(ctx, f2);
  kds = (await registerDevice(ctx.app, f.ownerToken, 'kds', 'K1')).body.deviceToken;
});
afterAll(async () => {
  await ctx.close();
});

describe('GET /orders/open', () => {
  it('lists open/held/billed orders of the branch from ALL its devices; nothing else', async () => {
    const open = await seedOrder(f, { status: 'open' });
    const dine = await seedOrder(f, { status: 'open', type: 'dine_in' });
    const billed = await seedOrder(f, { status: 'billed' });
    const cancelled = await seedOrder(f, { status: 'cancelled' });
    const settled = makeSettle(f, { counter: 1 });
    await pushOps(ctx.app, f.dev, [op('order', 'settle', settled)]);
    // second device in the same branch
    const fx2: Fixture = { ...f, dev: p2, shiftId: await shiftOf(p2) };
    const held = await (async () => {
      const id = newId();
      const line = makeLine(fx2, id);
      await pushOps(ctx.app, p2, [upsertOp(fx2, { id, lines: [line], over: { status: 'held' } })]);
      return { id, line };
    })();
    const other = await seedOrder(f2, { status: 'open' });
    ids.open = open.id;
    ids.dine = dine.id;
    ids.billed = billed.id;
    ids.held = held.id;
    ids.cancelled = cancelled.id;
    ids.paid = settled.order.id;
    ids.other = other.id;

    const res = await ctx.app.inject({
      method: 'GET',
      url: `${api}/orders/open`,
      headers: bearer(f.dev.token),
    });
    expect(res.statusCode).toBe(200);
    const body = openOrdersResponseSchema.parse(res.json());
    const got = body.items.map((a) => a.order.id);
    expect(got).toEqual([open.id, dine.id, billed.id, held.id]); // by createdAt
    expect(got).not.toContain(cancelled.id);
    expect(got).not.toContain(settled.order.id);
    expect(got).not.toContain(other.id);
    expect(body.items[0]?.lines[0]?.modifiers).toHaveLength(1);
    // the other branch only sees its own
    const res2 = await ctx.app.inject({
      method: 'GET',
      url: `${api}/orders/open`,
      headers: bearer(f2.dev.token),
    });
    expect(openOrdersResponseSchema.parse(res2.json()).items.map((a) => a.order.id)).toEqual([
      other.id,
    ]);
  });

  it('soft-deleted lines are not returned; KDS devices may read; users and anonymous may not', async () => {
    const o = await seedOrder(f, { status: 'open' });
    const second = makeLine(f, o.id, { lineNo: 2 });
    await pushOps(ctx.app, f.dev, [upsertOp(f, { id: o.id, lines: [o.line, second], version: 2 })]);
    await pushOps(ctx.app, f.dev, [upsertOp(f, { id: o.id, lines: [second], version: 3 })]);
    const res = await ctx.app.inject({
      method: 'GET',
      url: `${api}/orders/open`,
      headers: bearer(kds),
    });
    expect(res.statusCode).toBe(200);
    const mine = openOrdersResponseSchema.parse(res.json()).items.find((a) => a.order.id === o.id);
    expect(mine?.lines.map((l) => l.id)).toEqual([second.id]);
    expect(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `${api}/orders/open`,
          headers: bearer(f.ownerToken),
        })
      ).statusCode,
    ).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: `${api}/orders/open` })).statusCode).toBe(
      401,
    );
    // a revoked device is refused
    const tmp = await addPosDevice(f, 'Tmp');
    await f.A.post(`/devices/${tmp.id}/revoke`);
    expect(
      (
        await ctx.app.inject({
          method: 'GET',
          url: `${api}/orders/open`,
          headers: bearer(tmp.token),
        })
      ).statusCode,
    ).toBe(401);
  });
});

async function shiftOf(dev: PosDevice): Promise<string> {
  const { shifts } = await import('../src/db/schema');
  const [s] = await ctx.db.select().from(shifts).where(eq(shifts.deviceId, dev.id));
  return s!.id;
}

describe('admin lists', () => {
  it('GET /orders paginates newest-first with a stable keyset cursor', async () => {
    const fx = await createFixture(ctx, 'PG');
    await openShift(ctx, fx);
    const made: string[] = [];
    for (let i = 0; i < 5; i++) made.push((await seedOrder(fx)).id);
    const all: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await fx.A.get(
        `/orders?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      expect(res.statusCode, res.body).toBe(200);
      const page = ordersPageSchema.parse(res.json());
      expect(page.items.length).toBeLessThanOrEqual(2);
      all.push(...page.items.map((o) => o.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(all).toEqual([...made].reverse()); // UUIDv7: newest first
    expect(new Set(all).size).toBe(5);
    const first = ordersPageSchema.parse(json(await fx.A.get('/orders?limit=2')));
    expect(first.nextCursor).toMatch(/^v1:/);
    expect(first.items[0]).toMatchObject({
      deviceCode: fx.dev.code,
      tableName: null,
      lineCount: 1,
      invoiceNumber: null,
    });
    // exact fit: no next page
    expect(json(await fx.A.get('/orders?limit=5')).nextCursor).toBeNull();
  });

  it('GET /orders filters and validates its query', async () => {
    const fx = await createFixture(ctx, 'FL');
    await openShift(ctx, fx);
    const a = await seedOrder(fx, { type: 'dine_in' });
    const b = await seedOrder(fx, { status: 'held' });
    const settled = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', settled)]);
    const ids = async (q: string) =>
      (json(await fx.A.get(`/orders${q}`)).items as { id: string }[]).map((o) => o.id);
    expect(await ids('?status=held')).toEqual([b.id]);
    expect(await ids('?type=dine_in')).toEqual([a.id]);
    expect(await ids('?status=paid')).toEqual([settled.order.id]);
    expect(await ids(`?deviceId=${fx.dev.id}`)).toHaveLength(3);
    expect(await ids(`?deviceId=${newId()}`)).toEqual([]);
    expect(await ids('?from=2026-11-19&to=2026-11-19')).toHaveLength(3);
    expect(await ids('?from=2026-11-20')).toEqual([]);
    expect(await ids('?to=2026-11-18')).toEqual([]);
    const row = (json(await fx.A.get('/orders?status=paid')).items as Record<string, unknown>[])[0];
    expect(row).toMatchObject({ invoiceNumber: `${fx.dev.code}-000001`, lineCount: 1 });
    const dine = (
      json(await fx.A.get('/orders?type=dine_in')).items as Record<string, unknown>[]
    )[0];
    expect(dine).toMatchObject({ tableName: 'T1' });
    // bad input
    for (const q of [
      '?cursor=nope',
      '?cursor=v1:not-a-uuid',
      '?limit=0',
      '?limit=201',
      '?status=zzz',
    ]) {
      const res = await fx.A.get(`/orders${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(errOf(res).code).toBe('VALIDATION_FAILED');
    }
  });

  it('branch scoping: ?branchId of a branch without orders is empty, a foreign branch is 404', async () => {
    const empty = json(await f.A.get(`/orders?branchId=${f2.tenant.branchId}`));
    expect((empty.items as { id: string }[]).map((o) => o.id)).toEqual([ids.other]);
    // M13 (#146): a tenant-wide actor without branchId sees every branch.
    const all = json(await f.A.get('/orders?limit=200'));
    expect((all.items as { id: string }[]).map((o) => o.id)).toContain(ids.other);
    expect((await f.A.get(`/orders?branchId=${newId()}`)).statusCode).toBe(404);
  });

  it('GET /invoices paginates, filters by type/device/chainOk and parses', async () => {
    const fx = await createFixture(ctx, 'IV');
    await openShift(ctx, fx);
    const s1 = makeSettle(fx, { counter: 1 });
    const s2 = makeSettle(fx, { counter: 2 });
    const s3 = makeSettle(fx, {
      counter: 4,
      inv: { previousHash: Buffer.from('gap').toString('base64') },
    });
    await pushOps(
      ctx.app,
      fx.dev,
      [s1, s2, s3].map((s) => op('order', 'settle', s)),
    );
    const refund = makeRefund(fx, s1, 5, { previousHash: s3.invoice.hash });
    await pushOps(ctx.app, fx.dev, [op('order', 'refund', refund)]);

    const collect = async (q: string) => {
      const out: string[] = [];
      let cursor: string | null = null;
      do {
        const res = await fx.A.get(
          `/invoices?limit=2${q}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        expect(res.statusCode, res.body).toBe(200);
        const page = invoicesPageSchema.parse(res.json());
        out.push(...page.items.map((i) => i.id));
        cursor = page.nextCursor;
      } while (cursor);
      return out;
    };
    expect(await collect('')).toEqual([
      refund.invoice.id,
      s3.invoice.id,
      s2.invoice.id,
      s1.invoice.id,
    ]);
    expect(await collect('&type=credit_note')).toEqual([refund.invoice.id]);
    expect(await collect('&chainOk=false')).toEqual([s3.invoice.id]);
    expect(await collect('&chainOk=true')).toEqual([
      refund.invoice.id,
      s2.invoice.id,
      s1.invoice.id,
    ]);
    expect(await collect(`&deviceId=${fx.dev.id}`)).toHaveLength(4);
    expect(await collect(`&deviceId=${newId()}`)).toEqual([]);
    const item = invoicesPageSchema.parse(json(await fx.A.get('/invoices?type=credit_note')))
      .items[0];
    expect(item).toMatchObject({
      deviceCode: fx.dev.code,
      orderType: 'takeaway',
      counter: 5,
      chainOk: true,
    });
    expect((await fx.A.get('/invoices?cursor=x')).statusCode).toBe(400);
  });
});

describe('details and guards', () => {
  it('GET /orders/:id and /invoices/:id return the full documents', async () => {
    const fx = await createFixture(ctx, 'DT');
    await openShift(ctx, fx);
    const s = makeSettle(fx, { counter: 1 });
    await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    const od = orderDetailSchema.parse(json(await fx.A.get(`/orders/${s.order.id}`)));
    expect(od.order).toMatchObject({
      status: 'paid',
      invoiceNumber: s.invoice.invoiceNumber,
      lineCount: 1,
    });
    expect(od.lines[0]?.modifiers).toHaveLength(1);
    expect(od.payments).toHaveLength(1);
    expect(od.invoices.map((i) => i.id)).toEqual([s.invoice.id]);
    const inv = invoiceDetailSchema.parse(json(await fx.A.get(`/invoices/${s.invoice.id}`)));
    expect(inv.invoice.chainOk).toBe(true);
    expect(inv.order.order.id).toBe(s.order.id);
    expect(inv.payments).toHaveLength(1);
    expect(inv.related).toBeNull();
    expect(inv.invoice.issuedAt).toBe(s.invoice.issuedAt); // whole seconds, exactly as hashed
    expect((await fx.A.get(`/orders/${newId()}`)).statusCode).toBe(404);
    expect((await fx.A.get(`/invoices/${newId()}`)).statusCode).toBe(404);
    expect((await fx.A.get('/orders/not-a-uuid')).statusCode).toBe(400);
  });

  it('BO routes refuse device tokens and anonymous callers', async () => {
    for (const url of ['/orders', '/orders/' + newId(), '/invoices', '/invoices/' + newId()]) {
      expect((await ctx.app.inject({ method: 'GET', url: `${api}${url}` })).statusCode, url).toBe(
        401,
      );
      expect(
        (await ctx.app.inject({ method: 'GET', url: `${api}${url}`, headers: bearer(f.dev.token) }))
          .statusCode,
        url,
      ).toBe(403);
    }
  });

  it('DELETE /tables/:id is 409 has_dependants while open/held/billed orders sit on the table', async () => {
    const fx = await createFixture(ctx, 'TBL');
    await openShift(ctx, fx);
    const o = await seedOrder(fx, { type: 'dine_in' });
    const res = await fx.A.del(`/tables/${fx.tableId}`);
    expect(res.statusCode).toBe(409);
    expect(errOf(res)).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'has_dependants', dependants: { orders: 1 } },
    });
    // once the order is paid the table is free
    const s = makeSettle(fx, { orderId: o.id, lines: [o.line], counter: 1, version: 2 });
    s.order.type = 'dine_in';
    s.order.tableId = fx.tableId;
    s.order.guests = 2;
    const r = await pushOps(ctx.app, fx.dev, [op('order', 'settle', s)]);
    expect(r.results[0]?.status, JSON.stringify(r.results[0])).toBe('applied');
    expect((await fx.A.del(`/tables/${fx.tableId}`)).statusCode).toBe(204);
  });
});
