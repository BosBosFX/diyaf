import {
  bpToAiPercent,
  buildSalesSummary,
  enumerateBusinessDates,
  mulDivRoundHalfUp,
  roundHalfUpDiv,
  toAiMoney,
  type AiToolArgs,
  type AiToolName,
  type AiToolOkResult,
  type ProfitLossReport,
} from '@diyaf/shared';
import type { DbOrTx } from '../../db/client';
import { branches } from '../../db/schema';
import {
  paymentMethodsReport,
  profitLossReport,
  salesAggregates,
  salesByCategoryReport,
  salesByItemReport,
  salesSummaryReport,
  vatReturnReport,
  type Scope,
} from '../../routes/reports/service';
import type { UserAuth } from '../../plugins/auth';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { expensesByAccount, salesByTimeRows, shiftVarianceRows } from './queries';
import { groupSalesDays, weekdayOf } from './series';

/** Thrown by a builder to return a tool error result (never an HTTP error). */
export class ToolError extends Error {
  constructor(
    readonly code: 'too_many_rows' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

export interface BuildCtx {
  tx: DbOrTx;
  auth: UserAuth;
  scope: Scope;
  range: { from: string; to: string };
  timezone: string;
}

type DataOf<N extends AiToolName> = Extract<AiToolOkResult, { tool: N }>['data'];
export interface Built<N extends AiToolName> {
  data: DataOf<N>;
  truncated: boolean;
}
type Builder<N extends AiToolName> = (c: BuildCtx, args: AiToolArgs<N>) => Promise<Built<N>>;

const shareBp = (part: number, whole: number): number =>
  part > 0 && whole > 0 ? Math.min(10_000, mulDivRoundHalfUp(part, 10_000, whole)) : 0;
const share = (part: number, whole: number) => bpToAiPercent(shareBp(part, whole));
const query = (c: BuildCtx) => ({
  from: c.range.from,
  to: c.range.to,
  branchId: c.scope.branchId ?? undefined,
});
const name = (ar: string, en: string) => ({ ar, en });

const getSalesSummary: Builder<'get_sales_summary'> = async (c, args) => {
  const r = await salesSummaryReport(c.tx, c.auth, query(c));
  const t = r.totals;
  let series: DataOf<'get_sales_summary'>['series'] = null;
  if (args.groupBy !== 'total') {
    if (args.groupBy === 'day' && r.days.length > 62)
      throw new ToolError('too_many_rows', 'More than 62 days: use groupBy week or month.');
    series = {
      groupBy: args.groupBy,
      rows: groupSalesDays(r.days, args.groupBy, c.range).map((b) => ({
        key: b.key,
        from: b.from,
        to: b.to,
        invoices: b.invoices,
        netSales: toAiMoney(b.netSales),
        averageTicket: toAiMoney(b.averageTicket),
      })),
    };
  }
  return {
    truncated: false,
    data: {
      totals: {
        invoices: t.invoiceCount,
        sales: toAiMoney(t.sales),
        refundCount: t.refundCount,
        refunds: toAiMoney(t.refunds),
        netSales: toAiMoney(t.netSales),
        discounts: toAiMoney(t.discounts),
        vat: toAiMoney(t.vat),
        netExVat: toAiMoney(t.netExVat),
        averageTicket: toAiMoney(t.averageTicket),
      },
      series,
    },
  };
};

const getItemSales: Builder<'get_item_sales'> = async (c, args) => {
  const r = await salesByItemReport(c.tx, c.auth, query(c));
  const metric = (i: { qty: number; total: number }) =>
    args.sortBy === 'quantity' ? i.qty : i.total;
  const other = (i: { qty: number; total: number }) =>
    args.sortBy === 'quantity' ? i.total : i.qty;
  const dir = args.direction === 'top' ? -1 : 1;
  const sorted = [...r.items].sort(
    (a, b) =>
      dir * (metric(a) - metric(b)) ||
      dir * (other(a) - other(b)) ||
      (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0),
  );
  return {
    truncated: false,
    data: {
      sortBy: args.sortBy,
      direction: args.direction,
      itemCount: r.items.length,
      items: sorted.slice(0, args.limit).map((i, k) => ({
        rank: k + 1,
        name: name(i.nameAr, i.nameEn),
        category: name(i.categoryNameAr, i.categoryNameEn),
        quantity: i.qty,
        revenue: toAiMoney(i.total),
        share: bpToAiPercent(i.shareBp),
      })),
      totals: { quantity: r.totals.qty, revenue: toAiMoney(r.totals.total) },
    },
  };
};

const getCategorySales: Builder<'get_category_sales'> = async (c) => {
  const r = await salesByCategoryReport(c.tx, c.auth, query(c));
  return {
    truncated: r.categories.length > 30,
    data: {
      categories: r.categories.slice(0, 30).map((k) => ({
        name: name(k.nameAr, k.nameEn),
        itemCount: k.itemCount,
        quantity: k.qty,
        revenue: toAiMoney(k.total),
        share: bpToAiPercent(k.shareBp),
      })),
      totals: { quantity: r.totals.qty, revenue: toAiMoney(r.totals.total) },
    },
  };
};

const getSalesByTime: Builder<'get_sales_by_time'> = async (c, args) => {
  const rows = await salesByTimeRows(c.tx, c.scope, c.range, args.bucket, c.timezone);
  const size = args.bucket === 'hour' ? 24 : 7;
  const dayCounts = new Array<number>(7).fill(0);
  if (args.bucket === 'weekday')
    for (const d of enumerateBusinessDates(c.range.from, c.range.to))
      dayCounts[weekdayOf(d)] = (dayCounts[weekdayOf(d)] ?? 0) + 1;
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const buckets = Array.from({ length: size }, (_, key) => {
    const r = byKey.get(key);
    return {
      key,
      invoices: r?.invoices ?? 0,
      sales: toAiMoney(r?.sales ?? 0),
      daysInPeriod: args.bucket === 'weekday' ? (dayCounts[key] ?? 0) : null,
    };
  });
  let peak: DataOf<'get_sales_by_time'>['peak'] = null;
  for (const b of buckets)
    if (b.sales.halalas > 0 && (peak === null || b.sales.halalas > peak.sales.halalas))
      peak = { key: b.key, invoices: b.invoices, sales: b.sales };
  return {
    truncated: false,
    data: { bucket: args.bucket, basis: 'sales_before_refunds', buckets, peak },
  };
};

const getPaymentMethods: Builder<'get_payment_methods'> = async (c) => {
  const r = await paymentMethodsReport(c.tx, c.auth, query(c));
  return {
    truncated: false,
    data: {
      methods: r.methods.map((m) => ({
        method: m.method,
        count: m.count,
        amount: toAiMoney(m.amount),
        refundCount: m.refundCount,
        refunds: toAiMoney(m.refunds),
        net: toAiMoney(m.net),
        share: share(m.amount, r.totals.amount),
      })),
      totals: {
        count: r.totals.count,
        amount: toAiMoney(r.totals.amount),
        refunds: toAiMoney(r.totals.refunds),
        net: toAiMoney(r.totals.net),
      },
    },
  };
};

const getExpenses: Builder<'get_expenses'> = async (c) => {
  const e = await expensesByAccount(c.tx, c.scope, c.range);
  const totals = e.accounts.reduce(
    (t, a) => ({
      count: t.count + a.count,
      total: t.total + a.total,
      vat: t.vat + a.vat,
      net: t.net + a.net,
    }),
    { count: 0, total: 0, vat: 0, net: 0 },
  );
  return {
    truncated: e.accounts.length > 20,
    data: {
      accounts: e.accounts.slice(0, 20).map((a) => ({
        code: a.code,
        name: name(a.nameAr, a.nameEn),
        count: a.count,
        total: toAiMoney(a.total),
        vat: toAiMoney(a.vat),
        net: toAiMoney(a.net),
      })),
      totals: {
        count: totals.count,
        total: toAiMoney(totals.total),
        vat: toAiMoney(totals.vat),
        net: toAiMoney(totals.net),
      },
      byPaidFrom: { cash: toAiMoney(e.paidFrom.cash), bank: toAiMoney(e.paidFrom.bank) },
    },
  };
};

const getVatSummary: Builder<'get_vat_summary'> = async (c) => {
  const r = await vatReturnReport(c.tx, c.auth, query(c));
  const doc = (d: { count: number; amount: number; vat: number }) => ({
    count: d.count,
    amountExVat: toAiMoney(d.amount),
    vat: toAiMoney(d.vat),
  });
  return {
    truncated: false,
    data: {
      sales: doc(r.sales),
      creditNotes: doc(r.creditNotes),
      outputVat: toAiMoney(r.outputVat.vat),
      purchases: doc(r.purchases),
      netVatDue: toAiMoney(r.netVatDue),
      note: 'summary_not_a_filing',
    },
  };
};

const getProfitAndLoss: Builder<'get_profit_and_loss'> = async (c) => {
  const r: ProfitLossReport = await profitLossReport(c.tx, c.auth, query(c));
  const expenseRows = [...r.costOfSales, ...r.operatingExpenses, ...r.otherExpenses].sort(
    (a, b) => b.amount - a.amount || (a.code < b.code ? -1 : 1),
  );
  return {
    truncated: expenseRows.length > 15,
    data: {
      netRevenue: toAiMoney(r.netRevenue),
      totalCostOfSales: toAiMoney(r.totalCostOfSales),
      grossProfit: toAiMoney(r.grossProfit),
      totalOperatingExpenses: toAiMoney(r.totalOperatingExpenses),
      totalOtherExpenses: toAiMoney(r.totalOtherExpenses),
      netProfit: toAiMoney(r.netProfit),
      topExpenses: expenseRows.slice(0, 15).map((e) => ({
        code: e.code,
        name: name(e.nameAr, e.nameEn),
        amount: toAiMoney(e.amount),
      })),
      basis: 'books_excl_vat',
    },
  };
};

const getShiftVariances: Builder<'get_shift_variances'> = async (c) => {
  const v = await shiftVarianceRows(c.tx, c.scope, c.range);
  const largest = (x: typeof v.largestShortage) =>
    x
      ? {
          amount: toAiMoney(x.amount),
          businessDate: x.businessDate,
          branchCode: x.branchCode,
          deviceCode: x.deviceCode,
        }
      : null;
  return {
    truncated: false,
    data: {
      closedShifts: v.closed,
      balancedShifts: v.balanced,
      shortShifts: v.short,
      overShifts: v.over,
      totalShortage: toAiMoney(v.shortage),
      totalOverage: toAiMoney(v.overage),
      net: toAiMoney(v.net),
      largestShortage: largest(v.largestShortage),
      largestOverage: largest(v.largestOverage),
      byBranch: c.scope.branchId
        ? null
        : v.byBranch.map((b) => ({
            branchCode: b.branchCode,
            closedShifts: b.closed,
            shortage: toAiMoney(b.shortage),
            overage: toAiMoney(b.overage),
          })),
      note: 'no_staff_names',
    },
  };
};

const compareBranches: Builder<'compare_branches'> = async (c) => {
  const rows = await c.tx
    .select({
      id: branches.id,
      code: branches.code,
      nameAr: branches.nameAr,
      nameEn: branches.nameEn,
      isActive: branches.isActive,
    })
    .from(branches)
    .where(and(eq(branches.tenantId, c.auth.tenantId), isNull(branches.deletedAt)))
    .orderBy(asc(branches.code), asc(branches.id));
  const figures = [];
  for (const b of rows) {
    const agg = await salesAggregates(
      c.tx,
      { tenantId: c.auth.tenantId, branchId: b.id, branch: b },
      c.range,
    );
    const t = buildSalesSummary(c.range, agg).totals;
    figures.push({ b, t });
  }
  const totalNet = figures.reduce((n, f) => n + f.t.netSales, 0);
  const totalInvoices = figures.reduce((n, f) => n + f.t.invoiceCount, 0);
  figures.sort((x, y) => y.t.netSales - x.t.netSales || (x.b.code < y.b.code ? -1 : 1));
  return {
    truncated: false,
    data: {
      branches: figures.map(({ b, t }) => ({
        code: b.code,
        name: name(b.nameAr, b.nameEn),
        isActive: b.isActive,
        invoices: t.invoiceCount,
        netSales: toAiMoney(t.netSales),
        averageTicket: toAiMoney(t.invoiceCount > 0 ? roundHalfUpDiv(t.sales, t.invoiceCount) : 0),
        refunds: toAiMoney(t.refunds),
        share: share(t.netSales, totalNet),
      })),
      totals: { invoices: totalInvoices, netSales: toAiMoney(totalNet) },
    },
  };
};

export const BUILDERS = {
  get_sales_summary: getSalesSummary,
  get_item_sales: getItemSales,
  get_category_sales: getCategorySales,
  get_sales_by_time: getSalesByTime,
  get_payment_methods: getPaymentMethods,
  get_expenses: getExpenses,
  get_vat_summary: getVatSummary,
  get_profit_and_loss: getProfitAndLoss,
  get_shift_variances: getShiftVariances,
  compare_branches: compareBranches,
} satisfies { [N in AiToolName]: Builder<N> };
