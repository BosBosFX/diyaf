import type { TFunction } from 'i18next';
import type {
  JournalReport,
  PaymentMethodsReport,
  ProfitLossReport,
  ReportKind,
  ReportResponse,
  SalesByCategoryReport,
  SalesByItemReport,
  SalesSummaryReport,
  TrialBalanceReport,
  VatReturnReport,
  PnlRow,
} from '@diyaf/shared';
import {
  date,
  int,
  money,
  pct,
  text,
  type Cell,
  type Column,
  type ReportModel,
  type Row,
  type Section,
} from './model';

/*
 * Column definitions and row builders for the eight reports. Pure functions of (DTO, language):
 * the table, the A4 print and the CSV all consume the model they return. No money math here:
 * every figure is a field of the server DTO (shared builders), only picked, ordered and labelled.
 */

export interface ModelCtx {
  t: TFunction;
  lang: string;
  /** Trial-balance rows link to the journal (owner/admin only, decision #110). */
  linkJournal: boolean;
}

const pick = (lang: string, x: { nameAr: string; nameEn: string }) =>
  lang === 'ar' ? x.nameAr : x.nameEn;

/** Columns whose values must stay on one line (P2-20): dates, codes, references, sources. */
const NOWRAP_KEYS: ReadonlySet<string> = new Set([
  'date',
  'branch',
  'source',
  'ref',
  'accountCode',
  'method',
  'type',
]);

function cols(
  t: TFunction,
  spec: readonly string[],
  numericFrom: number,
  extra: Partial<Record<string, Partial<Column>>> = {},
): Column[] {
  return spec.map((key, i) => ({
    key,
    label: t(`reports.cols.${key}`),
    numeric: i >= numericFrom,
    nowrap: i >= numericFrom || NOWRAP_KEYS.has(key),
    ...extra[key],
  }));
}

const row = (cells: Cell[], extra: Partial<Row> = {}): Row => ({ cells, ...extra });

function salesSummary(r: SalesSummaryReport, { t }: ModelCtx): ReportModel {
  const figures = (x: SalesSummaryReport['totals']): Cell[] => [
    int(x.invoiceCount),
    money(x.gross),
    money(x.discounts),
    money(x.sales),
    int(x.refundCount),
    money(x.refunds),
    money(x.netSales),
    money(x.vat),
    money(x.netExVat),
    money(x.averageTicket),
  ];
  const section: Section = {
    columns: cols(
      t,
      [
        'date',
        'invoiceCount',
        'gross',
        'discounts',
        'sales',
        'refundCount',
        'refunds',
        'netSales',
        'vat',
        'netExVat',
        'averageTicket',
      ],
      1,
    ),
    rows: [
      ...r.days.map((d) =>
        row([date(d.businessDate), ...figures(d)], {
          muted: d.invoiceCount === 0 && d.refundCount === 0,
        }),
      ),
      row([text(t('reports.total')), ...figures(r.totals)], { strong: true }),
    ],
  };
  return {
    kind: 'sales-summary',
    sections: [section],
    empty: r.totals.invoiceCount === 0 && r.totals.refundCount === 0,
  };
}

function lineFigures(x: {
  soldQty: number;
  refundedQty: number;
  qty: number;
  gross: number;
  discounts: number;
  total: number;
  vat: number;
  net: number;
  shareBp?: number;
}): Cell[] {
  return [
    int(x.soldQty),
    int(x.refundedQty),
    int(x.qty),
    money(x.gross),
    money(x.discounts),
    money(x.total),
    money(x.vat),
    money(x.net),
    ...(x.shareBp === undefined ? [] : [pct(x.shareBp)]),
  ];
}

function salesByItem(r: SalesByItemReport, { t, lang }: ModelCtx): ReportModel {
  const totals = r.totals;
  const section: Section = {
    columns: cols(
      t,
      [
        'item',
        'category',
        'soldQty',
        'refundedQty',
        'qty',
        'gross',
        'discounts',
        'total',
        'vat',
        'net',
        'share',
      ],
      2,
    ),
    rows: [
      ...r.items.map((i) =>
        row([
          text(pick(lang, i)),
          text(pick(lang, { nameAr: i.categoryNameAr, nameEn: i.categoryNameEn })),
          ...lineFigures(i),
        ]),
      ),
      row(
        [
          text(t('reports.total')),
          text(''),
          int(r.items.reduce((s, i) => s + i.soldQty, 0)),
          int(r.items.reduce((s, i) => s + i.refundedQty, 0)),
          int(totals.qty),
          money(totals.gross),
          money(totals.discounts),
          money(totals.total),
          money(totals.vat),
          money(totals.net),
          text(''),
        ],
        { strong: true },
      ),
    ],
  };
  return { kind: 'sales-by-item', sections: [section], empty: r.items.length === 0 };
}

