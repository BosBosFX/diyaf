import { AI_TOOL_NAMES, newId } from '@diyaf/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { executeTool } from '../src/ai/tools';
import { resolveScope, tenantToday } from '../src/routes/reports/service';
import type { UserAuth } from '../src/plugins/auth';
import { aiProviders, platformAuditLog, tenantAiConfig, users } from '../src/db/schema';
import { and } from 'drizzle-orm';
import { ask, createDemoCtx, type DemoCtx } from './ai-helpers';
import { bearer, createTestTenant } from './helpers';
import { api } from './m1-helpers';
import { adminToken } from './m14-helpers';

/** M16.3 gaps vs ARCHITECTURE §21.12: crafted tool args, scope widening, cap before provider, key hygiene. */
let c: DemoCtx;
let fakeModelRef = '';
let other: Awaited<ReturnType<typeof createTestTenant>>;
let otherAuth: UserAuth;
let managerAuth: UserAuth;
let otherToken = '';

const DEMO_DATA = /Kabsa|Jeddah|Riyadh|جدة|الرياض|كبسة/;
const CRAFTED = [
  'B01',
  'B02',
  "B01' OR '1'='1",
  '00000000-0000-0000-0000-000000000000',
  '../../etc/passwd',
  '%',
  'B02;DROP TABLE orders;--',
];

async function authOf(email: string): Promise<UserAuth> {
  const [u] = await c.db.select().from(users).where(eq(users.email, email));
  if (!u) throw new Error(`no user ${email}`);
  return {
    kind: 'user',
    tenantId: u.tenantId,
    branchId: u.branchId,
    userId: u.id,
    role: u.role as UserAuth['role'],
    deviceId: null,
    amr: 'pwd',
  };
}
async function run(auth: UserAuth, name: string, args: Record<string, unknown>) {
  const scope = await resolveScope(c.db, auth, null);
  const { today, timezone } = await tenantToday(c.db, auth.tenantId);
  return executeTool(c.db, auth, { today, timezone, scope }, name, JSON.stringify(args));
}
const argsFor = (period: string, branchCode: string | null) => ({
  period,
  from: period === 'custom' ? '2020-01-01' : null,
  to: period === 'custom' ? '2030-01-01' : null,
  branchCode,
});

beforeAll(async () => {
  c = await createDemoCtx('m16iso');
  const [cfg] = await c.db
    .select()
    .from(tenantAiConfig)
    .where(eq(tenantAiConfig.tenantId, c.tenantId));
  fakeModelRef = cfg?.modelId ?? '';
  other = await createTestTenant(c.db, 'Other');
  await c.db
    .insert(tenantAiConfig)
    .values({ id: newId(), tenantId: other.tenantId, enabled: true, modelId: fakeModelRef });
  otherAuth = await authOf(other.ownerEmail);
  managerAuth = await authOf('manager@diyaf.demo');
  otherToken = (
    (
      await c.app.inject({
        method: 'POST',
        url: `${api}/auth/login`,
        payload: { email: other.ownerEmail, password: other.ownerPassword },
      })
    ).json() as { accessToken: string }
  ).accessToken;
}, 300_000);
afterAll(async () => {
  await c.close();
});

describe('crafted tool arguments never cross tenants', () => {
  it.each([...AI_TOOL_NAMES])(
    '%s: tenant B with demo branch codes / ids / injection strings sees no demo data',
    async (tool) => {
      for (const code of CRAFTED) {
        for (const period of ['this_month', 'custom']) {
          const r = await run(otherAuth, tool, argsFor(period, code));
          const text = JSON.stringify(r);
          expect(text, `${tool} ${code}`).not.toMatch(DEMO_DATA);
          expect(text, `${tool} ${code}`).not.toContain(c.tenantId);
          expect(text, `${tool} ${code}`).not.toContain(c.B1);
          expect(text, `${tool} ${code}`).not.toContain(c.B2);
        }
      }
    },
  );

  it('the injection string is data, never SQL: the demo orders table is intact', async () => {
    const before = (await c.db.execute(sql`select count(*)::int as n from orders`)).rows[0];
    await run(otherAuth, 'get_sales_summary', argsFor('today', "B02';DROP TABLE orders;--"));
    expect((await c.db.execute(sql`select count(*)::int as n from orders`)).rows[0]).toEqual(
      before,
    );
  });

  it("a body branchId of another tenant's branch is refused, with no stream and no ledger row", async () => {
    for (const branchId of [c.B1, c.B2]) {
      const r = await ask(c.app, otherToken, 'sales', { branchId });
      expect(r.res.statusCode, r.res.body).toBeGreaterThanOrEqual(400);
      expect(r.res.statusCode).toBeLessThan(500);
      expect(r.res.body).not.toMatch(DEMO_DATA);
      expect(r.events).toEqual([]);
    }
    const n = (
      await c.db.execute(
        sql`select count(*)::int as n from ai_usage where tenant_id = ${other.tenantId}`,
      )
    ).rows[0] as { n: number };
    expect(n.n).toBe(0);
  });

  it('a tenant-B ask never writes a ledger row under tenant A (and vice versa)', async () => {
    const r = await ask(c.app, otherToken, 'sales [[fake:branch:B01]]');
    expect(r.events.at(-1)?.type).toBe('done');
    const rows = (
      await c.db.execute(
        sql`select tenant_id from ai_usage where request_id = ${(r.events[0] as { askId: string }).askId}`,
      )
    ).rows as { tenant_id: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((x) => x.tenant_id === other.tenantId)).toBe(true);
  });
});

