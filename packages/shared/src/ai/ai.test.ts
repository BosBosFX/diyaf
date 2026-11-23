import { describe, expect, it } from 'vitest';
import {
  aiQuota,
  bpToAiPercent,
  buildInsightFacts,
  computeAiCostMicros,
  formatUsdMicros,
  insightHighlights,
  nextMonthStart,
  parseUsdToMicros,
  periodMonthOf,
  resolveAiPeriod,
  toAiMoney,
  type InsightFactsInput,
} from './index';

const p = (
  period: Parameters<typeof resolveAiPeriod>[0]['period'],
  today: string,
  from: string | null = null,
  to: string | null = null,
) => resolveAiPeriod({ period, from, to }, today);

describe('resolveAiPeriod', () => {
  // 2026-11-25 is a Wednesday; the Sunday on/before is 2026-11-22.
  const today = '2026-11-25';
  it.each([
    ['today', today, today],
    ['yesterday', '2026-11-24', '2026-11-24'],
    ['this_week', '2026-11-22', today],
    ['last_week', '2026-11-15', '2026-11-21'],
    ['last_7_days', '2026-11-19', today],
    ['last_30_days', '2026-10-27', today],
    ['last_90_days', '2026-08-28', today],
    ['this_month', '2026-11-01', today],
    ['last_month', '2026-10-01', '2026-10-31'],
    ['this_year', '2026-01-01', today],
  ] as const)('%s', (period, from, to) => {
    expect(p(period, today)).toEqual({ ok: true, from, to });
  });

  it('a Sunday starts its own week', () => {
    expect(p('this_week', '2026-11-22')).toEqual({
      ok: true,
      from: '2026-11-22',
      to: '2026-11-22',
    });
    expect(p('last_week', '2026-11-22')).toEqual({
      ok: true,
      from: '2026-11-15',
      to: '2026-11-21',
    });
  });
  it('month and year edges, leap day', () => {
    expect(p('last_month', '2026-01-10')).toEqual({
      ok: true,
      from: '2025-12-01',
      to: '2025-12-31',
    });
    expect(p('last_month', '2024-03-05')).toEqual({
      ok: true,
      from: '2024-02-01',
      to: '2024-02-29',
    });
    expect(p('yesterday', '2024-03-01')).toEqual({
      ok: true,
      from: '2024-02-29',
      to: '2024-02-29',
    });
    expect(p('last_week', '2026-01-01')).toEqual({
      ok: true,
      from: '2025-12-21',
      to: '2025-12-27',
    });
  });
  it('custom: clamps `to` to today', () => {
    expect(p('custom', today, '2026-11-01', '2026-12-31')).toEqual({
      ok: true,
      from: '2026-11-01',
      to: today,
    });
    expect(p('custom', today, '2026-11-01', '2026-11-10')).toEqual({
      ok: true,
      from: '2026-11-01',
      to: '2026-11-10',
    });
  });
  it('errors', () => {
    expect(p('custom', today)).toEqual({ ok: false, error: 'missing_dates' });
    expect(p('custom', today, '2026-11-01', null)).toEqual({ ok: false, error: 'missing_dates' });
    expect(p('this_month', today, '2026-11-01', '2026-11-02')).toEqual({
      ok: false,
      error: 'missing_dates',
    });
    expect(p('custom', today, '2026-02-30', '2026-03-01')).toEqual({
      ok: false,
      error: 'invalid_date',
    });
    expect(p('custom', today, '2026-11-10', '2026-11-01')).toEqual({
      ok: false,
      error: 'from_after_to',
    });
    expect(p('custom', today, '2026-11-26', '2026-11-30')).toEqual({
      ok: false,
      error: 'future_range',
    });
    expect(p('custom', today, '2025-01-01', today)).toEqual({ ok: false, error: 'range_too_long' });
    expect(p('custom', today, '2025-11-25', today)).toEqual({
      ok: true,
      from: '2025-11-25',
      to: today,
    });
  });
});

