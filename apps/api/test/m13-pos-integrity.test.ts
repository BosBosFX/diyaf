/* eslint-disable @typescript-eslint/no-explicit-any */
import { openOrdersResponseSchema, newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invoices, orders } from '../src/db/schema';
import {
  bearer,
  createTestApp,
  createTestTenant,
  loginOwner,
  registerDevice,
  type TestCtx,
} from './helpers';
import { api, client, errOf, json } from './m1-helpers';
import {
  createFixture,
  makeLine,
  makeSettle,
  op,
  openShift,
  pushOps,
  upsertOp,
  type Fixture,
} from './m2-helpers';

/**
 * M13.4: POS integrity when an item becomes unavailable in a branch (#147: availability is a
 * display filter on the POS only, the server never blocks an existing order), cross-branch KDS
 * access, and the M11 expenses cursor gap (a foreign or unknown cursor leaks nothing).
 */
let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});

const openOrders = (token: string) =>
  ctx.app.inject({ method: 'GET', url: `${api}/orders/open`, headers: bearer(token) });

describe('an item made unavailable after the order was created', () => {
  it('open and held orders still load with that line and can be paid', async () => {
    const f: Fixture = await createFixture(ctx, 'integrity');
    await openShift(ctx, f);

    const openId = newId();
    const heldId = newId();
    const openLine = makeLine(f, openId, { sent: true });
    const heldLine = makeLine(f, heldId);
    const r = await pushOps(ctx.app, f.dev, [
      upsertOp(f, { id: openId, lines: [openLine] }),
      upsertOp(f, { id: heldId, lines: [heldLine], over: { status: 'held', ticketNo: 2 } }),
    ]);
    expect(r.results.map((x: any) => x.status)).toEqual(['applied', 'applied']);

    // the owner now marks the item unavailable in this branch
    const put = await f.A.put('/menu-availability', {
      changes: [{ itemId: f.itemId, isAvailable: false }],
    });
    expect(put.statusCode, put.body).toBe(200);
    expect(json(put).unavailableItemIds).toContain(f.itemId);

    const res = await openOrders(f.dev.token);
    expect(res.statusCode).toBe(200);
    const body = openOrdersResponseSchema.parse(res.json());
    const byId = new Map(body.items.map((a) => [a.order.id, a]));
    expect(byId.get(openId)?.lines.map((l) => l.itemId)).toEqual([f.itemId]);
    expect(byId.get(heldId)?.lines.map((l) => l.itemId)).toEqual([f.itemId]);
    expect(byId.get(heldId)?.order.status).toBe('held');

    // pay both: totals and invoices are exactly what the lines say
    let counter = 0;
    for (const [id, line] of [
      [openId, openLine],
      [heldId, heldLine],
    ] as const) {
      counter++;
      const s = makeSettle(f, {
        orderId: id,
        lines: [line],
        counter,
        version: 2,
        inv: counter > 1 ? { previousHash: undefined } : {},
      });
      const out = await pushOps(ctx.app, f.dev, [op('order', 'settle', s)]);
      expect(out.results[0]?.status, JSON.stringify(out.results[0])).toBe('applied');
      const [o] = await ctx.db.select().from(orders).where(eq(orders.id, id));
      expect(o).toMatchObject({ status: 'paid', total: line.total });
      const inv = await ctx.db.select().from(invoices).where(eq(invoices.orderId, id));
      expect(inv).toHaveLength(1);
      expect(inv[0]).toMatchObject({ total: line.total, chainOk: true });
    }
    // nothing left open
    const after = openOrdersResponseSchema.parse((await openOrders(f.dev.token)).json());
    expect(after.items.map((a) => a.order.id)).not.toContain(openId);
    expect(after.items.map((a) => a.order.id)).not.toContain(heldId);
  });
});

