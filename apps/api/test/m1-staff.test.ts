import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refreshTokens, users } from '../src/db/schema';
import { verifyHash } from '../src/lib/passwords';
import {
  addBranch,
  createTestApp,
  createTestTenant,
  type TestCtx,
  type TestTenant,
} from './helpers';
import { api, client, errOf, json, syncSeq, type Client } from './m1-helpers';

let ctx: TestCtx;
let a: TestTenant;
let b: TestTenant;
let a2: Awaited<ReturnType<typeof addBranch>>;
let O: Client; // owner A
let B: Client; // owner B
let ADM: Client; // admin A (tenant-wide)
let adminId: string;
let admin2Id: string;

const login = async (email: string, password: string) => {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `${api}/auth/login`,
    payload: { email, password },
  });
  return { res, token: (res.json() as { accessToken: string }).accessToken };
};
const row = async (id: string) => (await ctx.db.select().from(users).where(eq(users.id, id)))[0]!;

beforeAll(async () => {
  ctx = await createTestApp();
  a = await createTestTenant(ctx.db, 'A');
  b = await createTestTenant(ctx.db, 'B');
  a2 = await addBranch(ctx.db, a);
  O = client(ctx.app, (await login(a.ownerEmail, a.ownerPassword)).token);
  B = client(ctx.app, (await login(b.ownerEmail, b.ownerPassword)).token);
  const adm = json(
    await O.post('/users', {
      nameAr: 'مشرف',
      nameEn: 'Admin',
      role: 'admin',
      email: 'admin-a@test.local',
      password: 'AdminPass1!',
    }),
  );
  adminId = adm.id;
  const adm2 = json(
    await O.post('/users', {
      nameAr: 'مشرف٢',
      nameEn: 'Admin2',
      role: 'admin',
      email: 'admin2-a@test.local',
      password: 'AdminPass2!',
    }),
  );
  admin2Id = adm2.id;
  ADM = client(ctx.app, (await login('admin-a@test.local', 'AdminPass1!')).token);
});
afterAll(async () => {
  await ctx.close();
});