describe('periods and months', () => {
  it('nextMonthStart', () => {
    expect(nextMonthStart('2026-12')).toBe('2027-01-01');
    expect(nextMonthStart('2026-02')).toBe('2026-03-01');
    expect(() => nextMonthStart('2026-13')).toThrow(RangeError);
  });
  it('periodMonthOf uses the tenant timezone', () => {
    const at = new Date('2026-11-30T21:00:00Z'); // 00:00 on Dec 1 in Riyadh
    expect(periodMonthOf(at, 'Asia/Riyadh')).toBe('2026-12');
    expect(periodMonthOf(at, 'UTC')).toBe('2026-11');
  });
});

describe('computeAiCostMicros', () => {
  const sol = {
    inputMicrosPerM: 2_000_000,
    cachedInputMicrosPerM: 100_000,
    outputMicrosPerM: 10_000_000,
  };
  it('doc example', () => {
    expect(
      computeAiCostMicros(
        { inputTokens: 3000, cachedInputTokens: 2048, outputTokens: 400, reasoningTokens: 0 },
        sol,
      ),
    ).toBe(6109);
  });
  it('clamps cached to input and does not add reasoning again', () => {
    const a = computeAiCostMicros(
      { inputTokens: 100, cachedInputTokens: 500, outputTokens: 0, reasoningTokens: 0 },
      sol,
    );
    expect(a).toBe(10); // 100 × 0.10 = 10 µUSD
    expect(
      computeAiCostMicros(
        { inputTokens: 0, cachedInputTokens: 0, outputTokens: 100, reasoningTokens: 100 },
        sol,
      ),
    ).toBe(1000);
  });
  it('rounds half up once and handles huge inputs with BigInt', () => {
    expect(
      computeAiCostMicros(
        { inputTokens: 1, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
        { ...sol, inputMicrosPerM: 500_000 },
      ),
    ).toBe(1);
    expect(
      computeAiCostMicros(
        { inputTokens: 1, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
        { ...sol, inputMicrosPerM: 499_999 },
      ),
    ).toBe(0);
    const big = computeAiCostMicros(
      { inputTokens: 1e9, cachedInputTokens: 0, outputTokens: 1e9, reasoningTokens: 0 },
      {
        inputMicrosPerM: 10_000_000_000,
        cachedInputMicrosPerM: 0,
        outputMicrosPerM: 10_000_000_000,
      },
    );
    expect(big).toBe(20_000_000_000_000);
  });
  it('rejects negative and fractional input', () => {
    expect(() =>
      computeAiCostMicros(
        { inputTokens: -1, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
        sol,
      ),
    ).toThrow(RangeError);
    expect(() =>
      computeAiCostMicros(
        { inputTokens: 1.5, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
        sol,
      ),
    ).toThrow(RangeError);
  });
});

describe('USD parse/format', () => {
  it.each([
    ['2', 2_000_000],
    ['2.5', 2_500_000],
    ['0.000125', 125],
    ['1,000.00', 1_000_000_000],
    ['  0.01 ', 10_000],
    ['٢٫٥', 2_500_000],
  ])('parse %s', (input, out) => expect(parseUsdToMicros(input)).toBe(out));
  it.each(['', '-1', '1e3', '1.2345678', '1,00', '.5', '5.', 'abc', '$5', '9007199254741'])(
    'rejects %j',
    (input) => expect(parseUsdToMicros(input)).toBeNull(),
  );
  it('format', () => {
    expect(formatUsdMicros(6109, { decimals: 6 })).toBe('$0.006109');
    expect(formatUsdMicros(5_000_000)).toBe('$5.00');
    expect(formatUsdMicros(100_000, { decimals: 6 })).toBe('$0.10');
    expect(formatUsdMicros(125, { decimals: 6 })).toBe('$0.000125');
    expect(formatUsdMicros(125, { decimals: 4 })).toBe('$0.0001');
    expect(formatUsdMicros(1_234_567_890)).toBe('$1,234.57');
    expect(formatUsdMicros(5, { decimals: 2 })).toBe('$0.00');
    expect(formatUsdMicros(995_000)).toBe('$1.00');
    expect(formatUsdMicros(-2_500_000)).toBe('-$2.50');
  });
  it('round-trips prices', () => {
    for (const v of [10_000, 100_000, 8_000_000, 40_000_000, 125])
      expect(parseUsdToMicros(formatUsdMicros(v, { decimals: 6 }).slice(1))).toBe(v);
  });
});

describe('aiQuota', () => {
  it('states', () => {
    expect(aiQuota(0, 5_000_000, 8000)).toEqual({ state: 'ok', usedBp: 0 });
    expect(aiQuota(3_999_999, 5_000_000, 8000)).toEqual({ state: 'ok', usedBp: 7999 });
    expect(aiQuota(4_000_000, 5_000_000, 8000)).toEqual({ state: 'warning', usedBp: 8000 });
    expect(aiQuota(5_000_000, 5_000_000, 8000)).toEqual({ state: 'reached', usedBp: 10000 });
    expect(aiQuota(9_000_000, 5_000_000, 8000)).toEqual({ state: 'reached', usedBp: 10000 });
    expect(aiQuota(0, 0, 8000)).toEqual({ state: 'reached', usedBp: 10000 });
  });
});

describe('bpToAiPercent and toAiMoney', () => {
  it('percent', () => {
    expect(bpToAiPercent(1234)).toBe('12.3');
    expect(bpToAiPercent(1235)).toBe('12.4');
    expect(bpToAiPercent(-50)).toBe('-0.5');
    expect(bpToAiPercent(-4)).toBe('0.0');
    expect(bpToAiPercent(0)).toBe('0.0');
    expect(bpToAiPercent(10000)).toBe('100.0');
  });
  it('money', () => {
    expect(toAiMoney(123450)).toEqual({ halalas: 123450, sar: '1,234.50' });
    expect(toAiMoney(-2960)).toEqual({ halalas: -2960, sar: '-29.60' });
  });
});

function input(over: Partial<InsightFactsInput> = {}): InsightFactsInput {
  const today = '2026-11-25';
  const days = Array.from({ length: 35 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 10, 25) - (35 - i) * 86_400_000).toISOString().slice(0, 10);
    return { businessDate: d, netSales: 100_000, invoices: 10, refunds: 0, refundCount: 0 };
  });
  return {
    today,
    days,
    items: [],
    hoursYesterday: Array.from({ length: 24 }, (_, hour) => ({ hour, invoices: 0, sales: 0 })),
    ...over,
  };
}

describe('buildInsightFacts', () => {
  it('null below the minimum history', () => {
    const i = input();
    i.days = i.days.map((d, k) => (k < 30 ? { ...d, invoices: 0, netSales: 0 } : d));
    expect(buildInsightFacts(i)).toBeNull();
  });
  it('computes day vs normal and week change', () => {
    const i = input();
    const last = i.days[34];
    if (last) i.days[34] = { ...last, netSales: 150_000 };
    const f = buildInsightFacts(i);
    expect(f?.subjectDate).toBe('2026-11-24');
    expect(f?.sameWeekday).toEqual({
      weeks: 4,
      avgNetSales: { halalas: 100_000, sar: '1,000.00' },
      changeBp: 5000,
    });
    expect(f?.week.last7.halalas).toBe(150_000 + 6 * 100_000);
    expect(f?.week.prev7.halalas).toBe(700_000);
    expect(f?.week.changeBp).toBe(714); // 50k/700k = 7.14 %
  });
  it('same weekday ignores empty weeks; null when none', () => {
    const i = input();
    for (const back of [8, 15, 22, 29]) {
      const k = 35 - back;
      const row = i.days[k];
      if (row) i.days[k] = { ...row, invoices: 0, netSales: 0 };
    }
    expect(buildInsightFacts(i)?.sameWeekday).toBeNull();
  });
  it('rising item rules and tie-breaks', () => {
    const items = [
      { itemId: 'b', nameAr: 'ب', nameEn: 'B', qtyLast7: 12, qtyPrev7: 6, qtyYesterday: 3 },
      { itemId: 'a', nameAr: 'أ', nameEn: 'A', qtyLast7: 12, qtyPrev7: 6, qtyYesterday: 3 },
      { itemId: 'c', nameAr: 'ج', nameEn: 'C', qtyLast7: 4, qtyPrev7: 1, qtyYesterday: 9 },
      { itemId: 'd', nameAr: 'د', nameEn: 'D', qtyLast7: 50, qtyPrev7: 0, qtyYesterday: 1 },
    ];
    const f = buildInsightFacts(input({ items }));
    expect(f?.risingItem).toEqual({
      name: { ar: 'أ', en: 'A' },
      qtyLast7: 12,
      qtyPrev7: 6,
      changeBp: 10000,
    });
    expect(f?.topItemYesterday).toEqual({ name: { ar: 'ج', en: 'C' }, qty: 9 });
    const small = buildInsightFacts(
      input({
        items: [
          { itemId: 'x', nameAr: 'س', nameEn: 'X', qtyLast7: 10, qtyPrev7: 9, qtyYesterday: 0 },
        ],
      }),
    );
    expect(small?.risingItem).toBeNull();
    expect(small?.topItemYesterday).toBeNull();
  });
  it('peak hour: highest sales, lower hour on ties', () => {
    const hours = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      invoices: 1,
      sales: hour === 13 || hour === 20 ? 5000 : 100,
    }));
    expect(buildInsightFacts(input({ hoursYesterday: hours }))?.peakHourYesterday).toEqual({
      hour: 13,
      invoices: 1,
      sales: { halalas: 5000, sar: '50.00' },
    });
  });
});

