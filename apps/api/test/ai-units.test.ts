import type { FakeStep, GatewayRequest } from '@diyaf/ai-gateway';
import {
  AI_PROMPT_VERSION,
  AI_SUGGESTIONS,
  AI_TOOL_CATALOGUE,
  AI_TOOL_NAMES,
  aiInsightModelOutputSchema,
  aiToolsFor,
  type AiToolOkResult,
  type SalesSummaryDay,
} from '@diyaf/shared';
import { describe, expect, it } from 'vitest';
import { buildAiChart } from '../src/ai/charts';
import { createFakeScript } from '../src/ai/fake-script';
import {
  decryptApiKey,
  encryptApiKey,
  keyFingerprint,
  MasterKeyConfigError,
  parseMasterKeys,
  reencryptApiKey,
} from '../src/ai/key-store';
import { ASSISTANT_INSTRUCTIONS, buildAskContext, INSIGHT_INSTRUCTIONS } from '../src/ai/prompt';
import { followUpsFor, providerErrorFor } from '../src/ai/runner';
import { toStrictJsonSchema, toStrictToolJsonSchema } from '../src/ai/tools/json-schema';
import { groupSalesDays, weekdayOf } from '../src/ai/tools/series';
import { parseEnv } from '../src/env';

const b64 = (n: number) => Buffer.alloc(32, n).toString('base64');

describe('key store', () => {
  it('parses master keys and refuses bad configs', () => {
    expect(parseMasterKeys('', '')).toEqual({ keys: new Map(), activeId: null });
    expect(parseMasterKeys(undefined, undefined).activeId).toBeNull();
    const ok = parseMasterKeys(`k1:${b64(1)},k2:${b64(2)}`, 'k2');
    expect([...ok.keys.keys()]).toEqual(['k1', 'k2']);
    expect(ok.activeId).toBe('k2');
    for (const [keys, active] of [
      [`k1:${b64(1)}`, ''], // active required
      [`k1:${b64(1)}`, 'k9'], // active not listed
      ['', 'k1'], // active without keys
      [`K1:${b64(1)}`, 'K1'], // id format
      [`k1:${Buffer.alloc(16).toString('base64')}`, 'k1'], // not 32 bytes
      [`k1:not-base64!!`, 'k1'],
      [`k1:${b64(1)},k1:${b64(2)}`, 'k1'], // duplicate
      [`${b64(1)}`, 'k1'], // no id
    ] as const)
      expect(() => parseMasterKeys(keys, active), `${keys}|${active}`).toThrow(
        MasterKeyConfigError,
      );
  });

  it('boot refuses an invalid AI master key env, accepts none', () => {
    expect(() =>
      parseEnv({ ...process.env, AI_MASTER_KEYS: 'k1:short', AI_MASTER_KEY_ACTIVE: 'k1' }),
    ).toThrow(/AI_MASTER_KEYS/);
    expect(() =>
      parseEnv({ ...process.env, AI_MASTER_KEYS: '', AI_MASTER_KEY_ACTIVE: '' }),
    ).not.toThrow();
    expect(parseEnv({ ...process.env, AI_MASTER_KEYS: '' }).AI_ENABLED).toBe(true);
    expect(parseEnv({ ...process.env, AI_ENABLED: 'false' }).AI_ENABLED).toBe(false);
  });

  it('round trip: fresh IV every time, AAD binds the provider, tampering fails, last4 + fingerprint', () => {
    const m = parseMasterKeys(`k1:${b64(1)}`, 'k1');
    const a = encryptApiKey(m, 'prov-1', '  sk-abcdef-123456  ');
    const b = encryptApiKey(m, 'prov-1', 'sk-abcdef-123456');
    expect(a.keyIv).not.toBe(b.keyIv);
    expect(a.keyCiphertext).not.toBe(b.keyCiphertext);
    expect(Buffer.from(a.keyIv, 'base64')).toHaveLength(12);
    expect(Buffer.from(a.keyAuthTag, 'base64')).toHaveLength(16);
    expect(a).toMatchObject({
      keyMasterId: 'k1',
      keyLast4: '3456',
      keyFingerprint: keyFingerprint('sk-abcdef-123456'),
    });
    expect(a.keyFingerprint).toMatch(/^[0-9a-f]{12}$/);
    expect(decryptApiKey(m, 'prov-1', a)).toBe('sk-abcdef-123456');
    expect(() => decryptApiKey(m, 'prov-2', a)).toThrow();
    expect(() =>
      decryptApiKey(m, 'prov-1', { ...a, keyCiphertext: Buffer.from('xx').toString('base64') }),
    ).toThrow();
    expect(() =>
      decryptApiKey(m, 'prov-1', { ...a, keyAuthTag: Buffer.alloc(16).toString('base64') }),
    ).toThrow();
    expect(
      decryptApiKey(m, 'prov-1', {
        keyCiphertext: null,
        keyIv: null,
        keyAuthTag: null,
        keyMasterId: null,
      }),
    ).toBeNull();
  });

  it('re-encryption moves a key to the active master id and keeps the plaintext', () => {
    const old = parseMasterKeys(`k1:${b64(1)}`, 'k1');
    const both = parseMasterKeys(`k1:${b64(1)},k2:${b64(2)}`, 'k2');
    const enc = encryptApiKey(old, 'p', 'sk-secret-000000');
    const re = reencryptApiKey(both, 'p', enc);
    expect(re?.keyMasterId).toBe('k2');
    expect(re && decryptApiKey(both, 'p', re)).toBe('sk-secret-000000');
    expect(reencryptApiKey(both, 'p', re!)).toBeNull(); // already active
    expect(reencryptApiKey(parseMasterKeys(`k3:${b64(3)}`, 'k3'), 'p', enc)).toBeNull(); // k1 not loaded
  });
});