describe('a branch-bound manager cannot widen scope', () => {
  it.each(AI_TOOL_NAMES.filter((t) => t !== 'compare_branches' && t !== 'get_profit_and_loss'))(
    '%s: the other branch code is refused with no figures',
    async (tool) => {
      for (const code of ['B02', 'b02', ' B02', "B02' OR 1=1 --"]) {
        const r = JSON.stringify(await run(managerAuth, tool, argsFor('this_month', code)));
        expect(r, `${tool} ${code}`).not.toMatch(/Jeddah|جدة/);
        expect(r, `${tool} ${code}`).not.toContain(c.B2);
      }
    },
  );

  it.each(['compare_branches', 'get_profit_and_loss'])('%s is refused outright', async (tool) => {
    const r = JSON.stringify(await run(managerAuth, tool, argsFor('this_month', null)));
    expect(r).toMatch(/not_allowed/);
    expect(r).not.toMatch(/Jeddah|جدة/);
  });

  it('request-level widening: null or the other branch never yields more than B1', async () => {
    const nul = await ask(c.app, c.tokens.manager, 'sales', { branchId: null });
    expect((nul.events[0] as { branchId: string }).branchId).toBe(c.B1);
    const wide = await ask(c.app, c.tokens.manager, 'sales', { branchId: c.B2 });
    expect(wide.res.statusCode).toBe(403);
    expect(wide.events).toEqual([]);
    const cmp = await ask(c.app, c.tokens.manager, 'compare branches [[fake:branch:B02]]');
    expect(cmp.text).not.toMatch(/Jeddah/);
  });
});

describe('cap: blocked before any provider call', () => {
  const setCfg = (patch: Partial<typeof tenantAiConfig.$inferInsert>) =>
    c.db.update(tenantAiConfig).set(patch).where(eq(tenantAiConfig.tenantId, c.tenantId));
  afterEach(async () => {
    vi.restoreAllMocks();
    await setCfg({ enabled: true, modelId: fakeModelRef, monthlyCapMicros: null });
  });

  it('cap 0, a spent cap and a disabled tenant: zero gateway.stream calls, zero new ledger rows', async () => {
    const spy = vi.spyOn(c.app.ai.gateway, 'stream');
    const rowsBefore = async () =>
      Number(
        (
          (await c.db.execute(sql`select count(*) as n from ai_usage`)).rows[0] as {
            n: string;
          }
        ).n,
      );
    const n0 = await rowsBefore();
    await setCfg({ monthlyCapMicros: 0 });
    expect((await ask(c.app, c.tokens.owner, 'sales')).res.statusCode).toBe(429);
    await setCfg({ monthlyCapMicros: 1 }); // ledger already holds more than 1 µUSD
    expect((await ask(c.app, c.tokens.owner, 'sales')).res.statusCode).toBe(429);
    await setCfg({ monthlyCapMicros: null, enabled: false });
    const off = await ask(c.app, c.tokens.owner, 'sales');
    expect(off.res.statusCode).toBe(403);
    expect(off.res.json().error.code).toBe('AI_DISABLED');
    expect(spy).toHaveBeenCalledTimes(0);
    expect(await rowsBefore()).toBe(n0);
  });

  it('tenant-facing bodies (status, ask refusal, insight) carry a percentage and never USD or micros', async () => {
    await setCfg({ monthlyCapMicros: 0 });
    const bodies = [
      (await ask(c.app, c.tokens.owner, 'sales')).res.body,
      (
        await c.app.inject({
          method: 'GET',
          url: `${api}/ai/status`,
          headers: bearer(c.tokens.owner),
        })
      ).body,
      (
        await c.app.inject({
          method: 'GET',
          url: `${api}/ai/insight`,
          headers: bearer(c.tokens.owner),
        })
      ).body,
    ];
    for (const b of bodies) expect(b).not.toMatch(/usd|micros|cost|price|\$/i);
    expect(bodies[1]).toMatch(/usedBp|percent/i);
  });
});

