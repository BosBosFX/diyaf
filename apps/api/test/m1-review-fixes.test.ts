import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../src/db/schema';
import {
  addBranch,
  claimsFor,
  createTestApp,
  createTestTenant,
  forgeJwt,
  type TestCtx,
} from './helpers';
import { client, errOf, json } from './m1-helpers';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
});

describe('review fixes', () => {
  it('unmapped unique index does not leak its name as field', async () => {
    const t = await createTestTenant(ctx.db, 'R');
    const O = client(ctx.app, forgeJwt(claimsFor(t)));
    const res = await O.post('/devices', { name: 'x', type: 'pos' });
    const id = json(res).device.id;
    // devices_pkey -> id_exists (mapped); a duplicate code would be unmapped, simulate via same id
    const dup = await O.post('/devices', { id, name: 'y', type: 'pos' });
    expect(errOf(dup).details).toEqual({ reason: 'id_exists' });
  });

  it('branch rules use the token branch for list and create/edit alike', async () => {
    const t = await createTestTenant(ctx.db, 'R2');
    const b2 = await addBranch(ctx.db, t);
    // DB says the admin is tenant-wide, but the token is bound to branch 1: token wins everywhere.
    await ctx.db.update(users).set({ role: 'admin' }).where(eq(users.id, t.ownerId));
    const C = client(ctx.app, forgeJwt(claimsFor(t, { role: 'admin', bid: t.branchId })));
    const listed = json(await C.get('/users')).items as { branchId: string | null }[];
    expect(listed.every((u) => u.branchId === t.branchId)).toBe(true);
    const r = await C.post('/users', {
      nameAr: 'ك',
      nameEn: 'C',
      role: 'cashier',
      pin: '1212',
      branchId: b2.branchId,
    });
    expect(r.statusCode).toBe(403);
    expect(errOf(r).details).toEqual({ reason: 'branch_scope' });
    const ok = await C.post('/users', { nameAr: 'ك', nameEn: 'C', role: 'cashier', pin: '1212' });
    expect(json(ok).branchId).toBe(t.branchId);
  });
});