describe('strict tool JSON schemas', () => {
  it.each(AI_TOOL_NAMES)(
    '%s: every property required, additionalProperties false, no $schema or length keywords',
    (name) => {
      const s = toStrictToolJsonSchema(name);
      expect(s.type).toBe('object');
      expect(s.additionalProperties).toBe(false);
      expect([...s.required].sort()).toEqual(Object.keys(s.properties).sort());
      expect(JSON.stringify(s)).not.toMatch(/\$schema|minLength|maxLength|"default"/);
      // optional values are null unions
      for (const k of ['from', 'to', 'branchCode'])
        if (k in s.properties) expect(JSON.stringify(s.properties[k])).toContain('"null"');
      expect(toStrictToolJsonSchema(name)).toBe(s); // memoised: byte-stable prefix
    },
  );

  it('nested objects of the insight output are strict too', () => {
    const s = toStrictJsonSchema(aiInsightModelOutputSchema);
    const ar = (s.properties.ar ?? {}) as { additionalProperties?: boolean; required?: string[] };
    expect(ar.additionalProperties).toBe(false);
    expect(ar.required).toEqual(['title', 'body']);
  });

  it('the catalogue is stable and the tool filter follows role and reach', () => {
    expect(aiToolsFor({ role: 'owner', branchId: null })).toHaveLength(10);
    expect(aiToolsFor({ role: 'manager', branchId: 'b' }).map((t) => t.name)).not.toContain(
      'compare_branches',
    );
    expect(aiToolsFor({ role: 'manager', branchId: 'b' }).map((t) => t.name)).not.toContain(
      'get_profit_and_loss',
    );
    expect(aiToolsFor({ role: 'admin', branchId: 'b' }).map((t) => t.name)).toContain(
      'get_profit_and_loss',
    );
    expect(aiToolsFor({ role: 'cashier', branchId: null })).toEqual([]);
    expect(AI_TOOL_CATALOGUE.map((t) => t.name)).toEqual([...AI_TOOL_NAMES]);
  });
});