function salesByCategory(r: SalesByCategoryReport, { t, lang }: ModelCtx): ReportModel {
  const totals = r.totals;
  const section: Section = {
    columns: cols(
      t,
      [
        'category',
        'itemCount',
        'soldQty',
        'refundedQty',
        'qty',
        'gross',
        'discounts',
        'total',
        'vat',
        'net',
        'share',
      ],
      1,
    ),
    rows: [
      ...r.categories.map((c) => row([text(pick(lang, c)), int(c.itemCount), ...lineFigures(c)])),
      row(
        [
          text(t('reports.total')),
          text(''),
          int(r.categories.reduce((s, c) => s + c.soldQty, 0)),
          int(r.categories.reduce((s, c) => s + c.refundedQty, 0)),
          int(totals.qty),
          money(totals.gross),
          money(totals.discounts),
          money(totals.total),
          money(totals.vat),
          money(totals.net),
          text(''),
        ],
        { strong: true },
      ),
    ],
  };
  return { kind: 'sales-by-category', sections: [section], empty: r.categories.length === 0 };
}

function paymentMethods(r: PaymentMethodsReport, { t }: ModelCtx): ReportModel {
  const fig = (x: PaymentMethodsReport['totals']): Cell[] => [
    int(x.count),
    money(x.amount),
    int(x.refundCount),
    money(x.refunds),
    money(x.net),
  ];
  const section: Section = {
    columns: cols(t, ['method', 'count', 'amount', 'refundCount', 'refunds', 'net'], 1),
    rows: [
      ...r.methods.map((m) => row([text(t(`pos.pay.${m.method}`)), ...fig(m)])),
      row([text(t('reports.total')), ...fig(r.totals)], { strong: true }),
    ],
  };
  return {
    kind: 'payment-methods',
    sections: [section],
    empty: r.totals.count === 0 && r.totals.refundCount === 0,
  };
}

function vatReturn(r: VatReturnReport, { t }: ModelCtx): ReportModel {
  const columns = cols(t, ['label', 'amount', 'vat'], 1);
  const lbl = (key: string, count?: number) =>
    text(count === undefined ? t(`reports.vat.${key}`) : t(`reports.vat.${key}`, { count }));
  const blank = text('');
  const credit = r.netVatDue < 0;
  const sections: Section[] = [
    {
      title: t('reports.vat.outputSection'),
      columns,
      rows: [
        row([lbl('sales', r.sales.count), money(r.sales.amount), money(r.sales.vat)]),
        row([
          lbl('creditNotes', r.creditNotes.count),
          money(-r.creditNotes.amount),
          money(-r.creditNotes.vat),
        ]),
        row([lbl('outputVat'), money(r.outputVat.amount), money(r.outputVat.vat)], {
          strong: true,
        }),
      ],
    },
    {
      title: t('reports.vat.inputSection'),
      columns,
      rows: [
        row([
          lbl('purchases', r.purchases.count),
          money(r.purchases.amount),
          money(r.purchases.vat),
        ]),
        row([
          lbl('nonVatPurchases', r.nonVatPurchases.count),
          money(r.nonVatPurchases.amount),
          blank,
        ]),
      ],
    },
    {
      // A negative balance is a credit that carries forward unless a refund is claimed, so it is
      // not worded as "due" or "refundable" (accounting specialist, P2-18).
      title: t(credit ? 'reports.vat.balanceSection' : 'reports.vat.dueSection'),
      columns,
      rows: [
        row([lbl(credit ? 'netVatCredit' : 'netVatDue'), blank, money(r.netVatDue, credit)], {
          strong: true,
          badge: credit ? t('reports.vat.inYourFavour') : undefined,
        }),
      ],
    },
  ];
  const n = r.sales.count + r.creditNotes.count + r.purchases.count + r.nonVatPurchases.count;
  return { kind: 'vat-return', sections, empty: n === 0 };
}

function journal(r: JournalReport, { t, lang }: ModelCtx): ReportModel {
  const rows: Row[] = r.items.flatMap((e) =>
    e.lines.map((l) =>
      row(
        [
          date(e.entryDate),
          text(e.branchCode),
          text(t(`reports.sourceTypes.${e.sourceType}`)),
          text(e.sourceRef ?? ''),
          text(l.accountCode),
          text(pick(lang, { nameAr: l.accountNameAr, nameEn: l.accountNameEn })),
          money(l.debit),
          money(l.credit),
          text(l.memo ?? e.memo ?? ''),
        ],
        { group: e.id },
      ),
    ),
  );
  rows.push(
    row(
      [
        text(t('reports.journalTotal', { count: r.totals.entryCount })),
        text(''),
        text(''),
        text(''),
        text(''),
        text(''),
        money(r.totals.debit),
        money(r.totals.credit),
        text(''),
      ],
      { strong: true },
    ),
  );
  const section: Section = {
    columns: cols(
      t,
      ['date', 'branch', 'source', 'ref', 'accountCode', 'account', 'debit', 'credit', 'memo'],
      6,
      {
        date: { entryLevel: true },
        branch: { entryLevel: true },
        source: { entryLevel: true },
        ref: { entryLevel: true },
        memo: { numeric: false },
      },
    ),
    rows,
  };
  return { kind: 'journal', sections: [section], empty: r.totals.entryCount === 0 };
}

