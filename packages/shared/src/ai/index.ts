import type { AiQuotaState, AiInsightHighlight } from '../schemas/ai';
import type { AiPeriod, AiToolName } from '../schemas/ai-tools';
import type { PaymentMethod } from '../constants';
import { formatHalalas, roundHalfUpDiv, type Halalas } from '../money';
import { addDaysToBusinessDate } from '../reports/builders';
import { businessDateDayNumber } from '../schemas/common';
import { AI_INSIGHT_MIN_HISTORY_DAYS, AI_PRICE_TOKENS_UNIT, REPORT_MAX_DAYS } from '../constants';
import { businessDateOf } from '../time';

/*
 * M16 «اسأل ضياف» pure logic (ARCHITECTURE §21.3, §21.4, §21.6). Contract (architect).
 * Implemented in M16.1 (unit tests in packages/shared/src/ai/ai.test.ts).
 * Pure, deterministic, no I/O, no Intl except through ../time.
 */

// ───────────────────────────── money in tool results ─────────────────────────────

/**
 * Every amount a tool sends to the model (#180): integer halalas AND the plain display string
 * (Latin digits, ',' grouping, 2 decimals, leading '-' when negative, no currency), so the model
 * never does decimal conversion. The model writes '<sar> ر.س' (AR) or '<sar> SAR' (EN).
 */
export interface AiMoney {
  halalas: Halalas;
  sar: string;
}

/** toAiMoney(123450) → { halalas: 123450, sar: '1,234.50' }; toAiMoney(-2960) → sar '-29.60'. */
export function toAiMoney(h: Halalas): AiMoney {
  return { halalas: h, sar: formatHalalas(h, { digits: 'latn' }) };
}

// ───────────────────────────── periods ─────────────────────────────

export type AiPeriodError =
  | 'missing_dates' // custom without from/to, or from/to given for a preset
  | 'invalid_date' // not a real calendar date
  | 'from_after_to'
  | 'range_too_long' // > REPORT_MAX_DAYS
  | 'future_range'; // from after today

export type AiPeriodResolution =
  { ok: true; from: string; to: string } | { ok: false; error: AiPeriodError };

/**
 * Resolves a tool's period arguments against `today` (the tenant's business date, 'YYYY-MM-DD').
 * today, yesterday; this_week = the Sunday on/before today .. today; last_week = the 7 days before
 * that Sunday; last_7_days / last_30_days / last_90_days = N days ending today; this_month = 1st ..
 * today; last_month = the whole previous month; this_year = Jan 1 .. today; custom = from..to with
 * `to` clamped to today. A preset with non-null from/to → 'missing_dates' (the model is told to
 * pass null). Uses addDaysToBusinessDate / businessDateDayNumber (UTC day arithmetic).
 */