describe('KDS is per branch', () => {
  it('a B2 kitchen device cannot read or change a B1 ticket (404); open orders are not shared', async () => {
    const f = await createFixture(ctx, 'kds-scope');
    await openShift(ctx, f);
    const b2 = await f.A.post('/branches', { nameAr: 'فرع ٢', nameEn: 'Second' });
    expect(b2.statusCode, b2.body).toBe(201);
    const kdsB2 = await f.A.post('/devices', { name: 'K2', type: 'kds', branchId: json(b2).id });
    expect(kdsB2.statusCode, kdsB2.body).toBe(201);
    const tok = json(kdsB2).deviceToken as string;
    const k = await f.A.post('/users', {
      nameAr: 'مطبخ',
      nameEn: 'Kitchen2',
      role: 'kitchen',
      pin: '5678',
      branchId: json(b2).id,
    });
    expect(k.statusCode, k.body).toBe(201);
    const kitchenId = json(k).id as string;

    const orderId = newId();
    const line = makeLine(f, orderId, { sent: true });
    expect(
      (await pushOps(ctx.app, f.dev, [upsertOp(f, { id: orderId, lines: [line] })])).results[0]
        ?.status,
    ).toBe('applied');

    const st = await ctx.app.inject({
      method: 'POST',
      url: `${api}/kds/tickets/${orderId}/status`,
      headers: bearer(tok),
      payload: { userId: kitchenId, status: 'preparing', stationId: null },
    });
    expect(st.statusCode, st.body).toBe(404);
    const list = await ctx.app.inject({
      method: 'GET',
      url: `${api}/kds/tickets`,
      headers: bearer(tok),
    });
    expect(list.statusCode).toBe(200);
    expect(JSON.stringify(list.json())).not.toContain(orderId);
    const open = openOrdersResponseSchema.parse((await openOrders(tok)).json());
    expect(open.items).toEqual([]);
    expect(registerDevice).toBeTruthy();
  });
});

describe('expenses cursor from another tenant or unknown', () => {
  it('returns a clean empty page or error and never another tenant data', async () => {
    const a = await createTestTenant(ctx.db, 'cur-a');
    const b = await createTestTenant(ctx.db, 'cur-b');
    const A = client(ctx.app, (await loginOwner(ctx.app, a)).token);
    const B = client(ctx.app, (await loginOwner(ctx.app, b)).token);
    const mk = async (c: ReturnType<typeof client>, description: string) => {
      const acc = json(await c.get('/accounts?expenseCategory=true')).items[0].id;
      const res = await c.post('/expenses', {
        expenseDate: '2026-11-01',
        accountId: acc,
        description,
        total: 1150,
        vatIncluded: true,
        paidFrom: 'cash',
      });
      expect(res.statusCode, res.body).toBe(201);
      return json(res).id as string;
    };
    const a1 = await mk(A, 'tenant-a-1');
    await mk(A, 'tenant-a-2');
    const b1 = await mk(B, 'tenant-b-secret-1');
    const b2 = await mk(B, 'tenant-b-secret-2');

    for (const cursor of [`v1:${b1}`, `v1:${b2}`, `v1:${newId()}`]) {
      const res = await A.get(`/expenses?limit=1&cursor=${encodeURIComponent(cursor)}`);
      if (res.statusCode === 200) {
        const body = res.json();
        expect(body.items, cursor).toEqual([]);
        expect(body.nextCursor, cursor).toBeNull();
      } else {
        expect([400, 404]).toContain(res.statusCode);
        expect(errOf(res).code).toBeTruthy();
      }
      expect(res.body).not.toContain('tenant-b-secret');
      expect(res.body).not.toContain(b1);
      expect(res.body).not.toContain(b2);
    }
    // a malformed cursor is a clean 400
    const bad = await A.get('/expenses?cursor=not-a-cursor');
    expect(bad.statusCode).toBe(400);
    // the owner's own cursor still pages normally
    const first = json(await A.get('/expenses?limit=1'));
    expect(first.items).toHaveLength(1);
    const next = json(
      await A.get(`/expenses?limit=1&cursor=${encodeURIComponent(first.nextCursor)}`),
    );
    expect(next.items.map((e: any) => e.id)).not.toContain(first.items[0].id);
    expect([a1]).toBeTruthy();
  });
});