describe('insightHighlights', () => {
  it('orders day_vs_normal, rising_item, peak_hour, max 3', () => {
    const i = input({
      items: [
        { itemId: 'a', nameAr: 'أ', nameEn: 'A', qtyLast7: 12, qtyPrev7: 6, qtyYesterday: 3 },
      ],
      hoursYesterday: Array.from({ length: 24 }, (_, hour) => ({
        hour,
        invoices: 2,
        sales: hour === 14 ? 9000 : 0,
      })),
    });
    const last = i.days[34];
    if (last) i.days[34] = { ...last, netSales: 150_000 };
    const f = buildInsightFacts(i);
    expect(f).not.toBeNull();
    const h = insightHighlights(f!);
    expect(h.map((x) => x.kind)).toEqual(['day_vs_normal', 'rising_item', 'peak_hour']);
    expect(h[0]).toMatchObject({ direction: 'up', changeBp: 5000, amount: 150_000 });
    expect(h[2]).toMatchObject({ direction: 'flat', hour: 14, count: 2 });
  });
  it('adds week then top item when fewer than two', () => {
    const i = input({
      items: [{ itemId: 'a', nameAr: 'أ', nameEn: 'A', qtyLast7: 2, qtyPrev7: 2, qtyYesterday: 3 }],
    });
    const h = insightHighlights(buildInsightFacts(i)!);
    expect(h.map((x) => x.kind)).toEqual(['week_vs_last_week', 'top_item']);
    expect(h[0]?.direction).toBe('flat');
  });
  it('small day change is not a highlight', () => {
    const i = input();
    const last = i.days[34];
    if (last) i.days[34] = { ...last, netSales: 105_000 };
    expect(insightHighlights(buildInsightFacts(i)!).some((x) => x.kind === 'day_vs_normal')).toBe(
      false,
    );
  });
});