export function resolveAiPeriod(
  args: { period: AiPeriod; from: string | null; to: string | null },
  today: string,
): AiPeriodResolution {
  const { period, from, to } = args;
  const todayN = businessDateDayNumber(today);
  if (Number.isNaN(todayN)) throw new RangeError(`today is not a real date: ${today}`);
  if (period === 'custom') {
    if (from === null || to === null) return { ok: false, error: 'missing_dates' };
    const a = businessDateDayNumber(from);
    const b = businessDateDayNumber(to);
    if (Number.isNaN(a) || Number.isNaN(b)) return { ok: false, error: 'invalid_date' };
    if (a > b) return { ok: false, error: 'from_after_to' };
    if (a > todayN) return { ok: false, error: 'future_range' };
    const end = b > todayN ? today : to;
    const endN = Math.min(b, todayN);
    if (endN - a + 1 > REPORT_MAX_DAYS) return { ok: false, error: 'range_too_long' };
    return { ok: true, from, to: end };
  }
  if (from !== null || to !== null) return { ok: false, error: 'missing_dates' };
  const day = (d: number) => addDaysToBusinessDate(today, d);
  const dow = (((todayN + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday; 0 = Sunday
  switch (period) {
    case 'today':
      return { ok: true, from: today, to: today };
    case 'yesterday':
      return { ok: true, from: day(-1), to: day(-1) };
    case 'this_week':
      return { ok: true, from: day(-dow), to: today };
    case 'last_week':
      return { ok: true, from: day(-dow - 7), to: day(-dow - 1) };
    case 'last_7_days':
      return { ok: true, from: day(-6), to: today };
    case 'last_30_days':
      return { ok: true, from: day(-29), to: today };
    case 'last_90_days':
      return { ok: true, from: day(-89), to: today };
    case 'this_month':
      return { ok: true, from: `${today.slice(0, 7)}-01`, to: today };
    case 'last_month': {
      const first = `${today.slice(0, 7)}-01`;
      const last = addDaysToBusinessDate(first, -1);
      return { ok: true, from: `${last.slice(0, 7)}-01`, to: last };
    }
    case 'this_year':
      return { ok: true, from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** 'YYYY-MM' of an instant in the tenant's timezone (ai_usage.period_month, #183). */
export function periodMonthOf(instant: Date, timeZone: string): string {
  return businessDateOf(instant, timeZone).slice(0, 7);
}

/** First day of the month after `periodMonth`: '2026-12' → '2027-01-01' (AiQuota.resetsOn). */
export function nextMonthStart(periodMonth: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodMonth);
  if (!m) throw new RangeError(`not a YYYY-MM month: ${periodMonth}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return mo === 12
    ? `${String(y + 1).padStart(4, '0')}-01-01`
    : `${m[1]}-${String(mo + 1).padStart(2, '0')}-01`;
}

// ───────────────────────────── USD cost and cap (#183, #184) ─────────────────────────────

/** Token counts of ONE provider call, as reported by the provider (normalised by the gateway). */
export interface AiTokenUsage {
  /** Total input tokens INCLUDING cached ones. */
  inputTokens: number;
  /** Subset of inputTokens served from the prompt cache. */
  cachedInputTokens: number;
  /** Total output tokens INCLUDING reasoning tokens. */
  outputTokens: number;
  /** Subset of outputTokens (informational; already billed as output). */
  reasoningTokens: number;
}

/** µUSD per 1,000,000 tokens (the ai_models columns / the ai_usage snapshot). */
export interface AiPrices {
  inputMicrosPerM: number;
  cachedInputMicrosPerM: number;
  outputMicrosPerM: number;
}

/**
 * Cost of one call in integer µUSD:
 *   roundHalfUp( ((input − cached) × inputPrice + cached × cachedPrice + output × outputPrice)
 *                / 1,000,000 )
 * computed with BigInt (products can exceed 2^53), one rounding at the end. cached > input is
 * clamped to input; negative or non-integer inputs throw RangeError. Reasoning tokens are NOT added
 * again (they are inside outputTokens).
 * Example (gpt-6.2-sol $2 / $0.10 / $10): input 3,000 (cached 2,048), output 400 →
 * (952×2,000,000 + 2,048×100,000 + 400×10,000,000) / 1e6 = 1,904 + 204.8 + 4,000 → 6,109 µUSD.
 */
export function computeAiCostMicros(usage: AiTokenUsage, prices: AiPrices): number {
  const nonNeg = (v: number, label: string): bigint => {
    if (!Number.isSafeInteger(v) || v < 0)
      throw new RangeError(`${label} must be a non-negative safe integer, got ${String(v)}`);
    return BigInt(v);
  };
  const input = nonNeg(usage.inputTokens, 'inputTokens');
  let cached = nonNeg(usage.cachedInputTokens, 'cachedInputTokens');
  const output = nonNeg(usage.outputTokens, 'outputTokens');
  nonNeg(usage.reasoningTokens, 'reasoningTokens');
  const pIn = nonNeg(prices.inputMicrosPerM, 'inputMicrosPerM');
  const pCached = nonNeg(prices.cachedInputMicrosPerM, 'cachedInputMicrosPerM');
  const pOut = nonNeg(prices.outputMicrosPerM, 'outputMicrosPerM');
  if (cached > input) cached = input;
  const numerator = (input - cached) * pIn + cached * pCached + output * pOut;
  const unit = BigInt(AI_PRICE_TOKENS_UNIT);
  const q = numerator / unit;
  const rounded = (numerator % unit) * 2n >= unit ? q + 1n : q;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError('cost exceeds the safe range');
  return Number(rounded);
}

/**
 * Parses a USD amount typed in the console into µUSD: '2', '2.5', '0.000125', '1,000.00',
 * surrounding spaces ignored, Arabic-Indic digits accepted (as parseSarToHalalas). Up to 6
 * decimals; negatives, exponents and malformed input → null. No float arithmetic.
 */
export function parseUsdToMicros(input: string): number | null {
  if (typeof input !== 'string') return null;
  const normalized = input
    .replace(BIDI_CONTROLS, '')
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
  const m = USD_PLAIN.exec(normalized) ?? USD_GROUPED.exec(normalized);
  if (!m) return null;
  const whole = (m[1] ?? '0').replace(/,/g, '');
  const frac = (m[2] ?? '').padEnd(6, '0');
  const v = BigInt(whole) * 1_000_000n + BigInt(frac || '0');
  return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : null;
}

const BIDI_CONTROLS = /[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/g;
const USD_PLAIN = /^(\d+)(?:\.(\d{1,6}))?$/;
const USD_GROUPED = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,6}))?$/;

/**
 * Formats µUSD for the console: '$' + Latin digits with ',' grouping and `decimals` places
 * (default 2), rounded half-up; trailing zeros beyond 2 decimals trimmed when `trim` (default
 * true for decimals > 2). formatUsdMicros(6109, { decimals: 6 }) → '$0.006109';
 * formatUsdMicros(5_000_000) → '$5.00'; prices use decimals 6 ('$0.10', '$0.000125').
 */
export function formatUsdMicros(
  micros: number,
  opts?: { decimals?: 2 | 4 | 6; trim?: boolean },
): string {
  if (!Number.isSafeInteger(micros))
    throw new RangeError(`micros must be a safe integer, got ${String(micros)}`);
  const decimals = opts?.decimals ?? 2;
  const trim = opts?.trim ?? decimals > 2;
  const negative = micros < 0;
  const abs = BigInt(negative ? -micros : micros);
  const step = 10n ** BigInt(6 - decimals);
  let units = abs / step;
  if ((abs % step) * 2n >= step) units += 1n;
  const scale = 10n ** BigInt(decimals);
  const whole = units / scale;
  let frac = (units % scale).toString().padStart(decimals, '0');
  if (trim) frac = frac.replace(/0+$/, '').padEnd(2, '0');
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative && units > 0n ? '-' : ''}$${grouped}.${frac}`;
}

/**
 * Owner-facing quota (never USD): usedBp = floor(spent × 10000 / cap) clamped 0..10000 (cap 0 →
 * 10000); state 'reached' when spent ≥ cap, 'warning' when usedBp ≥ warnThresholdBp, else 'ok'.
 */
export function aiQuota(
  spentMicros: number,
  capMicros: number,
  warnThresholdBp: number,
): { state: AiQuotaState; usedBp: number } {
  const spent = Math.max(0, spentMicros);
  const usedBp =
    capMicros <= 0
      ? 10_000
      : Math.min(10_000, Number((BigInt(spent) * 10_000n) / BigInt(capMicros)));
  const state: AiQuotaState =
    spent >= capMicros ? 'reached' : usedBp >= warnThresholdBp ? 'warning' : 'ok';
  return { state, usedBp };
}

// ───────────────────────────── tool results (sent to the model as JSON) ─────────────────────────────

/** null = all branches (tenant-wide scope). */
export type AiToolScope = { code: string; nameAr: string; nameEn: string } | null;

export const AI_TOOL_ERRORS = [
  'invalid_arguments', // zod parse of argumentsJson failed (message lists the paths)
  'invalid_period', // resolveAiPeriod failed (message = the AiPeriodError)
  'unknown_branch', // no live branch of the tenant with that code
  'branch_not_allowed', // a branch-bound actor named another branch
  'not_allowed', // tool not offered to this actor (role / tenant-wide)
  'too_many_rows', // e.g. groupBy day over 62 days: use a coarser groupBy
  'too_many_calls', // over AI_LIMITS.maxToolCallsPerStep / maxToolCallsPerAsk
  'timeout', // over AI_LIMITS.toolTimeoutMs
  'failed', // anything else (logged server-side with the request id)
] as const;
export type AiToolErrorCode = (typeof AI_TOOL_ERRORS)[number];

/** A tool error is a RESULT (the model can correct itself), never an HTTP error. */
export interface AiToolErrorResult {
  ok: false;
  tool: AiToolName;
  error: AiToolErrorCode;
  /** English, short, no data from other branches/tenants. */
  message: string;
}

interface AiToolOk<N extends AiToolName, D> {
  ok: true;
  tool: N;
  period: { from: string; to: string; preset: AiPeriod };
  scope: AiToolScope;
  currency: 'SAR';
  /** The server showed a chart of this result (the model may refer to it). */
  chartShown: boolean;
  /** Rows were cut to fit AI_LIMITS.toolResultMaxChars or the row cap. */
  truncated: boolean;
  data: D;
}

export interface AiBilingualName {
  ar: string;
  en: string;
}

/** Percent as a string with 1 decimal ('12.5'), from basis points. */
export type AiPercent = string;

export type SalesSummaryToolResult = AiToolOk<
  'get_sales_summary',
  {
    totals: {
      invoices: number;
      sales: AiMoney;
      refundCount: number;
      refunds: AiMoney;
      netSales: AiMoney;
      discounts: AiMoney;
      vat: AiMoney;
      /** netSales excl. VAT. */
      netExVat: AiMoney;
      averageTicket: AiMoney;
    };
    /** null for groupBy 'total'. ≤ 62 rows; key = date / week start (Sunday) / 'YYYY-MM'. */
    series: {
      groupBy: 'day' | 'week' | 'month';
      rows: {
        key: string;
        from: string;
        to: string;
        invoices: number;
        netSales: AiMoney;
        averageTicket: AiMoney;
      }[];
    } | null;
  }
>;

export type ItemSalesToolResult = AiToolOk<
  'get_item_sales',
  {
    sortBy: 'quantity' | 'revenue';
    direction: 'top' | 'bottom';
    /** Items with any line in the period. */
    itemCount: number;
    items: {
      rank: number;
      name: AiBilingualName;
      category: AiBilingualName;
      quantity: number;
      /** VAT-inclusive, net of refunds. */
      revenue: AiMoney;
      share: AiPercent;
    }[];
    totals: { quantity: number; revenue: AiMoney };
  }
>;

export type CategorySalesToolResult = AiToolOk<
  'get_category_sales',
  {
    /** ≤ 30 rows by revenue DESC. */
    categories: {
      name: AiBilingualName;
      itemCount: number;
      quantity: number;
      revenue: AiMoney;
      share: AiPercent;
    }[];
    totals: { quantity: number; revenue: AiMoney };
  }
>;

export type SalesByTimeToolResult = AiToolOk<
  'get_sales_by_time',
  {
    bucket: 'hour' | 'weekday';
    /** Simplified invoices only (refunds are not spread by time). */
    basis: 'sales_before_refunds';
    /** Zero-filled: 24 hours (local time of issued_at) or 7 weekdays (of business_date, 0 = Sunday). */
    buckets: {
      key: number;
      invoices: number;
      sales: AiMoney;
      /** weekday only: how many such days the period contains (for averages). */
      daysInPeriod: number | null;
    }[];
    peak: { key: number; invoices: number; sales: AiMoney } | null;
  }
>;

export type PaymentMethodsToolResult = AiToolOk<
  'get_payment_methods',
  {
    methods: {
      method: PaymentMethod;
      count: number;
      amount: AiMoney;
      refundCount: number;
      refunds: AiMoney;
      net: AiMoney;
      share: AiPercent;
    }[];
    totals: { count: number; amount: AiMoney; refunds: AiMoney; net: AiMoney };
  }
>;

export type ExpensesToolResult = AiToolOk<
  'get_expenses',
  {
    /** By expense account, total DESC, ≤ 20 rows. No descriptions, suppliers or references. */
    accounts: {
      code: string;
      name: AiBilingualName;
      count: number;
      total: AiMoney;
      vat: AiMoney;
      net: AiMoney;
    }[];
    totals: { count: number; total: AiMoney; vat: AiMoney; net: AiMoney };
    byPaidFrom: { cash: AiMoney; bank: AiMoney };
  }
>;

export type VatSummaryToolResult = AiToolOk<
  'get_vat_summary',
  {
    sales: { count: number; amountExVat: AiMoney; vat: AiMoney };
    creditNotes: { count: number; amountExVat: AiMoney; vat: AiMoney };
    outputVat: AiMoney;
    purchases: { count: number; amountExVat: AiMoney; vat: AiMoney };
    netVatDue: AiMoney;
    note: 'summary_not_a_filing';
  }
>;

export type ProfitAndLossToolResult = AiToolOk<
  'get_profit_and_loss',
  {
    netRevenue: AiMoney;
    totalCostOfSales: AiMoney;
    grossProfit: AiMoney;
    totalOperatingExpenses: AiMoney;
    totalOtherExpenses: AiMoney;
    netProfit: AiMoney;
    /** Expense accounts (all sections) by amount DESC, ≤ 15 rows. */
    topExpenses: { code: string; name: AiBilingualName; amount: AiMoney }[];
    basis: 'books_excl_vat';
  }
>;

export type ShiftVariancesToolResult = AiToolOk<
  'get_shift_variances',
  {
    closedShifts: number;
    balancedShifts: number;
    shortShifts: number;
    overShifts: number;
    /** Σ of negative variances as a positive amount. */
    totalShortage: AiMoney;
    totalOverage: AiMoney;
    /** Σ variance (signed). */
    net: AiMoney;
    /** Identified by business date, branch code and TABLET code only (#190: no staff names or ids). */
    largestShortage: {
      amount: AiMoney;
      businessDate: string;
      branchCode: string;
      deviceCode: string;
    } | null;
    largestOverage: {
      amount: AiMoney;
      businessDate: string;
      branchCode: string;
      deviceCode: string;
    } | null;
    /** Only when scope = all branches. */
    byBranch:
      { branchCode: string; closedShifts: number; shortage: AiMoney; overage: AiMoney }[] | null;
    note: 'no_staff_names';
  }
>;

export type CompareBranchesToolResult = AiToolOk<
  'compare_branches',
  {
    /** Every live branch (inactive included, flagged), by netSales DESC. */
    branches: {
      code: string;
      name: AiBilingualName;
      isActive: boolean;
      invoices: number;
      netSales: AiMoney;
      averageTicket: AiMoney;
      refunds: AiMoney;
      share: AiPercent;
    }[];
    totals: { invoices: number; netSales: AiMoney };
  }
>;

export type AiToolOkResult =
  | SalesSummaryToolResult
  | ItemSalesToolResult
  | CategorySalesToolResult
  | SalesByTimeToolResult
  | PaymentMethodsToolResult
  | ExpensesToolResult
  | VatSummaryToolResult
  | ProfitAndLossToolResult
  | ShiftVariancesToolResult
  | CompareBranchesToolResult;
export type AiToolResult = AiToolOkResult | AiToolErrorResult;

/** Percent string from basis points: 1234 → '12.3', -50 → '-0.5' (half away from zero). */
export function bpToAiPercent(bp: number): AiPercent {
  const tenths = roundHalfUpDiv(bp, 10);
  if (tenths === 0) return '0.0';
  const abs = Math.abs(tenths);
  return `${tenths < 0 ? '-' : ''}${Math.trunc(abs / 10)}.${abs % 10}`;
}

// ───────────────────────────── daily insight facts (#185) ─────────────────────────────

/** What the API loads (one scope, tenant timezone) before calling buildInsightFacts. */
export interface InsightFactsInput {
  /** Today's business date D. */
  today: string;
  /** D−35 … D−1 ascending, zero-filled, 35 rows (salesAggregates → buildSalesSummary days). */
  days: {
    businessDate: string;
    netSales: Halalas;
    invoices: number;
    refunds: Halalas;
    refundCount: number;
  }[];
  /** Items with any qty in D−14 … D−1 (itemAggregates over the two ranges + D−1). */
  items: {
    itemId: string;
    nameAr: string;
    nameEn: string;
    qtyLast7: number;
    qtyPrev7: number;
    qtyYesterday: number;
  }[];
  /** D−1 per local hour of issued_at, 24 rows zero-filled (simplified invoices). */
  hoursYesterday: { hour: number; invoices: number; sales: Halalas }[];
}

/**
 * The facts the model phrases (stored in ai_insights.facts). Rules:
 * - activeDays = days in `days` with invoices > 0; < AI_INSIGHT_MIN_HISTORY_DAYS → buildInsightFacts returns null.
 * - sameWeekday: D−8, D−15, D−22, D−29 rows with invoices > 0 (weeks = how many); avg = roundHalfUpDiv(Σ net, weeks);
 *   changeBp = roundHalfUpDiv((yesterday − avg) × 10000, avg) when avg > 0, else null. null when weeks = 0.
 * - week: last7 = Σ D−7…D−1, prev7 = Σ D−14…D−8; changeBp as above (null when prev7 ≤ 0).
 * - risingItem: qtyLast7 ≥ 5 and qtyPrev7 ≥ 1, max changeBp (ties: qtyLast7 DESC, itemId ASC); null unless changeBp ≥ 2000.
 * - topItemYesterday: max qtyYesterday > 0 (ties: itemId ASC). peakHourYesterday: max sales > 0 (ties: lower hour).
 */
export interface InsightFacts {
  businessDate: string;
  subjectDate: string;
  activeDays: number;
  yesterday: { netSales: AiMoney; invoices: number; refunds: AiMoney; refundCount: number };
  sameWeekday: { weeks: number; avgNetSales: AiMoney; changeBp: number | null } | null;
  week: { last7: AiMoney; prev7: AiMoney; changeBp: number | null };
  risingItem: {
    name: AiBilingualName;
    qtyLast7: number;
    qtyPrev7: number;
    changeBp: number;
  } | null;
  topItemYesterday: { name: AiBilingualName; qty: number } | null;
  peakHourYesterday: { hour: number; invoices: number; sales: AiMoney } | null;
}

export function buildInsightFacts(input: InsightFactsInput): InsightFacts | null {
  const { today } = input;
  const byDate = new Map(input.days.map((d) => [d.businessDate, d]));
  const dayAt = (back: number) => {
    const d = byDate.get(addDaysToBusinessDate(today, -back));
    return (
      d ?? {
        businessDate: addDaysToBusinessDate(today, -back),
        netSales: 0,
        invoices: 0,
        refunds: 0,
        refundCount: 0,
      }
    );
  };
  const activeDays = input.days.filter((d) => d.invoices > 0).length;
  if (activeDays < AI_INSIGHT_MIN_HISTORY_DAYS) return null;
  const y = dayAt(1);
  const sumNet = (from: number, to: number) => {
    let t = 0;
    for (let k = from; k <= to; k++) t += dayAt(k).netSales;
    return t;
  };
  const changeBp = (value: number, base: number): number | null =>
    base > 0 ? roundHalfUpDiv((value - base) * 10_000, base) : null;

  const normalRows = [8, 15, 22, 29].map(dayAt).filter((d) => d.invoices > 0);
  const sameWeekday =
    normalRows.length === 0
      ? null
      : (() => {
          const avg = roundHalfUpDiv(
            normalRows.reduce((s, d) => s + d.netSales, 0),
            normalRows.length,
          );
          return {
            weeks: normalRows.length,
            avgNetSales: toAiMoney(avg),
            changeBp: changeBp(y.netSales, avg),
          };
        })();

  const last7 = sumNet(1, 7);
  const prev7 = sumNet(8, 14);

  let rising: InsightFacts['risingItem'] = null;
  let risingQty = 0;
  let risingId = '';
  for (const it of input.items) {
    if (it.qtyLast7 < 5 || it.qtyPrev7 < 1) continue;
    const bp = roundHalfUpDiv((it.qtyLast7 - it.qtyPrev7) * 10_000, it.qtyPrev7);
    const better =
      rising === null ||
      bp > rising.changeBp ||
      (bp === rising.changeBp &&
        (it.qtyLast7 > risingQty || (it.qtyLast7 === risingQty && it.itemId < risingId)));
    if (better) {
      rising = {
        name: { ar: it.nameAr, en: it.nameEn },
        qtyLast7: it.qtyLast7,
        qtyPrev7: it.qtyPrev7,
        changeBp: bp,
      };
      risingQty = it.qtyLast7;
      risingId = it.itemId;
    }
  }
  if (rising && rising.changeBp < 2000) rising = null;

  let top: InsightFacts['topItemYesterday'] = null;
  let topId = '';
  for (const it of input.items) {
    if (it.qtyYesterday <= 0) continue;
    if (
      top === null ||
      it.qtyYesterday > top.qty ||
      (it.qtyYesterday === top.qty && it.itemId < topId)
    ) {
      top = { name: { ar: it.nameAr, en: it.nameEn }, qty: it.qtyYesterday };
      topId = it.itemId;
    }
  }

  let peak: InsightFacts['peakHourYesterday'] = null;
  for (const h of input.hoursYesterday) {
    if (h.sales <= 0) continue;
    if (
      peak === null ||
      h.sales > peak.sales.halalas ||
      (h.sales === peak.sales.halalas && h.hour < peak.hour)
    )
      peak = { hour: h.hour, invoices: h.invoices, sales: toAiMoney(h.sales) };
  }

  return {
    businessDate: today,
    subjectDate: addDaysToBusinessDate(today, -1),
    activeDays,
    yesterday: {
      netSales: toAiMoney(y.netSales),
      invoices: y.invoices,
      refunds: toAiMoney(y.refunds),
      refundCount: y.refundCount,
    },
    sameWeekday,
    week: { last7: toAiMoney(last7), prev7: toAiMoney(prev7), changeBp: changeBp(last7, prev7) },
    risingItem: rising,
    topItemYesterday: top,
    peakHourYesterday: peak,
  };
}

/**
 * ≤ 3 card highlights, in this order, each only when present: day_vs_normal (|changeBp| ≥ 1000),
 * rising_item, peak_hour; if fewer than 2 so far, add week_vs_last_week, then top_item.
 * direction: changeBp ≥ 500 → up, ≤ −500 → down, else flat (non-change kinds → flat).
 */
export function insightHighlights(facts: InsightFacts): AiInsightHighlight[] {
  const direction = (bp: number | null): AiInsightHighlight['direction'] =>
    bp === null ? 'flat' : bp >= 500 ? 'up' : bp <= -500 ? 'down' : 'flat';
  const base = { changeBp: null, amount: null, count: null, hour: null, item: null };
  const out: AiInsightHighlight[] = [];
  const dayBp = facts.sameWeekday?.changeBp ?? null;
  if (dayBp !== null && Math.abs(dayBp) >= 1000)
    out.push({
      ...base,
      kind: 'day_vs_normal',
      direction: direction(dayBp),
      changeBp: dayBp,
      amount: facts.yesterday.netSales.halalas,
      count: facts.yesterday.invoices,
    });
  if (facts.risingItem)
    out.push({
      ...base,
      kind: 'rising_item',
      direction: direction(facts.risingItem.changeBp),
      changeBp: facts.risingItem.changeBp,
      count: facts.risingItem.qtyLast7,
      item: { nameAr: facts.risingItem.name.ar, nameEn: facts.risingItem.name.en },
    });
  if (facts.peakHourYesterday)
    out.push({
      ...base,
      kind: 'peak_hour',
      direction: 'flat',
      hour: facts.peakHourYesterday.hour,
      count: facts.peakHourYesterday.invoices,
      amount: facts.peakHourYesterday.sales.halalas,
    });
  if (out.length < 2) {
    if (facts.week.changeBp !== null)
      out.push({
        ...base,
        kind: 'week_vs_last_week',
        direction: direction(facts.week.changeBp),
        changeBp: facts.week.changeBp,
        amount: facts.week.last7.halalas,
      });
    if (facts.topItemYesterday)
      out.push({
        ...base,
        kind: 'top_item',
        direction: 'flat',
        count: facts.topItemYesterday.qty,
        item: { nameAr: facts.topItemYesterday.name.ar, nameEn: facts.topItemYesterday.name.en },
      });
  }
  return out.slice(0, 3);
}