describe('users crud', () => {
  it('creates per role, hashes secrets, never returns them, bumps change_seq', async () => {
    const s0 = await syncSeq(ctx.db, a.tenantId);
    const res = await O.post('/users', {
      nameAr: 'كاشير',
      nameEn: 'Cash',
      role: 'cashier',
      pin: '4321',
      branchId: a.branchId,
    });
    expect(res.statusCode).toBe(201);
    const u = json(res);
    expect(u).toMatchObject({
      role: 'cashier',
      branchId: a.branchId,
      email: null,
      hasPassword: false,
      hasPin: true,
      isActive: true,
      version: 1,
    });
    expect(JSON.stringify(u)).not.toMatch(/hash|4321/i);
    const r = await row(u.id);
    expect(r.changeSeq).toBe(s0 + 1);
    expect(r.pinHash).toMatch(/^\$2[aby]\$10\$/);
    expect(await verifyHash('4321', r.pinHash!)).toBe(true);

    const mgr = json(
      await O.post('/users', {
        nameAr: 'مدير',
        nameEn: 'Mgr',
        role: 'manager',
        pin: '1111',
        email: ' Mgr@Test.Local ',
        password: 'MgrPass123',
      }),
    );
    expect(mgr.email).toBe('mgr@test.local');
    expect((await row(mgr.id)).passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect((await login('mgr@test.local', 'MgrPass123')).res.statusCode).toBe(200);
  });

  it('list, get, order by id, soft-deleted users hidden', async () => {
    const list = json(await O.get('/users')).items as { id: string }[];
    const ids = list.map((x) => x.id);
    expect(ids).toEqual([...ids].sort());
    expect(ids).toContain(a.ownerId);
    const k = json(
      await O.post('/users', { nameAr: 'ك', nameEn: 'K', role: 'kitchen', pin: '2222' }),
    );
    expect((await O.get(`/users/${k.id}`)).statusCode).toBe(200);
    expect((await O.del(`/users/${k.id}`)).statusCode).toBe(204);
    expect((await O.get(`/users/${k.id}`)).statusCode).toBe(404);
    expect(json(await O.get('/users')).items.map((x: { id: string }) => x.id)).not.toContain(k.id);
  });

  it('PATCH: partial fields, version conflict, PIN set/clear, flags', async () => {
    const u = json(
      await O.post('/users', { nameAr: 'م', nameEn: 'M', role: 'manager', pin: '1212' }),
    );
    const p = await O.patch(`/users/${u.id}`, { version: 1, nameEn: 'M2', pin: '3434' });
    expect(json(p)).toMatchObject({ nameEn: 'M2', nameAr: 'م', version: 2, hasPin: true });
    expect(await verifyHash('3434', (await row(u.id)).pinHash!)).toBe(true);
    const stale = await O.patch(`/users/${u.id}`, { version: 1, nameEn: 'x' });
    expect(errOf(stale)).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: 2 },
    });
    // manager requires a PIN
    const clear = await O.patch(`/users/${u.id}`, { version: 2, pin: null });
    expect(clear.statusCode).toBe(400);
    expect(errOf(clear).details).toEqual([{ path: ['pin'], message: 'pin_required' }]);
    // manager login is optional but both-or-neither
    const half = await O.patch(`/users/${u.id}`, { version: 2, email: 'half@test.local' });
    expect(errOf(half).details).toEqual([{ path: ['password'], message: 'password_required' }]);
    const both = await O.patch(`/users/${u.id}`, {
      version: 2,
      email: 'half@test.local',
      password: 'HalfPass123',
    });
    expect(json(both)).toMatchObject({ email: 'half@test.local', hasPassword: true, version: 3 });
    const rm = await O.patch(`/users/${u.id}`, { version: 3, email: null });
    expect(json(rm)).toMatchObject({ email: null, hasPassword: false });
    expect((await row(u.id)).passwordHash).toBeNull();
  });

  it('role rules on create and patch (credentials per role)', async () => {
    expect((await O.post('/users', { nameAr: 'x', nameEn: 'x', role: 'cashier' })).statusCode).toBe(
      400,
    ); // pin required
    expect(
      (
        await O.post('/users', {
          nameAr: 'x',
          nameEn: 'x',
          role: 'cashier',
          pin: '1234',
          email: 'c@test.local',
          password: 'Password1',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await O.post('/users', { nameAr: 'x', nameEn: 'x', role: 'admin', email: 'a@test.local' }))
        .statusCode,
    ).toBe(400); // password required
    expect(
      (
        await O.post('/users', {
          nameAr: 'x',
          nameEn: 'x',
          role: 'owner',
          email: 'o@test.local',
          password: 'Password1',
          branchId: a.branchId,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await O.post('/users', { nameAr: 'x', nameEn: 'x', role: 'cashier', pin: '12' })).statusCode,
    ).toBe(400);
    expect(
      (
        await O.post('/users', {
          nameAr: 'x',
          nameEn: 'x',
          role: 'cashier',
          pin: '1234',
          branchId: b.branchId,
        })
      ).statusCode,
    ).toBe(404); // foreign branch

    // manager with login -> cashier: server clears email+password itself
    const m = json(
      await O.post('/users', {
        nameAr: 'م',
        nameEn: 'M',
        role: 'manager',
        pin: '1212',
        email: 'tocash@test.local',
        password: 'ToCash1234',
      }),
    );
    const withLogin = await O.patch(`/users/${m.id}`, {
      version: 1,
      role: 'cashier',
      email: 'new@test.local',
    });
    expect(withLogin.statusCode).toBe(400);
    const demoted = await O.patch(`/users/${m.id}`, { version: 1, role: 'cashier' });
    expect(demoted.statusCode).toBe(200);
    expect(json(demoted)).toMatchObject({ role: 'cashier', email: null, hasPassword: false });
    expect((await row(m.id)).passwordHash).toBeNull();
    // promote cashier -> admin needs login
    const noLogin = await O.patch(`/users/${m.id}`, { version: 2, role: 'admin' });
    expect(noLogin.statusCode).toBe(400);
    const promoted = await O.patch(`/users/${m.id}`, {
      version: 2,
      role: 'admin',
      email: 'promo@test.local',
      password: 'PromoPass1',
    });
    expect(json(promoted).role).toBe('admin');
  });

  it('email: unique across tenants (case-insensitive), freed on delete', async () => {
    const e = 'unique@test.local';
    const u = json(
      await O.post('/users', {
        nameAr: 'u',
        nameEn: 'u',
        role: 'manager',
        pin: '1212',
        email: e,
        password: 'Password123',
      }),
    );
    const dup = await O.post('/users', {
      nameAr: 'u',
      nameEn: 'u',
      role: 'manager',
      pin: '1212',
      email: ' UNIQUE@test.local ',
      password: 'Password123',
    });
    expect(dup.statusCode).toBe(409);
    expect(errOf(dup).details).toEqual({ reason: 'duplicate', field: 'email' });
    // another tenant too (decision #14)
    const cross = await B.post('/users', {
      nameAr: 'u',
      nameEn: 'u',
      role: 'manager',
      pin: '1212',
      email: e,
      password: 'Password123',
    });
    expect(errOf(cross).details).toEqual({ reason: 'duplicate', field: 'email' });
    // patch to a taken email
    const other = json(
      await O.post('/users', {
        nameAr: 'o',
        nameEn: 'o',
        role: 'manager',
        pin: '1212',
        email: 'other-e@test.local',
        password: 'Password123',
      }),
    );
    const clash = await O.patch(`/users/${other.id}`, { version: 1, email: e });
    expect(errOf(clash).details).toEqual({ reason: 'duplicate', field: 'email' });
    await O.del(`/users/${u.id}`);
    expect(
      (
        await B.post('/users', {
          nameAr: 'u',
          nameEn: 'u',
          role: 'manager',
          pin: '1212',
          email: e,
          password: 'Password123',
        })
      ).statusCode,
    ).toBe(201);
  });

  it('is tenant-isolated', async () => {
    const u = json(
      await O.post('/users', { nameAr: 'خ', nameEn: 'Priv', role: 'kitchen', pin: '1234' }),
    );
    expect((await B.get(`/users/${u.id}`)).statusCode).toBe(404);
    expect((await B.patch(`/users/${u.id}`, { version: 1, nameEn: 'x' })).statusCode).toBe(404);
    expect((await B.del(`/users/${u.id}`)).statusCode).toBe(404);
    expect(json(await B.get('/users')).items.map((x: { id: string }) => x.id)).not.toContain(u.id);
    expect((await row(u.id)).deletedAt).toBeNull();
  });
});

describe('staff rules', () => {
  it('self-protection: no self delete, deactivation, role or branch change', async () => {
    const me = json(await ADM.get(`/users/${adminId}`));
    const del = await ADM.del(`/users/${adminId}`);
    expect(del.statusCode).toBe(403);
    expect(errOf(del).details).toEqual({ reason: 'self_change' });
    for (const body of [{ isActive: false }, { role: 'manager' }, { branchId: a.branchId }]) {
      const r = await ADM.patch(`/users/${adminId}`, { version: me.version, ...body });
      expect(r.statusCode, JSON.stringify(body)).toBe(403);
      expect(errOf(r).details).toEqual({ reason: 'self_change' });
    }
    const o = await O.del(`/users/${a.ownerId}`);
    expect(errOf(o).details).toEqual({ reason: 'self_change' });
    // allowed: own names, PIN and password
    const ok = await ADM.patch(`/users/${adminId}`, {
      version: me.version,
      nameEn: 'Admin Renamed',
      pin: '9999',
      role: 'admin',
    });
    expect(ok.statusCode).toBe(200);
    expect(json(ok)).toMatchObject({ nameEn: 'Admin Renamed', hasPin: true });
  });

  it('hierarchy: admin cannot grant/touch owner or admin; admin can manage manager/cashier/kitchen', async () => {
    const own = await ADM.post('/users', {
      nameAr: 'x',
      nameEn: 'x',
      role: 'owner',
      email: 'o2@test.local',
      password: 'Password123',
    });
    expect(own.statusCode).toBe(403);
    expect(errOf(own).details).toEqual({ reason: 'role_hierarchy' });
    expect(
      (
        await ADM.post('/users', {
          nameAr: 'x',
          nameEn: 'x',
          role: 'admin',
          email: 'o3@test.local',
          password: 'Password123',
        })
      ).statusCode,
    ).toBe(403);
    const target = json(await O.get(`/users/${admin2Id}`));
    for (const r of [
      await ADM.patch(`/users/${admin2Id}`, { version: target.version, nameEn: 'hack' }),
      await ADM.patch(`/users/${a.ownerId}`, { version: 1, nameEn: 'hack' }),
      await ADM.del(`/users/${admin2Id}`),
      await ADM.del(`/users/${a.ownerId}`),
    ]) {
      expect(r.statusCode).toBe(403);
      expect(errOf(r).details).toEqual({ reason: 'role_hierarchy' });
    }
    const mgr = json(
      await ADM.post('/users', { nameAr: 'م', nameEn: 'M', role: 'manager', pin: '1212' }),
    );
    // cannot promote a manager to admin
    expect(
      errOf(
        await ADM.patch(`/users/${mgr.id}`, {
          version: 1,
          role: 'admin',
          email: 'p@test.local',
          password: 'Password123',
        }),
      ).details,
    ).toEqual({ reason: 'role_hierarchy' });
    expect((await ADM.patch(`/users/${mgr.id}`, { version: 1, nameEn: 'M2' })).statusCode).toBe(
      200,
    );
    expect((await ADM.del(`/users/${mgr.id}`)).statusCode).toBe(204);
    // owner may manage admins
    expect(
      (await O.patch(`/users/${admin2Id}`, { version: target.version, nameEn: 'Admin2 by owner' }))
        .statusCode,
    ).toBe(200);
  });

  it('owners: a second owner may demote/deactivate/delete the first; the actor always stays as the remaining owner', async () => {
    // last_owner (409) is defence in depth: self-protection and "the actor is an active owner" make it
    // unreachable through the API except in a race, so here we pin down the reachable behaviour.
    const t = await createTestTenant(ctx.db, 'Owners');
    const T = client(ctx.app, (await login(t.ownerEmail, t.ownerPassword)).token);
    const email2 = `o2-${t.tenantId}@test.local`;
    const second = json(
      await T.post('/users', {
        nameAr: 'م٢',
        nameEn: 'Owner2',
        role: 'owner',
        email: email2,
        password: 'OwnerPass2',
      }),
    );
    expect(second.branchId).toBeNull();
    const T2 = client(ctx.app, (await login(email2, 'OwnerPass2')).token);
    const demoted = await T2.patch(`/users/${t.ownerId}`, { version: 1, role: 'admin' });
    expect(demoted.statusCode).toBe(200);
    expect(json(demoted).role).toBe('admin');
    // the demoted user no longer counts: T2 is the only owner and cannot be removed by anyone else
    const asAdmin = client(ctx.app, (await login(t.ownerEmail, t.ownerPassword)).token);
    expect(errOf(await asAdmin.del(`/users/${second.id}`)).details).toEqual({
      reason: 'role_hierarchy',
    });
    expect(errOf(await T2.del(`/users/${second.id}`)).details).toEqual({ reason: 'self_change' });
    expect(
      errOf(await T2.patch(`/users/${second.id}`, { version: 1, isActive: false })).details,
    ).toEqual({ reason: 'self_change' });
    expect(
      errOf(
        await T2.patch(`/users/${second.id}`, { version: 1, role: 'admin', branchId: t.branchId }),
      ).details,
    ).toEqual({ reason: 'self_change' });
    expect((await T2.del(`/users/${t.ownerId}`)).statusCode).toBe(204);
    const owners = await ctx.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.tenantId, t.tenantId),
          eq(users.role, 'owner'),
          eq(users.isActive, true),
          isNull(users.deletedAt),
        ),
      );
    expect(owners.map((o) => o.id)).toEqual([second.id]);
  });
});

