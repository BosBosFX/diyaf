import type { InjectOptions } from 'fastify';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bearer,
  createTestApp,
  createTestTenant,
  findSecretLeak,
  loginOwner,
  registerDevice,
  type TestCtx,
  type TestTenant,
} from './helpers';

const api = '/api/v1';
let ctx: TestCtx;
let t: TestTenant;
let token: string;

const inject = (opts: InjectOptions) => ctx.app.inject(opts);

beforeAll(async () => {
  ctx = await createTestApp();
  t = await createTestTenant(ctx.db, 'Data');
  token = (await loginOwner(ctx.app, t)).token;
});
afterAll(async () => {
  await ctx.close();
});

describe('device code sequence', () => {
  it('never reuses a code after revoke (P01 revoked -> next is P02), per type', async () => {
    const t2 = await createTestTenant(ctx.db, 'Seq');
    const tok = (await loginOwner(ctx.app, t2)).token;
    const p1 = (await registerDevice(ctx.app, tok, 'pos')).body;
    expect(p1.device.code).toBe('P01');
    await inject({
      method: 'POST',
      url: `${api}/devices/${p1.device.id}/revoke`,
      headers: bearer(tok),
    });
    expect((await registerDevice(ctx.app, tok, 'pos')).body.device.code).toBe('P02');
    // KDS sequence is independent
    expect((await registerDevice(ctx.app, tok, 'kds')).body.device.code).toBe('K01');
    // the sequence is per tenant: another tenant starts at P01
    const t3 = await createTestTenant(ctx.db, 'Seq2');
    const tok3 = (await loginOwner(ctx.app, t3)).token;
    expect((await registerDevice(ctx.app, tok3, 'pos')).body.device.code).toBe('P01');
  });

  it('never reuses a code after the highest device is revoked, even with several revokes', async () => {
    const t2 = await createTestTenant(ctx.db, 'Seq3');
    const tok = (await loginOwner(ctx.app, t2)).token;
    const codes: string[] = [];
    for (let i = 0; i < 3; i++) {
      const d = (await registerDevice(ctx.app, tok, 'pos')).body;
      codes.push(d.device.code);
      await inject({
        method: 'POST',
        url: `${api}/devices/${d.device.id}/revoke`,
        headers: bearer(tok),
      });
    }
    expect(codes).toEqual(['P01', 'P02', 'P03']);
  });
});