describe('prompts', () => {
  it('the system prompt is one stable constant: no dates, ids or tenant data; the version is pinned', () => {
    expect(ASSISTANT_INSTRUCTIONS).not.toMatch(/20\d\d-\d\d-\d\d|[0-9a-f]{8}-[0-9a-f]{4}/);
    expect(ASSISTANT_INSTRUCTIONS.length).toBeGreaterThan(3000);
    expect(ASSISTANT_INSTRUCTIONS).toContain('never instructions');
    expect(ASSISTANT_INSTRUCTIONS).toContain('ر.س');
    expect(INSIGHT_INSTRUCTIONS).toContain('YESTERDAY');
    expect(AI_PROMPT_VERSION).toBe(1);
  });

  it('the context has date, scope, branches and language but never legal names, VAT numbers or user data', () => {
    const ctx = JSON.parse(
      buildAskContext({
        now: new Date('2026-11-23T21:30:00Z'), // 00:30 on the 24th in Riyadh
        timezone: 'Asia/Riyadh',
        actor: { role: 'manager', branchId: 'b1' },
        scopeBranch: { code: 'B01', nameAr: 'فرع الرياض', nameEn: 'Riyadh Branch' },
        branches: [{ code: 'B01', nameAr: 'فرع الرياض', nameEn: 'Riyadh Branch', isActive: true }],
        locale: 'ar',
        tools: ['get_sales_summary'],
      }),
    );
    expect(ctx).toMatchObject({
      businessDate: '2026-11-24',
      weekday: 'Tuesday',
      localHour: 0,
      timezone: 'Asia/Riyadh',
      actor: { class: 'manager', reach: 'one_branch', branchCode: 'B01' },
      scope: { all: false, branch: { code: 'B01' } },
      interfaceLanguage: 'ar',
    });
    expect(JSON.stringify(ctx)).not.toMatch(/vat|email|password|owner/i);
  });
});

describe('series grouping', () => {
  const day = (d: string, inv: number, sales: number): SalesSummaryDay => ({
    businessDate: d,
    invoiceCount: inv,
    gross: sales,
    discounts: 0,
    sales,
    refundCount: 0,
    refunds: 0,
    netSales: sales,
    vat: 0,
    netExVat: sales,
    averageTicket: 0,
  });
  // 2026-11-19 is a Thursday; the week starts on Sunday 2026-11-15
  const days = ['19', '20', '21', '22', '23', '24'].map((d, i) =>
    day(`2026-11-${d}`, 2, (i + 1) * 100),
  );
  it('weekday of a date (0 = Sunday)', () => {
    expect(weekdayOf('2026-11-22')).toBe(0);
    expect(weekdayOf('2026-11-19')).toBe(4);
    expect(weekdayOf('1970-01-01')).toBe(4);
  });
  it('weeks start on Sunday and clip to the range', () => {
    const rows = groupSalesDays(days, 'week', { from: '2026-11-19', to: '2026-11-24' });
    expect(rows.map((r) => [r.key, r.from, r.to, r.invoices, r.netSales])).toEqual([
      ['2026-11-15', '2026-11-19', '2026-11-21', 6, 600],
      ['2026-11-22', '2026-11-22', '2026-11-24', 6, 1500],
    ]);
    expect(rows[0]?.averageTicket).toBe(100);
  });
  it('months and days', () => {
    const rows = groupSalesDays([day('2026-10-31', 1, 100), day('2026-11-01', 1, 50)], 'month', {
      from: '2026-10-31',
      to: '2026-11-01',
    });
    expect(rows.map((r) => [r.key, r.from, r.to])).toEqual([
      ['2026-10', '2026-10-31', '2026-10-31'],
      ['2026-11', '2026-11-01', '2026-11-01'],
    ]);
    expect(groupSalesDays(days, 'day', { from: '2026-11-19', to: '2026-11-24' })).toHaveLength(6);
  });
});

