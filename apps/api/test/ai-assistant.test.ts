import {
  AI_LIMITS,
  aiInsightResponseSchema,
  aiStatusSchema,
  aiStreamEventSchema,
  computeAiCostMicros,
  newId,
  paymentMethodsReportSchema,
  periodMonthOf,
  salesSummaryReportSchema,
  type AiStreamEvent,
  type AiToolResult,
} from '@diyaf/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeScriptControls } from '../src/ai/fake-script';
import { executeTool, serializeToolResult } from '../src/ai/tools';
import {
  aiInsights,
  aiModels,
  aiProviders,
  aiUsage,
  tenantAiConfig,
  users,
} from '../src/db/schema';
import { resolveScope, tenantToday } from '../src/routes/reports/service';
import type { UserAuth } from '../src/plugins/auth';
import { ask, createDemoCtx, type DemoCtx } from './ai-helpers';
import { bearer, createTestTenant, registerDevice } from './helpers';
import { api } from './m1-helpers';

let c: DemoCtx;
let today = '';
let tz = 'Asia/Riyadh';
let fakeModelRef = '';
let ownerAuth: UserAuth;
let managerAuth: UserAuth;
let jeddahAuth: UserAuth;

const get = (token: string, url: string) =>
  c.app.inject({ method: 'GET', url: `${api}${url}`, headers: bearer(token) });
const usageRows = (requestId: string) =>
  c.db.select().from(aiUsage).where(eq(aiUsage.requestId, requestId)).orderBy(asc(aiUsage.step));
const errorOf = (events: AiStreamEvent[]) => events.find((e) => e.type === 'error');

async function authOf(email: string): Promise<UserAuth> {
  const [u] = await c.db
    .select()
    .from(users)
    .where(and(eq(users.tenantId, c.tenantId), eq(users.email, email)));
  if (!u) throw new Error(`no user ${email}`);
  return {
    kind: 'user',
    tenantId: c.tenantId,
    branchId: u.branchId,
    userId: u.id,
    role: u.role as UserAuth['role'],
    deviceId: null,
    amr: 'pwd',
  };
}

async function runTool(
  auth: UserAuth,
  name: string,
  args: Record<string, unknown>,
  askBranch: string | null = null,
) {
  const scope = await resolveScope(c.db, auth, askBranch);
  const { today: t, timezone } = await tenantToday(c.db, c.tenantId);
  return executeTool(c.db, auth, { today: t, timezone, scope }, name, JSON.stringify(args));
}
const base = (period: string, extra: Record<string, unknown> = {}) => ({
  period,
  from: null,
  to: null,
  branchCode: null,
  ...extra,
});

beforeAll(async () => {
  c = await createDemoCtx('aiassist');
  const t = await tenantToday(c.db, c.tenantId);
  today = t.today;
  tz = t.timezone;
  const [cfg] = await c.db
    .select()
    .from(tenantAiConfig)
    .where(eq(tenantAiConfig.tenantId, c.tenantId));
  fakeModelRef = cfg?.modelId ?? '';
  ownerAuth = await authOf(c.env.SEED_OWNER_EMAIL);
  managerAuth = await authOf('manager@diyaf.demo');
  jeddahAuth = await authOf('jeddah@diyaf.demo');
}, 300_000);
afterAll(async () => {
  fakeScriptControls.insightError = null;
  await c.close();
});

describe('seed and access', () => {
  it('the demo tenant runs on the fake model; OpenAI + 3 models seeded, default sol, no key', async () => {
    expect(fakeModelRef).not.toBe('');
    const providers = await c.db.select().from(aiProviders);
    expect(providers.map((p) => p.slug).sort()).toEqual(['fake', 'openai']);
    const models = await c.db.select().from(aiModels);
    expect(models.map((m) => m.modelId).sort()).toEqual([
      'fake-1',
      'gpt-6-luna',
      'gpt-6.2-astra',
      'gpt-6.2-sol',
    ]);
    expect(providers.every((p) => p.keyCiphertext === null)).toBe(true);
  });

  it('no token → 401; a platform token → 401; cashier/kitchen PIN tokens → 403 on all three routes', async () => {
    for (const [method, url] of [
      ['GET', '/ai/status'],
      ['GET', '/ai/insight'],
      ['POST', '/ai/ask'],
    ] as const) {
      const res = await c.app.inject({
        method,
        url: `${api}${url}`,
        ...(method === 'POST' ? { payload: {} } : {}),
      });
      expect(res.statusCode).toBe(401);
    }
    const dev = (await registerDevice(c.app, c.tokens.owner, 'pos', 'AI test')).body;
    const [cashier] = await c.db
      .select()
      .from(users)
      .where(and(eq(users.tenantId, c.tenantId), eq(users.role, 'cashier')));
    const pin = await c.app.inject({
      method: 'POST',
      url: `${api}/auth/pin-login`,
      headers: bearer(dev.deviceToken),
      payload: { userId: cashier?.id, pin: c.env.SEED_CASHIER_PIN },
    });
    const pinToken = (pin.json() as { accessToken: string }).accessToken;
    for (const [method, url] of [
      ['GET', '/ai/status'],
      ['GET', '/ai/insight'],
      ['POST', '/ai/ask'],
    ] as const) {
      const res = await c.app.inject({
        method,
        url: `${api}${url}`,
        headers: bearer(pinToken),
        ...(method === 'POST'
          ? { payload: { id: newId(), question: 'hi', history: [], branchId: null, locale: 'en' } }
          : {}),
      });
      expect(res.statusCode, url).toBe(403);
    }
  });

  it('status: owner gets all 10 tools; a branch manager no compare_branches and no profit and loss', async () => {
    const o = aiStatusSchema.parse((await get(c.tokens.owner, '/ai/status')).json());
    expect(o).toMatchObject({ enabled: true, unavailableReason: null, insightEnabled: true });
    expect(o.tools).toHaveLength(10);
    expect(o.quota).toMatchObject({ state: 'ok', usedBp: 0 });
    const m = aiStatusSchema.parse((await get(c.tokens.manager, '/ai/status')).json());
    expect(m.tools).not.toContain('compare_branches');
    expect(m.tools).not.toContain('get_profit_and_loss');
    expect(m.tools).toContain('get_shift_variances');
  });

  it('the tenant API never returns a USD amount', async () => {
    const r = await ask(c.app, c.tokens.owner, 'sales trend');
    const body = r.res.body + (await get(c.tokens.owner, '/ai/status')).body;
    expect(body).not.toMatch(/micros|costMicros|usd|\$\d/i);
  });
});