describe('session effects and branch scope', () => {
  it('password/role/isActive change and delete revoke refresh tokens', async () => {
    const u = json(
      await O.post('/users', {
        nameAr: 's',
        nameEn: 's',
        role: 'manager',
        pin: '1212',
        email: 'sess@test.local',
        password: 'SessPass123',
      }),
    );
    const active = async () =>
      (
        await ctx.db
          .select()
          .from(refreshTokens)
          .where(and(eq(refreshTokens.userId, u.id), isNull(refreshTokens.revokedAt)))
      ).length;
    await login('sess@test.local', 'SessPass123');
    expect(await active()).toBe(1);
    expect((await O.patch(`/users/${u.id}`, { version: 1, nameEn: 'only name' })).statusCode).toBe(
      200,
    );
    expect(await active()).toBe(1);
    expect(
      (await O.patch(`/users/${u.id}`, { version: 2, password: 'NewPass12345' })).statusCode,
    ).toBe(200);
    expect(await active()).toBe(0);
    await login('sess@test.local', 'NewPass12345');
    expect(await active()).toBe(1);
    await O.patch(`/users/${u.id}`, { version: 3, isActive: false });
    expect(await active()).toBe(0);
    await O.patch(`/users/${u.id}`, { version: 4, isActive: true });
    expect((await login('sess@test.local', 'NewPass12345')).res.statusCode).toBe(200);
    expect(await active()).toBe(1);
    await O.del(`/users/${u.id}`);
    expect(await active()).toBe(0);
    expect((await login('sess@test.local', 'NewPass12345')).res.statusCode).toBe(401);
  });

  it('branch-bound admin lists and manages only their branch', async () => {
    const b1 = json(
      await O.post('/users', {
        nameAr: 'ف١',
        nameEn: 'B1 admin',
        role: 'admin',
        email: 'b1admin@test.local',
        password: 'B1AdminPass',
        branchId: a.branchId,
      }),
    );
    const B1 = client(ctx.app, (await login('b1admin@test.local', 'B1AdminPass')).token);
    const listed = json(await B1.get('/users')).items as { id: string; branchId: string | null }[];
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.every((x) => x.branchId === a.branchId)).toBe(true);
    expect(listed.map((x) => x.id)).toContain(a.cashierId);
    expect(listed.map((x) => x.id)).not.toContain(a2.cashierId);
    expect(listed.map((x) => x.id)).not.toContain(a.ownerId);
    expect((await B1.get(`/users/${a2.cashierId}`)).statusCode).toBe(404);
    expect((await B1.patch(`/users/${a2.cashierId}`, { version: 1, nameEn: 'x' })).statusCode).toBe(
      404,
    );
    expect((await B1.del(`/users/${a2.cashierId}`)).statusCode).toBe(404);
    // creating: defaults to own branch; other branch / tenant-wide are 403 branch_scope
    const made = json(
      await B1.post('/users', { nameAr: 'ك', nameEn: 'Cash', role: 'cashier', pin: '1212' }),
    );
    expect(made.branchId).toBe(a.branchId);
    for (const branchId of [a2.branchId, null]) {
      const r = await B1.post('/users', {
        nameAr: 'ك',
        nameEn: 'Cash',
        role: 'cashier',
        pin: '1212',
        branchId,
      });
      expect(r.statusCode).toBe(403);
      expect(errOf(r).details).toEqual({ reason: 'branch_scope' });
    }
    const mv = await B1.patch(`/users/${made.id}`, { version: 1, branchId: a2.branchId });
    expect(errOf(mv).details).toEqual({ reason: 'branch_scope' });
    expect(b1.branchId).toBe(a.branchId);
  });
});

describe('login normalisation', () => {
  it('accepts an email with surrounding whitespace and upper case', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: `  ${a.ownerEmail.toUpperCase()}  `, password: a.ownerPassword },
    });
    expect(res.statusCode).toBe(200);
  });
});