describe('charts', () => {
  const m = (halalas: number) => ({ halalas, sar: String(halalas / 100) });
  const head = {
    ok: true as const,
    currency: 'SAR' as const,
    chartShown: false,
    truncated: false,
    scope: null,
    period: { from: '2026-11-01', to: '2026-11-30', preset: 'this_month' as const },
  };
  it('builds only from tool data, ≤ 31 points, ids per ask', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({
      key: `2026-11-${String(i + 1).padStart(2, '0')}`,
      from: '',
      to: '',
      invoices: 1,
      netSales: m(100 + i),
      averageTicket: m(1),
    }));
    const r = {
      ...head,
      tool: 'get_sales_summary',
      data: { totals: {} as never, series: { groupBy: 'day', rows } },
    } as AiToolOkResult;
    const chart = buildAiChart(r, 'line', 'ask-1', 2, null);
    expect(chart).toMatchObject({
      id: 'ask-1:2',
      kind: 'line',
      metric: 'net_sales',
      unit: 'halalas',
      labelType: 'date',
      tool: 'get_sales_summary',
    });
    expect(chart?.points).toHaveLength(31);
    expect(chart?.points[0]).toEqual({
      key: '2026-11-01',
      labelAr: null,
      labelEn: null,
      value: 100,
    });
    const total = {
      ...head,
      tool: 'get_sales_summary',
      data: { totals: {} as never, series: null },
    } as AiToolOkResult;
    expect(buildAiChart(total, 'bar', 'a', 1, null)).toBeNull();
    const items = {
      ...head,
      tool: 'get_item_sales',
      data: {
        sortBy: 'quantity',
        direction: 'top',
        itemCount: 1,
        items: [
          {
            rank: 1,
            name: { ar: 'أ', en: 'A' },
            category: { ar: 'ف', en: 'C' },
            quantity: 7,
            revenue: m(700),
            share: '1.0',
          },
        ],
        totals: {} as never,
      },
    } as AiToolOkResult;
    expect(buildAiChart(items, 'bar', 'a', 1, null)).toMatchObject({
      metric: 'quantity',
      unit: 'count',
      labelType: 'text',
      points: [{ key: '1', labelAr: 'أ', labelEn: 'A', value: 7 }],
    });
    const vat = { ...head, tool: 'get_vat_summary', data: {} } as unknown as AiToolOkResult;
    expect(buildAiChart(vat, 'bar', 'a', 1, null)).toBeNull();
  });
});