function trialBalance(r: TrialBalanceReport, { t, lang, linkJournal }: ModelCtx): ReportModel {
  const section: Section = {
    columns: cols(
      t,
      [
        'accountCode',
        'account',
        'type',
        'opening',
        'debit',
        'credit',
        'closingDebit',
        'closingCredit',
      ],
      3,
      { accountCode: { link: true }, account: { link: true } },
    ),
    rows: [
      ...r.rows.map((a) =>
        row(
          [
            text(a.code),
            text(pick(lang, a)),
            text(t(`reports.accountTypes.${a.type}`)),
            money(a.openingBalance),
            money(a.debit),
            money(a.credit),
            money(a.closingDebit),
            money(a.closingCredit),
          ],
          {
            href: linkJournal
              ? `/admin/reports/journal?${new URLSearchParams({
                  from: r.header.from,
                  to: r.header.to,
                  accountId: a.accountId,
                  ...(r.header.branchId ? { branchId: r.header.branchId } : {}),
                }).toString()}`
              : undefined,
          },
        ),
      ),
      row(
        [
          text(t('reports.total')),
          text(''),
          text(''),
          text(''),
          money(r.totals.debit),
          money(r.totals.credit),
          money(r.totals.closingDebit),
          money(r.totals.closingCredit),
        ],
        { strong: true },
      ),
    ],
  };
  return { kind: 'trial-balance', sections: [section], empty: r.rows.length === 0 };
}

function profitLoss(r: ProfitLossReport, { t, lang }: ModelCtx): ReportModel {
  const columns = cols(t, ['label', 'amount'], 1);
  const accounts = (rows: PnlRow[]): Row[] =>
    rows.map((a) => row([text(`${a.code} ${pick(lang, a)}`), money(a.amount)]));
  const total = (key: string, v: number): Row =>
    row([text(t(`reports.pnl.${key}`)), money(v)], { strong: true });
  // Negative profit is a loss: own label, magnitude in the danger colour (P2-18).
  const result = (profitKey: string, lossKey: string, v: number): Row =>
    v < 0
      ? row([text(t(`reports.pnl.${lossKey}`)), money(v, true)], { strong: true, tone: 'danger' })
      : total(profitKey, v);
  const sections: Section[] = [
    {
      title: t('reports.pnl.revenue'),
      columns,
      rows: [...accounts(r.revenue), total('netRevenue', r.netRevenue)],
    },
    {
      title: t('reports.pnl.costOfSales'),
      columns,
      rows: [...accounts(r.costOfSales), total('totalCostOfSales', r.totalCostOfSales)],
    },
    {
      title: t(
        r.grossProfit < 0 ? 'reports.pnl.grossLossSection' : 'reports.pnl.grossProfitSection',
      ),
      columns,
      rows: [result('grossProfit', 'grossLoss', r.grossProfit)],
    },
    {
      title: t('reports.pnl.operatingExpenses'),
      columns,
      rows: [
        ...accounts(r.operatingExpenses),
        total('totalOperatingExpenses', r.totalOperatingExpenses),
      ],
    },
    {
      title: t('reports.pnl.otherExpenses'),
      columns,
      rows: [...accounts(r.otherExpenses), total('totalOtherExpenses', r.totalOtherExpenses)],
    },
    {
      title: t(r.netProfit < 0 ? 'reports.pnl.netLossSection' : 'reports.pnl.netProfitSection'),
      columns,
      rows: [result('netProfit', 'netLoss', r.netProfit)],
    },
  ];
  const any =
    [...r.revenue, ...r.costOfSales, ...r.operatingExpenses, ...r.otherExpenses].some(
      (a) => a.amount !== 0,
    ) || r.netProfit !== 0;
  return { kind: 'profit-loss', sections, empty: !any };
}

export function buildReportModel<K extends ReportKind>(
  kind: K,
  data: ReportResponse<K>,
  ctx: ModelCtx,
): ReportModel {
  const d = data as unknown;
  switch (kind) {
    case 'sales-summary':
      return salesSummary(d as SalesSummaryReport, ctx);
    case 'sales-by-item':
      return salesByItem(d as SalesByItemReport, ctx);
    case 'sales-by-category':
      return salesByCategory(d as SalesByCategoryReport, ctx);
    case 'payment-methods':
      return paymentMethods(d as PaymentMethodsReport, ctx);
    case 'vat-return':
      return vatReturn(d as VatReturnReport, ctx);
    case 'journal':
      return journal(d as JournalReport, ctx);
    case 'trial-balance':
      return trialBalance(d as TrialBalanceReport, ctx);
    default:
      return profitLoss(d as ProfitLossReport, ctx);
  }
}