describe('secrets in responses', () => {
  it('the device token is returned once: GET /devices has neither token nor hash', async () => {
    const reg = await registerDevice(ctx.app, token, 'pos', 'Once');
    expect(reg.body.deviceToken).toMatch(/^dvt_/);
    expect(reg.res.json().device).not.toHaveProperty('tokenHash');
    const list = await inject({ method: 'GET', url: `${api}/devices`, headers: bearer(token) });
    const text = list.body;
    expect(text).not.toContain(reg.body.deviceToken);
    expect(text).not.toContain('dvt_');
    expect(text).not.toMatch(/tokenHash|token_hash|deviceToken/);
    for (const d of list.json().items) {
      expect(Object.keys(d).sort()).toEqual(
        [
          'branchId',
          'code',
          'id',
          'lastSeenAt',
          'name',
          'pendingOps',
          'pendingReportedAt',
          'revokedAt',
          'stationId',
          'type',
          'version',
        ].sort(),
      );
    }
    const me = await inject({
      method: 'GET',
      url: `${api}/device/me`,
      headers: bearer(reg.body.deviceToken),
    });
    expect(me.body).not.toContain(reg.body.deviceToken);
  });

  it('the stored device token hash is sha256, not the token', async () => {
    const reg = await registerDevice(ctx.app, token, 'pos', 'Stored');
    const rows = await ctx.db.execute(
      sql`select token_hash from devices where id = ${reg.body.device.id}`,
    );
    const hash = (rows.rows[0] as { token_hash: string }).token_hash;
    expect(hash).not.toBe(reg.body.deviceToken);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('no response carries password/PIN hashes (bcrypt strings or *hash keys); scanner self-test', async () => {
    const dev = (await registerDevice(ctx.app, token, 'pos', 'Scan')).body;
    const pin = await inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(dev.deviceToken),
      payload: { userId: t.cashierId, pin: t.cashierPin },
    });
    // helpers.guardResponses already scans each of these; assert explicitly as well
    const bodies = [
      (await loginOwner(ctx.app, t)).res.body,
      (await inject({ method: 'GET', url: `${api}/auth/me`, headers: bearer(token) })).body,
      (
        await inject({
          method: 'GET',
          url: `${api}/device/staff`,
          headers: bearer(dev.deviceToken),
        })
      ).body,
      (await inject({ method: 'GET', url: `${api}/device/me`, headers: bearer(dev.deviceToken) }))
        .body,
      pin.body,
    ];
    for (const b of bodies) {
      expect(b).not.toMatch(/\$2[aby]\$/);
      expect(b).not.toMatch(/passwordHash|pinHash|password_hash|pin_hash/i);
    }
    expect(findSecretLeak({ a: [{ pinHash: 'x' }] })).toBe('$.a[0].pinHash');
    expect(findSecretLeak({ s: '$2b$10$abcdefghijklmnopqrstuv' })).toContain('$.s');
    expect(findSecretLeak({ invoiceChain: { lastHash: 'abc' } })).toBeNull();
  });

  it('the DB stores bcrypt hashes, never the raw password or PIN', async () => {
    const rows = await ctx.db.execute(
      sql`select password_hash, pin_hash from users where tenant_id = ${t.tenantId}`,
    );
    for (const r of rows.rows as { password_hash: string | null; pin_hash: string | null }[]) {
      if (r.password_hash) expect(r.password_hash).toMatch(/^\$2[aby]\$/);
      if (r.pin_hash) expect(r.pin_hash).toMatch(/^\$2[aby]\$/);
    }
  });
});