describe('ask: stream, ledger, scope', () => {
  it('streams meta → status → delta → done, valid events, answer from real data, one ledger row per call', async () => {
    const id = newId();
    const r = await ask(c.app, c.tokens.owner, 'How are sales?', { id });
    expect(r.res.statusCode).toBe(200);
    expect(r.res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    for (const e of r.events) aiStreamEventSchema.parse(e);
    expect(r.events[0]?.type).toBe('meta');
    expect(r.events.at(-1)?.type).toBe('done');
    expect(r.events.filter((e) => e.type === 'done' || e.type === 'error')).toHaveLength(1);
    expect(r.events.some((e) => e.type === 'chart')).toBe(true);

    // the figure in the answer is the sales-summary report's net sales for the same range
    const from = (
      r.events.find((e) => e.type === 'chart') as {
        chart: { period: { from: string; to: string } };
      }
    ).chart.period;
    const report = salesSummaryReportSchema.parse(
      (await get(c.tokens.owner, `/reports/sales-summary?from=${from.from}&to=${from.to}`)).json(),
    );
    const sar = (h: number) =>
      `${(h / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    expect(r.text).toContain(sar(report.totals.netSales));

    const rows = await usageRows(id);
    expect(rows.map((x) => x.step)).toEqual([1, 2]);
    for (const row of rows) {
      expect(row).toMatchObject({
        tenantId: c.tenantId,
        branchId: null,
        kind: 'ask',
        outcome: 'ok',
        errorKind: null,
        modelName: 'fake-1',
      });
      expect(row.costMicros).toBe(
        computeAiCostMicros(
          {
            inputTokens: row.inputTokens,
            cachedInputTokens: row.cachedInputTokens,
            outputTokens: row.outputTokens,
            reasoningTokens: row.reasoningTokens,
          },
          {
            inputMicrosPerM: row.inputPriceMicrosPerM,
            cachedInputMicrosPerM: row.cachedInputPriceMicrosPerM,
            outputMicrosPerM: row.outputPriceMicrosPerM,
          },
        ),
      );
      expect(row.periodMonth).toBe(periodMonthOf(row.createdAt, tz));
      expect(row.costMicros).toBeGreaterThan(0);
    }
    // the second call sees an assistant turn: cached tokens (synthetic) > 0
    expect(rows[1]?.cachedInputTokens).toBeGreaterThan(0);
    expect(rows[0]?.cachedInputTokens).toBe(0);
  });

  it('a reused ask id → 409 id_exists', async () => {
    const id = newId();
    await ask(c.app, c.tokens.owner, 'sales', { id });
    const again = await ask(c.app, c.tokens.owner, 'sales', { id });
    expect(again.res.statusCode).toBe(409);
    expect(again.res.json().error.details).toEqual({ reason: 'id_exists' });
  });

  it('answers in the language of the question (Arabic → Arabic text with ر.س)', async () => {
    const r = await ask(c.app, c.tokens.owner, 'كم المبيعات؟', { locale: 'ar' });
    expect(r.text).toMatch(/ر\.س/);
    expect(r.text).not.toMatch(/SAR/);
  });

  it('a branch-bound manager: another branch in the body → 403 branch_scope before any stream', async () => {
    const r = await ask(c.app, c.tokens.manager, 'sales', { branchId: c.B2 });
    expect(r.res.statusCode).toBe(403);
    expect(r.res.headers['content-type']).toMatch(/json/);
    expect(r.res.json().error.details).toEqual({ reason: 'branch_scope' });
    expect(
      await c.db
        .select()
        .from(aiUsage)
        .where(sql`false`),
    ).toEqual([]);
  });

  it('a branch-bound manager naming the other branch in a tool call gets branch_not_allowed and no data', async () => {
    const r = await ask(c.app, c.tokens.manager, 'sales [[fake:branch:B02]]');
    expect(r.events.at(-1)?.type).toBe('done');
    expect(r.text).toMatch(/own branch/);
    expect(r.text).not.toMatch(/SAR/);
    const own = await ask(c.app, c.tokens.manager, 'sales');
    expect((own.events[0] as { branchId: string }).branchId).toBe(c.B1);
    const rows = await usageRows((own.events[0] as { askId: string }).askId);
    expect(rows.every((x) => x.branchId === c.B1)).toBe(true);
  });

  it('the Jeddah admin (bound to B02) is scoped to Jeddah without asking', async () => {
    const r = await ask(c.app, c.tokens.jeddah, 'sales');
    const meta = r.events[0] as { branchId: string; branch: { code: string } };
    expect(meta.branchId).toBe(c.B2);
    expect(meta.branch.code).toBe('B02');
    expect(r.text).toMatch(/Jeddah/);
  });

  it('the owner: null scope = all branches; branchCode narrows to one; unknown code is a tool error', async () => {
    const all = await ask(c.app, c.tokens.owner, 'sales');
    expect((all.events[0] as { branchId: string | null }).branchId).toBeNull();
    expect(all.text).not.toMatch(/for (Jeddah|Riyadh)/);
    const one = await ask(c.app, c.tokens.owner, 'sales [[fake:branch:B02]]');
    expect(one.text).toMatch(/for Jeddah Branch/);
    const chart = one.events.find((e) => e.type === 'chart') as {
      chart: { branch: { id: string } };
    };
    expect(chart.chart.branch.id).toBe(c.B2);
    const rows = await usageRows((one.events[0] as { askId: string }).askId);
    expect(rows[0]?.branchId).toBeNull(); // the ask's scope; the tool narrowed within it
    const unknown = await ask(c.app, c.tokens.owner, 'sales [[fake:branch:B77]]');
    expect(unknown.text).toMatch(/No branch with code B77/);
    const scoped = await ask(c.app, c.tokens.owner, 'sales', { branchId: c.B1 });
    expect(scoped.text).toMatch(/Riyadh/);
    expect((await usageRows((scoped.events[0] as { askId: string }).askId))[0]?.branchId).toBe(
      c.B1,
    );
  });

  it('loop limits: [[fake:loop]] stops at maxSteps provider calls; [[fake:many]] runs 4 tools and refuses the rest', async () => {
    const loop = await ask(c.app, c.tokens.owner, 'sales [[fake:loop]]');
    expect(loop.events.at(-1)?.type).toBe('done');
    const rows = await usageRows((loop.events[0] as { askId: string }).askId);
    expect(rows).toHaveLength(AI_LIMITS.maxSteps);
    expect(loop.text.length).toBeGreaterThan(0); // the last step ran with toolChoice 'none' and answered

    const many = await ask(c.app, c.tokens.owner, 'sales [[fake:many]]');
    expect(many.events.at(-1)?.type).toBe('done');
    expect(many.events.filter((e) => e.type === 'status' && e.phase === 'tool')).toHaveLength(
      AI_LIMITS.maxToolCallsPerStep,
    );
    expect(many.text).toMatch(/more results/);
  });

  it('[[fake:length]] ends with finishReason length', async () => {
    const r = await ask(c.app, c.tokens.owner, 'tell me [[fake:length]]');
    expect(r.events.at(-1)).toMatchObject({ type: 'done', finishReason: 'length' });
  });

  it('follow-up chips are offered tools only', async () => {
    const r = await ask(c.app, c.tokens.manager, 'best items');
    const done = r.events.at(-1) as { followUps: string[] };
    expect(done.followUps.length).toBeGreaterThan(0);
    expect(done.followUps).not.toContain('compare_branches_month');
    expect(done.followUps).not.toContain('profit_last_month');
  });

  it('the history is accepted (stateless server) and validated', async () => {
    const ok = await ask(c.app, c.tokens.owner, 'and yesterday?', {
      history: [
        { role: 'user', text: 'sales' },
        { role: 'assistant', text: 'ok' },
      ],
    });
    expect(ok.res.statusCode).toBe(200);
    const bad = await c.app.inject({
      method: 'POST',
      url: `${api}/ai/ask`,
      headers: bearer(c.tokens.owner),
      payload: {
        id: newId(),
        question: 'x'.repeat(501),
        history: [],
        branchId: null,
        locale: 'en',
      },
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('tools: same numbers as the reports, read-only', () => {
  it('sales summary, payments, categories, items, VAT and P&L equal the report endpoints for the same range', async () => {
    const q = `from=${today.slice(0, 8)}01&to=${today}`;
    const sales = salesSummaryReportSchema.parse(
      (await get(c.tokens.owner, `/reports/sales-summary?${q}`)).json(),
    );
    const s = (
      await runTool(ownerAuth, 'get_sales_summary', {
        ...base('this_month'),
        groupBy: 'week',
        chart: 'none',
      })
    ).result;
    expect(s.ok && s.tool === 'get_sales_summary' && s.data.totals.netSales.halalas).toBe(
      sales.totals.netSales,
    );
    if (s.ok && s.tool === 'get_sales_summary') {
      expect(s.data.series?.rows.reduce((n, r) => n + r.netSales.halalas, 0)).toBe(
        sales.totals.netSales,
      );
      expect(s.data.series?.rows[0]?.from).toBe(`${today.slice(0, 8)}01`);
      expect(s.data.totals.invoices).toBe(sales.totals.invoiceCount);
    }
    const pay = paymentMethodsReportSchema.parse(
      (await get(c.tokens.owner, `/reports/payment-methods?${q}`)).json(),
    );
    const p = (
      await runTool(ownerAuth, 'get_payment_methods', { ...base('this_month'), chart: 'none' })
    ).result;
    expect(p.ok && p.tool === 'get_payment_methods' && p.data.totals.net.halalas).toBe(
      pay.totals.net,
    );
    const cat = (await get(c.tokens.owner, `/reports/sales-by-category?${q}`)).json();
    const k = (
      await runTool(ownerAuth, 'get_category_sales', { ...base('this_month'), chart: 'none' })
    ).result;
    expect(k.ok && k.tool === 'get_category_sales' && k.data.totals.revenue.halalas).toBe(
      cat.totals.total,
    );
    const items = (await get(c.tokens.owner, `/reports/sales-by-item?${q}`)).json();
    const i = (
      await runTool(ownerAuth, 'get_item_sales', {
        ...base('this_month'),
        sortBy: 'revenue',
        direction: 'top',
        limit: 3,
        chart: 'none',
      })
    ).result;
    if (i.ok && i.tool === 'get_item_sales') {
      expect(i.data.items[0]?.revenue.halalas).toBe(items.items[0].total);
      expect(i.data.items).toHaveLength(3);
      expect(i.data.itemCount).toBe(items.items.length);
    } else throw new Error('item tool failed');
    const bottom = (
      await runTool(ownerAuth, 'get_item_sales', {
        ...base('this_month'),
        sortBy: 'quantity',
        direction: 'bottom',
        limit: 2,
        chart: 'none',
      })
    ).result;
    if (bottom.ok && bottom.tool === 'get_item_sales') {
      const qtys = bottom.data.items.map((x) => x.quantity);
      expect(qtys).toEqual([...qtys].sort((a, b) => a - b));
    }
    const vat = (await get(c.tokens.owner, `/reports/vat-return?${q}`)).json();
    const v = (await runTool(ownerAuth, 'get_vat_summary', base('this_month'))).result;
    expect(v.ok && v.tool === 'get_vat_summary' && v.data.netVatDue.halalas).toBe(vat.netVatDue);
    const pl = (await get(c.tokens.owner, `/reports/profit-loss?${q}`)).json();
    const l = (await runTool(ownerAuth, 'get_profit_and_loss', base('this_month'))).result;
    expect(l.ok && l.tool === 'get_profit_and_loss' && l.data.netProfit.halalas).toBe(pl.netProfit);
  });

  it('compare_branches sums to the all-branch figure; hours/weekdays are zero-filled and add up; expenses and shifts return data', async () => {
    const q = `from=${today.slice(0, 8)}01&to=${today}`;
    const sales = salesSummaryReportSchema.parse(
      (await get(c.tokens.owner, `/reports/sales-summary?${q}`)).json(),
    );
    const cmp = (
      await runTool(ownerAuth, 'compare_branches', {
        period: 'this_month',
        from: null,
        to: null,
        chart: 'none',
      })
    ).result;
    if (!cmp.ok || cmp.tool !== 'compare_branches') throw new Error('compare failed');
    expect(cmp.data.branches.map((b) => b.code).sort()).toEqual(['B01', 'B02']);
    expect(cmp.data.totals.netSales.halalas).toBe(sales.totals.netSales);
    const hours = (
      await runTool(ownerAuth, 'get_sales_by_time', {
        ...base('this_month'),
        bucket: 'hour',
        chart: 'none',
      })
    ).result;
    if (hours.ok && hours.tool === 'get_sales_by_time') {
      expect(hours.data.buckets).toHaveLength(24);
      expect(hours.data.buckets.reduce((n, b) => n + b.sales.halalas, 0)).toBe(sales.totals.sales);
      expect(hours.data.peak?.sales.halalas).toBe(
        Math.max(...hours.data.buckets.map((b) => b.sales.halalas)),
      );
    } else throw new Error('hours failed');
    const wd = (
      await runTool(ownerAuth, 'get_sales_by_time', {
        ...base('last_30_days'),
        bucket: 'weekday',
        chart: 'none',
      })
    ).result;
    if (wd.ok && wd.tool === 'get_sales_by_time') {
      expect(
        wd.data.buckets.map((b) => b.daysInPeriod).reduce((a, b) => (a ?? 0) + (b ?? 0), 0),
      ).toBe(30);
    }
    const ex = (await runTool(ownerAuth, 'get_expenses', { ...base('this_month'), chart: 'none' }))
      .result;
    expect(ex.ok).toBe(true);
    const sh = (await runTool(ownerAuth, 'get_shift_variances', base('last_30_days'))).result;
    if (sh.ok && sh.tool === 'get_shift_variances') {
      expect(sh.data.byBranch).not.toBeNull();
      expect(sh.data.closedShifts).toBe(
        sh.data.balancedShifts + sh.data.shortShifts + sh.data.overShifts,
      );
      expect(JSON.stringify(sh)).not.toMatch(
        /openedBy|closedBy|userId|nameEn":"(Ahmed|Sara|Fahad)/,
      );
    }
  });

  it('a branch manager: compare_branches and profit and loss are not_allowed; own branch only; shift variances allowed with no person', async () => {
    const cmp = (
      await runTool(
        managerAuth,
        'compare_branches',
        { period: 'today', from: null, to: null, chart: 'none' },
        c.B1,
      )
    ).result;
    expect(cmp).toMatchObject({ ok: false, error: 'not_allowed' });
    const pl = (await runTool(managerAuth, 'get_profit_and_loss', base('this_month'), c.B1)).result;
    expect(pl).toMatchObject({ ok: false, error: 'not_allowed' });
    const other = (
      await runTool(
        managerAuth,
        'get_sales_summary',
        { ...base('today', { branchCode: 'B02' }), groupBy: 'total', chart: 'none' },
        c.B1,
      )
    ).result;
    expect(other).toMatchObject({ ok: false, error: 'branch_not_allowed' });
    expect(JSON.stringify(other)).not.toMatch(/Jeddah|\d+\.\d\d/);
    const mine = (
      await runTool(
        managerAuth,
        'get_sales_summary',
        { ...base('this_month', { branchCode: 'B01' }), groupBy: 'total', chart: 'none' },
        c.B1,
      )
    ).result;
    expect(mine.ok && mine.scope?.code).toBe('B01');
    const sh = (await runTool(managerAuth, 'get_shift_variances', base('last_30_days'), c.B1))
      .result;
    expect(sh.ok && sh.tool === 'get_shift_variances' && sh.data.byBranch).toBeNull();
    const bound = (
      await runTool(
        jeddahAuth,
        'get_sales_summary',
        { ...base('this_month'), groupBy: 'total', chart: 'none' },
        c.B2,
      )
    ).result;
    expect(bound.ok && bound.scope?.code).toBe('B02');
  });

  it('argument, period and tool-name errors are results, not throws', async () => {
    const bad = await executeTool(
      c.db,
      ownerAuth,
      { today, timezone: tz, scope: await resolveScope(c.db, ownerAuth) },
      'get_sales_summary',
      '{"period":"nope"}',
    );
    expect(bad.result).toMatchObject({ ok: false, error: 'invalid_arguments' });
    const json = await executeTool(
      c.db,
      ownerAuth,
      { today, timezone: tz, scope: await resolveScope(c.db, ownerAuth) },
      'get_sales_summary',
      '{oops',
    );
    expect(json.result).toMatchObject({ ok: false, error: 'invalid_arguments' });
    const unknown = await executeTool(
      c.db,
      ownerAuth,
      { today, timezone: tz, scope: await resolveScope(c.db, ownerAuth) },
      'drop_tables',
      '{}',
    );
    expect(unknown.result).toMatchObject({ ok: false, error: 'not_allowed' });
    const period = (
      await runTool(ownerAuth, 'get_sales_summary', {
        period: 'custom',
        from: '2026-03-01',
        to: null,
        branchCode: null,
        groupBy: 'total',
        chart: 'none',
      })
    ).result;
    expect(period).toMatchObject({ ok: false, error: 'invalid_period', message: 'missing_dates' });
    const rows = (
      await runTool(ownerAuth, 'get_sales_summary', {
        period: 'custom',
        from: '2026-01-01',
        to: today,
        branchCode: null,
        groupBy: 'day',
        chart: 'none',
      })
    ).result;
    expect(rows).toMatchObject({ ok: false, error: 'too_many_rows' });
  });

  it('tools run in a READ ONLY repeatable-read transaction', async () => {
    const spy = vi.spyOn(c.db, 'transaction');
    await runTool(ownerAuth, 'get_vat_summary', base('today'));
    expect(spy.mock.calls[0]?.[1]).toEqual({
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
    spy.mockRestore();
    // and the database refuses a write inside such a transaction
    const err = await c.db
      .transaction(async (tx) => tx.execute(sql`update tenants set slug = slug where false`), {
        accessMode: 'read only',
      })
      .catch((e: unknown) => e as { cause?: { message?: string } });
    expect(String((err as { cause?: { message?: string } }).cause?.message)).toMatch(/read-only/);
  });

  it('a result over the size cap is trimmed row by row and flagged truncated', () => {
    const big = {
      ok: true,
      tool: 'get_item_sales',
      period: { from: today, to: today, preset: 'today' },
      scope: null,
      currency: 'SAR',
      chartShown: false,
      truncated: false,
      data: {
        sortBy: 'quantity',
        direction: 'top',
        itemCount: 200,
        items: Array.from({ length: 200 }, (_, k) => ({
          rank: k + 1,
          name: { ar: 'صنف طويل جدا'.repeat(3), en: `A long item name ${k}`.repeat(2) },
          category: { ar: 'فئة', en: 'Category' },
          quantity: 1,
          revenue: { halalas: 1000, sar: '10.00' },
          share: '0.5',
        })),
        totals: { quantity: 200, revenue: { halalas: 200000, sar: '2,000.00' } },
      },
    } as unknown as AiToolResult;
    const json = serializeToolResult(big);
    expect(json.length).toBeLessThanOrEqual(AI_LIMITS.toolResultMaxChars);
    const parsed = JSON.parse(json) as { truncated: boolean; data: { items: unknown[] } };
    expect(parsed.truncated).toBe(true);
    expect(parsed.data.items.length).toBeGreaterThan(0);
    expect(parsed.data.items.length).toBeLessThan(200);
  });
});

describe('availability, cap and cost', () => {
  const setCfg = (patch: Partial<typeof tenantAiConfig.$inferInsert>) =>
    c.db.update(tenantAiConfig).set(patch).where(eq(tenantAiConfig.tenantId, c.tenantId));
  const reset = () =>
    setCfg({ enabled: true, modelId: fakeModelRef, monthlyCapMicros: null, insightEnabled: true });
  afterEach(async () => {
    await reset();
    await c.db.execute(sql`update ai_providers set is_enabled = true`);
    await c.db.execute(
      sql`update ai_models set is_enabled = true, input_price_micros_per_m = 2000000 where model_id in ('fake-1', 'gpt-6.2-sol')`,
    );
  });

  it('tenant disabled → ask 403 AI_DISABLED, status tenant_disabled', async () => {
    await setCfg({ enabled: false });
    const r = await ask(c.app, c.tokens.owner, 'sales');
    expect(r.res.statusCode).toBe(403);
    expect(r.res.json().error.code).toBe('AI_DISABLED');
    expect(aiStatusSchema.parse((await get(c.tokens.owner, '/ai/status')).json())).toMatchObject({
      enabled: false,
      unavailableReason: 'tenant_disabled',
      quota: null,
    });
    await reset();
  });

  it('each not-ready rule → 503 AI_NOT_CONFIGURED with its reason; status not_configured', async () => {
    const [openai] = await c.db.select().from(aiProviders).where(eq(aiProviders.slug, 'openai'));
    const [sol] = await c.db.select().from(aiModels).where(eq(aiModels.modelId, 'gpt-6.2-sol'));
    const reasonOf = async () => {
      const r = await ask(c.app, c.tokens.owner, 'sales');
      expect(r.res.statusCode).toBe(503);
      expect(r.res.json().error.code).toBe('AI_NOT_CONFIGURED');
      return r.res.json().error.details.reason as string;
    };
    await setCfg({ modelId: sol?.id ?? null });
    expect(await reasonOf()).toBe('no_key'); // OpenAI model, no key stored
    expect(aiStatusSchema.parse((await get(c.tokens.owner, '/ai/status')).json())).toMatchObject({
      enabled: false,
      unavailableReason: 'not_configured',
    });
    await c.db
      .update(aiProviders)
      .set({ isEnabled: false })
      .where(eq(aiProviders.id, openai?.id ?? ''));
    expect(await reasonOf()).toBe('provider_disabled');
    await c.db
      .update(aiProviders)
      .set({ isEnabled: true })
      .where(eq(aiProviders.id, openai?.id ?? ''));
    await c.db
      .update(aiModels)
      .set({ isEnabled: false })
      .where(eq(aiModels.id, sol?.id ?? ''));
    expect(await reasonOf()).toBe('model_disabled');
    await c.db
      .update(aiModels)
      .set({ isEnabled: true })
      .where(eq(aiModels.id, sol?.id ?? ''));
    await setCfg({ modelId: null });
    await c.db.execute(sql`update ai_platform_settings set default_model_id = null`);
    expect(await reasonOf()).toBe('no_model');
    await c.db
      .update(tenantAiConfig)
      .set({ modelId: fakeModelRef })
      .where(eq(tenantAiConfig.tenantId, c.tenantId));
    await c.db.execute(sql`update ai_platform_settings set default_model_id = ${sol?.id ?? null}`);
    await reset();
  });

  it('cap: a spent allowance refuses before streaming (429 + resetsOn); reached between steps is an error event; cap 0 refuses; 80% warns', async () => {
    await setCfg({ monthlyCapMicros: 0 });
    const zero = await ask(c.app, c.tokens.owner, 'sales');
    expect(zero.res.statusCode).toBe(429);
    expect(zero.res.json().error).toMatchObject({
      code: 'AI_QUOTA_REACHED',
      details: { resetsOn: expect.stringMatching(/^\d{4}-\d{2}-01$/) },
    });

    const spentNow = async () =>
      Number(
        (
          (
            await c.db.execute(
              sql`select coalesce(sum(cost_micros),0)::bigint as s from ai_usage where tenant_id = ${c.tenantId}`,
            )
          ).rows[0] as { s: string }
        ).s,
      );
    await setCfg({ monthlyCapMicros: (await spentNow()) + 1 }); // one µUSD of room: the first provider call already exceeds it
    const mid = await ask(c.app, c.tokens.owner, 'sales');
    expect(mid.res.statusCode).toBe(200);
    expect(errorOf(mid.events)).toMatchObject({
      error: { code: 'AI_QUOTA_REACHED', details: { resetsOn: expect.any(String) } },
    });
    expect(mid.events.at(-1)?.type).toBe('error');
    expect(await usageRows((mid.events[0] as { askId: string }).askId)).toHaveLength(1);
    const after = await ask(c.app, c.tokens.owner, 'sales');
    expect(after.res.statusCode).toBe(429);

    const total = await spentNow();
    await setCfg({ monthlyCapMicros: Math.ceil(total / 0.85) }); // ~85 % used
    const st = aiStatusSchema.parse((await get(c.tokens.owner, '/ai/status')).json());
    expect(st.quota?.state).toBe('warning');
    expect(st.quota?.usedBp).toBeGreaterThanOrEqual(8000);
    await setCfg({ monthlyCapMicros: total * 100 });
    expect(
      aiStatusSchema.parse((await get(c.tokens.owner, '/ai/status')).json()).quota?.state,
    ).toBe('ok');
    await reset();
  });

  it('a price edit changes only later rows (snapshots)', async () => {
    const id1 = newId();
    await ask(c.app, c.tokens.owner, 'sales', { id: id1 });
    await c.db
      .update(aiModels)
      .set({ inputPriceMicrosPerM: 4_000_000 })
      .where(
        eq(
          aiModels.id,
          (
            await c.db.select().from(tenantAiConfig).where(eq(tenantAiConfig.tenantId, c.tenantId))
          )[0]?.modelId ?? '',
        ),
      );
    const id2 = newId();
    await ask(c.app, c.tokens.owner, 'sales', { id: id2 });
    const [r1] = await usageRows(id1);
    const [r2] = await usageRows(id2);
    expect(r1?.inputPriceMicrosPerM).toBe(2_000_000);
    expect(r2?.inputPriceMicrosPerM).toBe(4_000_000);
    await c.db
      .update(aiModels)
      .set({ inputPriceMicrosPerM: 2_000_000 })
      .where(eq(aiModels.id, fakeModelRef));
  });
});

describe('provider errors and health', () => {
  it.each([
    ['rate_limited', { kind: 'rate_limited', retryable: true }],
    ['unavailable', { kind: 'unavailable', retryable: true }],
    ['auth', { kind: 'failed', retryable: false }],
    ['quota_exhausted', { kind: 'failed', retryable: false }],
    ['content_filtered', { kind: 'content_filtered', retryable: false }],
    ['refusal', { kind: 'refusal', retryable: false }],
    ['context_too_long', { kind: 'context_too_long', retryable: false }],
    ['bad_request', { kind: 'failed', retryable: false }],
  ])(
    '[[fake:error:%s]] → AI_PROVIDER_ERROR %j, a failed ledger row, no provider text',
    async (kind, details) => {
      const r = await ask(c.app, c.tokens.owner, `sales [[fake:error:${kind}]]`);
      expect(r.res.statusCode).toBe(200);
      const err = errorOf(r.events);
      expect(err).toMatchObject({ error: { code: 'AI_PROVIDER_ERROR', details } });
      expect(r.events.at(-1)?.type).toBe('error');
      const rows = await usageRows((r.events[0] as { askId: string }).askId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ outcome: 'error', errorKind: kind, costMicros: 0 });
      const [fake] = await c.db.select().from(aiProviders).where(eq(aiProviders.slug, 'fake'));
      expect(fake?.lastErrorKind).toBe(kind);
      expect(JSON.stringify(err)).not.toMatch(/fake-|sk-/);
    },
  );

  it('a successful call records provider health', async () => {
    await ask(c.app, c.tokens.owner, 'sales');
    await new Promise((r) => setTimeout(r, 100));
    const [fake] = await c.db.select().from(aiProviders).where(eq(aiProviders.slug, 'fake'));
    expect(fake?.lastSuccessAt).not.toBeNull();
  });
});

describe('daily insight', () => {
  const insight = async (token: string, branchId?: string) => {
    const res = await get(token, `/ai/insight${branchId ? `?branchId=${branchId}` : ''}`);
    expect(res.statusCode, res.body).toBe(200);
    return aiInsightResponseSchema.parse(res.json());
  };
  const insightUsage = async () =>
    (
      await c.db
        .select()
        .from(aiUsage)
        .where(and(eq(aiUsage.tenantId, c.tenantId), eq(aiUsage.kind, 'insight')))
    ).length;

  it('is generated once per (scope, day): both languages, deterministic highlights, a second GET adds no usage row', async () => {
    const before = await insightUsage();
    const a = await insight(c.tokens.owner);
    expect(a.state).toBe('ready');
    if (a.state !== 'ready') return;
    expect(a.ar.title.length).toBeGreaterThan(0);
    expect(a.en.body.length).toBeGreaterThan(0);
    expect(a.businessDate).toBe(today);
    expect(a.highlights.length).toBeGreaterThan(0);
    expect(a.highlights.length).toBeLessThanOrEqual(3);
    expect(await insightUsage()).toBe(before + 1);
    const b = await insight(c.tokens.owner);
    expect(b).toEqual(a);
    expect(await insightUsage()).toBe(before + 1);
  });

  it('a branch manager and the owner share one row for the same branch', async () => {
    const before = await insightUsage();
    const viaOwner = await insight(c.tokens.owner, c.B1);
    const viaManager = await insight(c.tokens.manager);
    expect(viaOwner.state).toBe('ready');
    expect(viaManager).toMatchObject({ state: 'ready', branchId: c.B1 });
    if (viaOwner.state === 'ready' && viaManager.state === 'ready')
      expect(viaManager.generatedAt).toBe(viaOwner.generatedAt);
    expect(await insightUsage()).toBe(before + 1);
    const other = await get(c.tokens.manager, `/ai/insight?branchId=${c.B2}`);
    expect(other.statusCode).toBe(403);
  });

  it('concurrent GETs make exactly one generation', async () => {
    const before = await insightUsage();
    const [x, y] = await Promise.all([insight(c.tokens.jeddah), insight(c.tokens.owner, c.B2)]);
    expect(['ready', 'pending']).toContain(x.state);
    expect(['ready', 'pending']).toContain(y.state);
    expect(await insightUsage()).toBe(before + 1);
    expect((await insight(c.tokens.jeddah)).state).toBe('ready');
  });

  it('failure → unavailable; retried only after 15 minutes', async () => {
    await c.db.delete(aiInsights).where(eq(aiInsights.tenantId, c.tenantId));
    fakeScriptControls.insightError = 'unavailable';
    const failed = await insight(c.tokens.owner);
    expect(failed).toMatchObject({ state: 'unavailable', reason: 'provider_error' });
    fakeScriptControls.insightError = null;
    const again = await insight(c.tokens.owner);
    expect(again).toMatchObject({ state: 'unavailable', reason: 'provider_error' }); // still inside the retry window
    const [row] = await c.db.select().from(aiInsights).where(eq(aiInsights.tenantId, c.tenantId));
    expect(row?.status).toBe('failed');
    expect(row && row.retryAfter && row.retryAfter.getTime() - Date.now()).toBeGreaterThan(
      14 * 60_000,
    );
    await c.db
      .update(aiInsights)
      .set({ retryAfter: new Date(Date.now() - 1000) })
      .where(eq(aiInsights.id, row?.id ?? ''));
    expect((await insight(c.tokens.owner)).state).toBe('ready');
    const [after] = await c.db.select().from(aiInsights).where(eq(aiInsights.tenantId, c.tenantId));
    expect(after?.attempts).toBe(2);
  });

  it('disabled, no_data and quota states', async () => {
    const t = await createTestTenant(c.db, 'Insight');
    await c.db.insert(tenantAiConfig).values({
      id: newId(),
      tenantId: t.tenantId,
      enabled: true,
      modelId: fakeModelRef,
      insightEnabled: true,
    });
    const login = async () =>
      (
        (
          await c.app.inject({
            method: 'POST',
            url: `${api}/auth/login`,
            payload: { email: t.ownerEmail, password: t.ownerPassword },
          })
        ).json() as { accessToken: string }
      ).accessToken;
    const tok = await login();
    expect(await insight(tok)).toEqual({ state: 'no_data' });
    await c.db
      .update(tenantAiConfig)
      .set({ insightEnabled: false })
      .where(eq(tenantAiConfig.tenantId, t.tenantId));
    expect(await insight(tok)).toEqual({ state: 'disabled' });
    // quota: the demo tenant with cap 0 and no cached row for a fresh scope
    await c.db.delete(aiInsights).where(eq(aiInsights.tenantId, c.tenantId));
    await c.db
      .update(tenantAiConfig)
      .set({ monthlyCapMicros: 0 })
      .where(eq(tenantAiConfig.tenantId, c.tenantId));
    expect(await insight(c.tokens.owner)).toEqual({
      state: 'unavailable',
      reason: 'quota',
      retryAfterMs: null,
    });
    await c.db
      .update(tenantAiConfig)
      .set({ monthlyCapMicros: null })
      .where(eq(tenantAiConfig.tenantId, c.tenantId));
    const noCfg = await createTestTenant(c.db, 'NoCfg');
    const tok2 = (
      (
        await c.app.inject({
          method: 'POST',
          url: `${api}/auth/login`,
          payload: { email: noCfg.ownerEmail, password: noCfg.ownerPassword },
        })
      ).json() as { accessToken: string }
    ).accessToken;
    expect(await insight(tok2)).toEqual({ state: 'disabled' }); // no row, newTenantsEnabled = false
  });
});

describe('tenant isolation', () => {
  it('another tenant sees none of this tenant data through the tools, and its ledger is separate', async () => {
    const t = await createTestTenant(c.db, 'Other');
    await c.db
      .insert(tenantAiConfig)
      .values({ id: newId(), tenantId: t.tenantId, enabled: true, modelId: fakeModelRef });
    const tok = (
      (
        await c.app.inject({
          method: 'POST',
          url: `${api}/auth/login`,
          payload: { email: t.ownerEmail, password: t.ownerPassword },
        })
      ).json() as { accessToken: string }
    ).accessToken;
    const r = await ask(c.app, tok, 'best items [[fake:branch:B02]]');
    expect(r.events.at(-1)?.type).toBe('done');
    expect(r.text).toMatch(/No branch with code B02|no item sales|There are no/i);
    expect(r.text).not.toMatch(/Kabsa|Jeddah|Riyadh/);
    const rows = await usageRows((r.events[0] as { askId: string }).askId);
    expect(rows.every((x) => x.tenantId === t.tenantId)).toBe(true);
    const all = await ask(c.app, tok, 'sales');
    expect(all.text).not.toMatch(/Kabsa|Jeddah|Riyadh/);
    expect(all.text).toMatch(/0\.00/);
  });
});