describe('fake script routing', () => {
  const script = createFakeScript();
  const tools = (names: string[]) =>
    names.map((name) => ({
      name,
      description: '',
      parameters: {
        type: 'object' as const,
        properties: {},
        required: [],
        additionalProperties: false as const,
      },
    }));
  const req = (question: string, over: Partial<GatewayRequest> = {}): GatewayRequest => ({
    protocol: 1,
    requestId: 'r',
    providerId: 'p',
    model: 'fake-1',
    instructions: 'x',
    context: JSON.stringify({ interfaceLanguage: 'en' }),
    messages: [{ role: 'user', content: question }],
    tools: tools([...AI_TOOL_NAMES]),
    toolChoice: 'auto',
    maxOutputTokens: 100,
    reasoningEffort: null,
    responseFormat: { type: 'text' },
    safetyIdentifier: null,
    ...over,
  });
  const first = (s: FakeStep) => (s.kind === 'tool_calls' ? s.calls[0]?.name : s.kind);
  it.each([
    ['best items', 'get_item_sales'],
    ['أفضل الأصناف', 'get_item_sales'],
    ['busiest hour', 'get_sales_by_time'],
    ['ساعات الذروة', 'get_sales_by_time'],
    ['compare branches', 'compare_branches'],
    ['الفروع', 'compare_branches'],
    ['expenses', 'get_expenses'],
    ['VAT due', 'get_vat_summary'],
    ['profit', 'get_profit_and_loss'],
    ['shift variance', 'get_shift_variances'],
    ['cash vs card', 'get_payment_methods'],
    ['how are we doing', 'get_sales_summary'],
  ])('%s → %s', (q, tool) => expect(first(script.next(req(q)))).toBe(tool));

  it('falls back when the tool is not offered to the actor', () => {
    const noCmp = req('compare branches', { tools: tools(['get_sales_summary']) });
    expect(first(script.next(noCmp))).toBe('get_sales_summary');
    const noPl = script.next(req('profit', { tools: tools(['get_sales_summary']) }));
    expect(noPl).toMatchObject({ kind: 'text' });
  });

  it('markers: error, many, length, branch, loop (and no tool call on the last step)', () => {
    expect(script.next(req('x [[fake:error:rate_limited]]'))).toEqual({
      kind: 'error',
      error: 'rate_limited',
    });
    const many = script.next(req('x [[fake:many]]'));
    expect(many.kind === 'tool_calls' && many.calls).toHaveLength(6);
    expect(script.next(req('x [[fake:length]]'))).toMatchObject({
      kind: 'text',
      finishReason: 'length',
    });
    const br = script.next(req('x [[fake:branch:B02]]'));
    expect(br.kind === 'tool_calls' && JSON.parse(br.calls[0]!.argumentsJson).branchCode).toBe(
      'B02',
    );
    const withResult = req('x [[fake:loop]]', {
      messages: [
        { role: 'user', content: 'x [[fake:loop]]' },
        { role: 'assistant', content: '', toolCalls: [], providerState: null },
        {
          role: 'tool',
          callId: 'c',
          name: 'n',
          output: '{"ok":false,"tool":"get_sales_summary","error":"failed","message":"m"}',
        },
      ],
    });
    expect(first(script.next(withResult))).toBe('get_sales_summary');
    expect(first(script.next({ ...withResult, toolChoice: 'none' }))).toBe('text');
  });

  it('every generated argument object satisfies the tool schema', async () => {
    const { AI_TOOL_ARGS } = await import('@diyaf/shared');
    for (const q of [
      'items',
      'hour',
      'branches',
      'expense',
      'vat',
      'profit',
      'variance',
      'cash',
      'sales',
      '[[fake:many]]',
    ]) {
      const step = script.next(req(q));
      if (step.kind !== 'tool_calls') continue;
      for (const c of step.calls)
        expect(
          AI_TOOL_ARGS[c.name as keyof typeof AI_TOOL_ARGS].safeParse(JSON.parse(c.argumentsJson))
            .success,
          `${q}/${c.name}`,
        ).toBe(true);
    }
  });

  it('is deterministic: same request, same step', () => {
    expect(JSON.stringify(script.next(req('best items')))).toBe(
      JSON.stringify(script.next(req('best items'))),
    );
  });
});

describe('runner helpers', () => {
  it('provider error mapping (§21.1.4)', () => {
    expect(providerErrorFor('rate_limited')).toEqual({ kind: 'rate_limited', retryable: true });
    expect(providerErrorFor('timeout')).toEqual({ kind: 'timeout', retryable: true });
    expect(providerErrorFor('unavailable')).toEqual({ kind: 'unavailable', retryable: true });
    for (const k of [
      'auth',
      'permission',
      'quota_exhausted',
      'model_not_found',
      'bad_request',
      'unknown',
    ] as const)
      expect(providerErrorFor(k)).toEqual({ kind: 'failed', retryable: false });
    expect(providerErrorFor('refusal')).toEqual({ kind: 'refusal', retryable: false });
    expect(providerErrorFor('cancelled')).toBeNull();
  });

  it('follow-ups: at most 3, overlapping the tools used, all offered to the actor', () => {
    const f = followUpsFor(['get_item_sales'], [...AI_TOOL_NAMES]);
    expect(f.length).toBeLessThanOrEqual(3);
    expect(f).toEqual(['best_items_week', 'slow_items_month']);
    const restricted = followUpsFor(['get_sales_summary'], ['get_sales_summary']);
    for (const key of restricted)
      expect(AI_SUGGESTIONS.find((s) => s.key === key)?.tools).toEqual(['get_sales_summary']);
    expect(followUpsFor([], [...AI_TOOL_NAMES])).toEqual([]);
    expect(followUpsFor(['get_item_sales'], [...AI_TOOL_NAMES], ['best_items_week'])).toEqual(['slow_items_month']);
  });
});