describe('error envelope', () => {
  const shape = (res: { json: () => { error: Record<string, unknown> } }) => {
    const e = res.json().error;
    expect(
      Object.keys(e).every((k) => ['code', 'message', 'details', 'requestId'].includes(k)),
    ).toBe(true);
    expect(typeof e.code).toBe('string');
    expect(typeof e.message).toBe('string');
    expect(typeof e.requestId).toBe('string');
    expect((e.requestId as string).length).toBeGreaterThan(0);
    return e;
  };

  it('400 / 401 / 403 / 404 share one envelope and the right codes', async () => {
    const r400 = await inject({
      method: 'POST',
      url: `${api}/auth/login`,
      payload: { email: 'bad' },
    });
    const r401 = await inject({ method: 'GET', url: `${api}/auth/me` });
    const dev = (await registerDevice(ctx.app, token)).body;
    const r403 = await inject({
      method: 'GET',
      url: `${api}/devices`,
      headers: bearer(dev.deviceToken),
    });
    const r404 = await inject({ method: 'GET', url: `${api}/no-such-route` });
    const r404b = await inject({
      method: 'POST',
      url: `${api}/devices/${'0198aaaa-0000-7000-8000-000000000000'}/revoke`,
      headers: bearer(token),
    });
    expect([
      r400.statusCode,
      r401.statusCode,
      r403.statusCode,
      r404.statusCode,
      r404b.statusCode,
    ]).toEqual([400, 401, 403, 404, 404]);
    expect(shape(r400).code).toBe('VALIDATION_FAILED');
    expect(shape(r401).code).toBe('UNAUTHENTICATED');
    expect(shape(r403).code).toBe('FORBIDDEN');
    expect(shape(r404).code).toBe('NOT_FOUND');
    expect(shape(r404b).code).toBe('NOT_FOUND');
  });

  it('the envelope echoes x-request-id', async () => {
    const res = await inject({
      method: 'GET',
      url: `${api}/auth/me`,
      headers: { 'x-request-id': 'qa-req-123' },
    });
    expect(res.headers['x-request-id']).toBe('qa-req-123');
    expect(res.json().error.requestId).toBe('qa-req-123');
  });

  it('429 uses the same envelope', async () => {
    const limited = await createTestApp({ login: 1, pin: 1 });
    try {
      const go = () =>
        limited.app.inject({
          method: 'POST',
          url: `${api}/auth/login`,
          payload: { email: 'x@y.com', password: 'wrongwrong' },
        });
      await go();
      const res = await go();
      expect(res.statusCode).toBe(429);
      const e = res.json().error;
      expect(e.code).toBe('RATE_LIMITED');
      expect(typeof e.message).toBe('string');
      expect(typeof e.requestId).toBe('string');
      expect(
        Object.keys(e).every((k) => ['code', 'message', 'details', 'requestId'].includes(k)),
      ).toBe(true);
    } finally {
      await limited.close();
    }
  });

  it('malformed JSON and oversized/odd bodies stay inside the envelope, never a 500', async () => {
    const res = await inject({
      method: 'POST',
      url: `${api}/auth/login`,
      headers: { 'content-type': 'application/json' },
      payload: '{"email": ',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.requestId).toBeTruthy();
  });
});

describe('schema guard: tenancy columns', () => {
  // pg_catalog only: information_schema views are slow and have variable plans.
  const publicTables = sql`select c.oid, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')`;

  it('every public business table has tenant_id uuid NOT NULL (only tenants and the platform realm are exempt)', async () => {
    // M14: the platform realm tables (§20.1) are deliberately not tenant-scoped.
    const GLOBAL_TABLES = new Set([
      'tenants',
      'platform_admins',
      'platform_refresh_tokens',
      'platform_audit_log',
      // M16 (§21.6): the AI platform realm (providers, models, defaults) is not tenant-scoped.
      'ai_providers',
      'ai_models',
      'ai_platform_settings',
    ]);
    const tables = await ctx.db.execute(publicTables);
    const names = (tables.rows as { relname: string }[]).map((r) => r.relname);
    expect(names.length).toBeGreaterThan(15);
    const cols = await ctx.db.execute(sql`
      select c.relname, a.attnotnull, format_type(a.atttypid, a.atttypmod) as type
      from pg_attribute a join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attname = 'tenant_id'
        and a.attnum > 0 and not a.attisdropped`);
    const byTable = new Map(
      (cols.rows as { relname: string; attnotnull: boolean; type: string }[]).map((r) => [
        r.relname,
        r,
      ]),
    );
    const problems: string[] = [];
    for (const n of names) {
      if (GLOBAL_TABLES.has(n)) continue;
      const c = byTable.get(n);
      if (!c) problems.push(`${n}: no tenant_id column`);
      else if (!c.attnotnull) problems.push(`${n}.tenant_id is nullable`);
      else if (c.type !== 'uuid') problems.push(`${n}.tenant_id is ${c.type}, expected uuid`);
    }
    expect(problems).toEqual([]);
  });

  /** Tables having `col` (excluding `exclude`) with no single-column FK on it to `target`. */
  async function missingFk(col: string, target: string, exclude: string) {
    const res = await ctx.db.execute(sql`
      select c.relname from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attname = ${col}
        and a.attnum > 0 and not a.attisdropped and c.relname <> ${exclude}
        and not exists (
          select 1 from pg_constraint k
          where k.contype = 'f' and k.conrelid = c.oid
            and k.confrelid = (quote_ident('public') || '.' || quote_ident(${target}))::regclass
            and a.attnum = any (k.conkey))`);
    return (res.rows as { relname: string }[]).map((r) => r.relname);
  }

  it('every tenant_id has a foreign key to tenants(id)', async () => {
    expect(await missingFk('tenant_id', 'tenants', 'tenants')).toEqual([]);
  });

  it('branch_id columns on business tables have a foreign key to branches', async () => {
    expect(await missingFk('branch_id', 'branches', 'branches')).toEqual([]);
  });
});