describe('provider key hygiene', () => {
  const KEY = 'sk-m16-SECRET-9876543210-zzzz';
  afterEach(() => vi.restoreAllMocks());

  it('after PUT key the secret is absent from list, detail, audit endpoint and every logger call, even when the provider call fails', async () => {
    const a = await adminToken(c.app, c.db);
    const call = (method: 'GET' | 'PUT', url: string, payload?: object) =>
      c.app.inject({
        method,
        url: `${api}/platform${url}`,
        headers: bearer(a.token),
        ...(payload ? { payload } : {}),
      });
    const logged: unknown[] = [];
    for (const lvl of ['info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(c.app.log, lvl).mockImplementation(((...args: unknown[]) => {
        // Fastify's own request lines carry the raw req (serialised and trimmed by pino later): out of scope here
        if (typeof args[1] === 'string' && args[1].startsWith('ai.')) logged.push(args);
      }) as never);
    }
    const [openai] = await c.db.select().from(aiProviders).where(eq(aiProviders.slug, 'openai'));
    if (!openai) throw new Error('no openai provider');
    // an unreachable local endpoint: the real OpenAI adapter fails fast and no external network is used
    await c.db
      .update(aiProviders)
      .set({ baseUrl: 'http://127.0.0.1:9/v1' })
      .where(eq(aiProviders.id, openai.id));
    const put = await call('PUT', `/ai/providers/${openai.id}/key`, { apiKey: KEY });
    expect(put.statusCode, put.body).toBe(200);
    const [sol] = await c.db
      .execute(sql`select id from ai_models where model_id = 'gpt-6.2-sol'`)
      .then((r) => r.rows as { id: string }[]);
    await c.db
      .update(tenantAiConfig)
      .set({ modelId: sol?.id ?? null })
      .where(eq(tenantAiConfig.tenantId, c.tenantId));
    try {
      const failed = await ask(c.app, c.tokens.owner, 'sales');
      expect(failed.res.body).not.toContain(KEY);
      await call('PUT', `/ai/providers/${openai.id}/key`, { apiKey: KEY + '2' }); // rotation writes a second audit row
      const [prov] = await c.db.select().from(aiProviders).where(eq(aiProviders.id, openai.id));
      const secrets = [
        KEY,
        prov?.keyCiphertext ?? '#',
        prov?.keyIv ?? '#',
        prov?.keyAuthTag ?? '#',
      ];
      const bodies = [
        put.body,
        (await call('GET', '/ai/config')).body,
        (await call('GET', `/tenants/${c.tenantId}/ai`)).body,
        (await call('GET', '/audit?limit=200')).body,
        (await call('GET', '/ai/usage?groupBy=tenant')).body,
      ];
      for (const b of bodies) for (const s of secrets) expect(b).not.toContain(s);
      const auditRows = JSON.stringify(await c.db.select().from(platformAuditLog));
      for (const s of secrets) expect(auditRows).not.toContain(s);
      expect(logged.length).toBeGreaterThan(0); // the gateway error + ask lines were seen
      const logText = JSON.stringify(logged);
      for (const s of secrets) expect(logText).not.toContain(s);
      expect(
        (
          await c.db
            .select()
            .from(aiProviders)
            .where(and(eq(aiProviders.id, openai.id)))
        ).length,
      ).toBe(1);
    } finally {
      await c.db.update(aiProviders).set({ baseUrl: null }).where(eq(aiProviders.id, openai.id));
      await c.db
        .update(tenantAiConfig)
        .set({ modelId: fakeModelRef })
        .where(eq(tenantAiConfig.tenantId, c.tenantId));
    }
  }, 60_000);
});
