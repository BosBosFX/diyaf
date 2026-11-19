import { PAYMENT_METHODS, type AccountType, type PaymentMethod } from '../constants';
import { PNL_SECTION_HEADER_KEYS } from '../posting/chart-of-accounts';
import { mulDivRoundHalfUp, roundHalfUpDiv, type Halalas } from '../money';
import { businessDateDayNumber } from '../schemas/common';
import type {
  PaymentMethodsReport,
  PnlRow,
  ProfitLossReport,
  SalesByCategoryReport,
  SalesByCategoryRow,
  SalesByItemReport,
  SalesByItemRow,
  SalesSummaryDay,
  SalesSummaryReport,
  TrialBalanceReport,
  TrialBalanceRow,
  VatReturnReport,
} from '../schemas/reports';

/*
 * Report assembly math (M4.0 contract; M4.1 accounting-zatca-specialist implements the stubs).
 * ARCHITECTURE §13.3. The server runs the SQL aggregates below (sums only, no rounding) and passes
 * them in; these pure functions produce the report BODY (everything except `header`). Same code
 * for the dashboard. Integers only; the only rounding is roundHalfUpDiv for averageTicket and
 * shareBp. Rows the builder receives may come in any order; output order is documented per DTO.
 * Every builder throws RangeError on a non-safe-integer or negative aggregate.
 * Duplicate aggregate rows (same itemId, same method+kind, same accountId) are SUMMED, so the
 * server may pass un-merged GROUP BY output; a duplicate DAY in the sales-summary rows throws
 * RangeError (a day is a single bucket, so a duplicate means a broken query). shareBp is clamped
 * to 10000 (see shareBp below).
 */

// ───────────────────────────── dates ─────────────────────────────

/** Every 'YYYY-MM-DD' from..to inclusive, ascending. from > to → []. Invalid date → RangeError. */
export function enumerateBusinessDates(from: string, to: string): string[] {
  const a = dayNumber(from, 'from');
  const b = dayNumber(to, 'to');
  const out: string[] = [];
  for (let d = a; d <= b; d++) out.push(dateOfDayNumber(d));
  return out;
}

/** The date `days` days after (negative: before) `date`, 'YYYY-MM-DD' (UTC arithmetic). */
export function addDaysToBusinessDate(date: string, days: number): string {
  if (!Number.isSafeInteger(days)) throw new RangeError(`days must be a safe integer, got ${days}`);
  return dateOfDayNumber(dayNumber(date, 'date') + days);
}

// ───────────────────────────── internal helpers ─────────────────────────────

function dayNumber(date: string, label: string): number {
  const n = businessDateDayNumber(date);
  if (Number.isNaN(n))
    throw new RangeError(`${label} is not a real YYYY-MM-DD date: ${String(date)}`);
  return n;
}

/** Day number (days since 1970-01-01) → 'YYYY-MM-DD' (UTC; years 0000..9999 only). */
function dateOfDayNumber(n: number): string {
  const d = new Date(n * 86_400_000);
  const y = d.getUTCFullYear();
  if (!Number.isFinite(y) || y < 0 || y > 9999)
    throw new RangeError(`date out of range (day ${n})`);
  const p = (v: number, w: number) => String(v).padStart(w, '0');
  return `${p(y, 4)}-${p(d.getUTCMonth() + 1, 2)}-${p(d.getUTCDate(), 2)}`;
}

/** An aggregate count or sum: safe, non-negative integer. */
function agg(v: unknown, label: string): number {
  if (!Number.isSafeInteger(v) || (v as number) < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer, got ${String(v)}`);
  }
  return v as number;
}

/** a + b, a − b with a safe-integer guard on the result. */
function add(a: number, b: number, label = 'sum'): number {
  const r = a + b;
  if (!Number.isSafeInteger(r)) throw new RangeError(`${label} exceeds the safe integer range`);
  return r;
}
function sub(a: number, b: number, label = 'difference'): number {
  return add(a, -b, label);
}

/** Plain code-unit comparison (deterministic, locale-independent). */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Share of `part` in `whole` in basis points: roundHalfUpDiv(part × 10000, whole) when both > 0,
 * else 0. Clamped to 10000 (an item can exceed the whole when other rows are net negative, i.e.
 * refunds of earlier sales; the DTO caps shareBp at 10000).
 */
function shareBp(part: number, whole: number): number {
  if (part <= 0 || whole <= 0) return 0;
  return Math.min(10_000, mulDivRoundHalfUp(part, 10_000, whole));
}

// ───────────────────────────── sales-summary ─────────────────────────────

/**
 * One row per (business_date) with documents, from:
 *   invoices WHERE tenant, [branch], business_date BETWEEN from AND to, GROUP BY business_date, type.
 * Simplified → invoiceCount/gross/discounts/total/vat/net; credit_note → refund*.
 */
export type DailySalesAggregate = {
  businessDate: string;
  invoiceCount: number;
  grossTotal: Halalas;
  discountTotal: Halalas;
  total: Halalas;
  vatTotal: Halalas;
  netTotal: Halalas;
  creditNoteCount: number;
  refundTotal: Halalas;
  refundVat: Halalas;
  refundNet: Halalas;
};

/** Zero-fills every date of from..to; dates outside the range or duplicated → RangeError. */
export function buildSalesSummary(
  range: { from: string; to: string },
  rows: readonly DailySalesAggregate[],
): Omit<SalesSummaryReport, 'header'> {
  const dates = enumerateBusinessDates(range.from, range.to);
  const byDate = new Map<string, DailySalesAggregate>();
  for (const r of rows) {
    const d = r.businessDate;
    if (Number.isNaN(businessDateDayNumber(d)) || d < range.from || d > range.to) {
      throw new RangeError(`sales row dated ${String(d)} is outside ${range.from}..${range.to}`);
    }
    if (byDate.has(d)) throw new RangeError(`duplicate sales row for ${d}`);
    byDate.set(d, r);
  }
  const totals = emptySalesFigures();
  const days: SalesSummaryDay[] = dates.map((businessDate) => {
    const r = byDate.get(businessDate);
    const f = r ? salesFigures(r) : emptySalesFigures();
    for (const k of SUMMED_SALES_FIELDS) totals[k] = add(totals[k], f[k], `totals.${k}`);
    return { businessDate, ...f };
  });
  totals.averageTicket = averageTicket(totals.sales, totals.invoiceCount);
  return { days, totals };
}

type SalesFigures = Omit<SalesSummaryDay, 'businessDate'>;
const SUMMED_SALES_FIELDS = [
  'invoiceCount',
  'gross',
  'discounts',
  'sales',
  'refundCount',
  'refunds',
  'netSales',
  'vat',
  'netExVat',
] as const satisfies readonly (keyof SalesFigures)[];

function emptySalesFigures(): SalesFigures {
  return {
    invoiceCount: 0,
    gross: 0,
    discounts: 0,
    sales: 0,
    refundCount: 0,
    refunds: 0,
    netSales: 0,
    vat: 0,
    netExVat: 0,
    averageTicket: 0,
  };
}

function averageTicket(sales: number, count: number): number {
  return count > 0 ? roundHalfUpDiv(sales, count) : 0;
}

function salesFigures(r: DailySalesAggregate): SalesFigures {
  const at = `sales row ${r.businessDate}`;
  const invoiceCount = agg(r.invoiceCount, `${at}.invoiceCount`);
  const sales = agg(r.total, `${at}.total`);
  const refunds = agg(r.refundTotal, `${at}.refundTotal`);
  return {
    invoiceCount,
    gross: agg(r.grossTotal, `${at}.grossTotal`),
    discounts: agg(r.discountTotal, `${at}.discountTotal`),
    sales,
    refundCount: agg(r.creditNoteCount, `${at}.creditNoteCount`),
    refunds,
    netSales: sub(sales, refunds),
    vat: sub(agg(r.vatTotal, `${at}.vatTotal`), agg(r.refundVat, `${at}.refundVat`)),
    netExVat: sub(agg(r.netTotal, `${at}.netTotal`), agg(r.refundNet, `${at}.refundNet`)),
    averageTicket: averageTicket(sales, invoiceCount),
  };
}

// ───────────────────────────── sales-by-item / category ─────────────────────────────

/** Σ over order_lines (live) of one item, for one side (sold or refunded). */
export type LineSums = {
  qty: number;
  gross: Halalas;
  /** Σ (lineDiscount + orderDiscountShare). */
  discounts: Halalas;
  total: Halalas;
  vat: Halalas;
  net: Halalas;
};

/**
 * One row per item_id, from order_lines (deleted_at IS NULL) joined to invoices on order_id:
 *   sold     = lines of orders whose SIMPLIFIED invoice is dated in range;
 *   refunded = lines of orders whose CREDIT NOTE is dated in range.
 * Names from items/categories (current, soft-deleted included). Either side may be all-zero.
 */
export type ItemSalesAggregate = {
  itemId: string;
  nameAr: string;
  nameEn: string;
  categoryId: string;
  categoryNameAr: string;
  categoryNameEn: string;
  sold: LineSums;
  refunded: LineSums;
};

export function buildSalesByItem(
  rows: readonly ItemSalesAggregate[],
): Omit<SalesByItemReport, 'header'> {
  const items = mergeItems(rows);
  const figures = items.map((r) => ({ r, f: lineFiguresOf(r.sold, r.refunded) }));
  const totals = sumLineTotals(figures.map((x) => x.f));
  const out: SalesByItemRow[] = figures.map(({ r, f }) => ({
    itemId: r.itemId,
    nameAr: r.nameAr,
    nameEn: r.nameEn,
    categoryId: r.categoryId,
    categoryNameAr: r.categoryNameAr,
    categoryNameEn: r.categoryNameEn,
    ...f,
    shareBp: shareBp(f.total, totals.total),
  }));
  out.sort((a, b) => b.total - a.total || b.qty - a.qty || cmpStr(a.itemId, b.itemId));
  return { items: out, totals };
}

type LineFigures = Omit<SalesByItemRow, keyof ItemNames | 'shareBp'>;
type ItemNames = Pick<
  ItemSalesAggregate,
  'itemId' | 'nameAr' | 'nameEn' | 'categoryId' | 'categoryNameAr' | 'categoryNameEn'
>;
type LineTotals = SalesByItemReport['totals'];
const LINE_SUM_FIELDS = ['qty', 'gross', 'discounts', 'total', 'vat', 'net'] as const;

function checkLineSums(s: LineSums, at: string): LineSums {
  const out = { ...s };
  for (const k of LINE_SUM_FIELDS) out[k] = agg(s[k], `${at}.${k}`);
  return out;
}

function isZeroSide(s: LineSums): boolean {
  return LINE_SUM_FIELDS.every((k) => s[k] === 0);
}

/**
 * Validates the item aggregates, sums duplicate itemIds (names from the first row) and drops items
 * with nothing on either side ("items with no line in range are absent").
 */
function mergeItems(rows: readonly ItemSalesAggregate[]): ItemSalesAggregate[] {
  const byId = new Map<string, ItemSalesAggregate>();
  for (const r of rows) {
    const sold = checkLineSums(r.sold, `item ${r.itemId}.sold`);
    const refunded = checkLineSums(r.refunded, `item ${r.itemId}.refunded`);
    const prev = byId.get(r.itemId);
    if (!prev) {
      byId.set(r.itemId, { ...r, sold, refunded });
      continue;
    }
    for (const k of LINE_SUM_FIELDS) {
      prev.sold[k] = add(prev.sold[k], sold[k], `item ${r.itemId}.sold.${k}`);
      prev.refunded[k] = add(prev.refunded[k], refunded[k], `item ${r.itemId}.refunded.${k}`);
    }
  }
  return [...byId.values()].filter((r) => !(isZeroSide(r.sold) && isZeroSide(r.refunded)));
}

function lineFiguresOf(sold: LineSums, refunded: LineSums): LineFigures {
  return {
    soldQty: sold.qty,
    refundedQty: refunded.qty,
    qty: sub(sold.qty, refunded.qty),
    gross: sub(sold.gross, refunded.gross),
    discounts: sub(sold.discounts, refunded.discounts),
    total: sub(sold.total, refunded.total),
    vat: sub(sold.vat, refunded.vat),
    net: sub(sold.net, refunded.net),
  };
}

function sumLineTotals(rows: readonly LineFigures[]): LineTotals {
  const t: LineTotals = { qty: 0, gross: 0, discounts: 0, total: 0, vat: 0, net: 0 };
  for (const r of rows) for (const k of LINE_SUM_FIELDS) t[k] = add(t[k], r[k], `totals.${k}`);
  return t;
}

/** Groups the same item aggregates by categoryId (itemCount = distinct items). */
export function buildSalesByCategory(
  rows: readonly ItemSalesAggregate[],
): Omit<SalesByCategoryReport, 'header'> {
  type Acc = {
    names: { nameAr: string; nameEn: string };
    items: number;
    sold: LineSums;
    refunded: LineSums;
  };
  const zero = (): LineSums => ({ qty: 0, gross: 0, discounts: 0, total: 0, vat: 0, net: 0 });
  const byCat = new Map<string, Acc>();
  for (const r of mergeItems(rows)) {
    let c = byCat.get(r.categoryId);
    if (!c) {
      c = {
        names: { nameAr: r.categoryNameAr, nameEn: r.categoryNameEn },
        items: 0,
        sold: zero(),
        refunded: zero(),
      };
      byCat.set(r.categoryId, c);
    }
    c.items += 1;
    for (const k of LINE_SUM_FIELDS) {
      c.sold[k] = add(c.sold[k], r.sold[k], `category ${r.categoryId}.sold.${k}`);
      c.refunded[k] = add(c.refunded[k], r.refunded[k], `category ${r.categoryId}.refunded.${k}`);
    }
  }
  const figures = [...byCat].map(([categoryId, c]) => ({
    categoryId,
    c,
    f: lineFiguresOf(c.sold, c.refunded),
  }));
  const totals = sumLineTotals(figures.map((x) => x.f));
  const categories: SalesByCategoryRow[] = figures.map(({ categoryId, c, f }) => ({
    categoryId,
    ...c.names,
    itemCount: c.items,
    ...f,
    shareBp: shareBp(f.total, totals.total),
  }));
  categories.sort(
    (a, b) => b.total - a.total || b.qty - a.qty || cmpStr(a.categoryId, b.categoryId),
  );
  return { categories, totals };
}

// ───────────────────────────── payment-methods ─────────────────────────────

/** payments (live) WHERE tenant, [branch], business_date in range GROUP BY method, kind. */
export type PaymentAggregate = {
  method: PaymentMethod;
  kind: 'payment' | 'refund';
  count: number;
  amount: Halalas;
};

export function buildPaymentMethods(
  rows: readonly PaymentAggregate[],
): Omit<PaymentMethodsReport, 'header'> {
  type Figures = PaymentMethodsReport['totals'];
  const empty = (): Figures => ({ count: 0, amount: 0, refundCount: 0, refunds: 0, net: 0 });
  const byMethod = new Map<string, Figures>(PAYMENT_METHODS.map((m) => [m, empty()]));
  for (const r of rows) {
    const f = byMethod.get(r.method);
    if (!f) throw new RangeError(`unknown payment method '${String(r.method)}'`);
    const at = `payments ${r.method}/${r.kind}`;
    const count = agg(r.count, `${at}.count`);
    const amount = agg(r.amount, `${at}.amount`);
    if (r.kind === 'payment') {
      f.count = add(f.count, count, `${at}.count`);
      f.amount = add(f.amount, amount, `${at}.amount`);
    } else if (r.kind === 'refund') {
      f.refundCount = add(f.refundCount, count, `${at}.count`);
      f.refunds = add(f.refunds, amount, `${at}.amount`);
    } else {
      throw new RangeError(`unknown payment kind '${String(r.kind)}'`);
    }
  }
  const totals = empty();
  const methods = PAYMENT_METHODS.map((method) => {
    const f = byMethod.get(method) ?? empty();
    f.net = sub(f.amount, f.refunds);
    for (const k of ['count', 'amount', 'refundCount', 'refunds', 'net'] as const) {
      totals[k] = add(totals[k], f[k], `totals.${k}`);
    }
    return { method, ...f };
  });
  return { methods, totals };
}

// ───────────────────────────── vat-return ─────────────────────────────

export type VatReturnAggregate = {
  /** Simplified invoices dated in range: count, Σ netTotal, Σ vatTotal. */
  sales: { count: number; net: Halalas; vat: Halalas };
  /** Credit notes dated in range: same sums. */
  creditNotes: { count: number; net: Halalas; vat: Halalas };
  /** Live expenses with vat_amount > 0 dated in range: count, Σ net_amount, Σ vat_amount. */
  purchases: { count: number; net: Halalas; vat: Halalas };
  /** Live expenses with vat_amount = 0 dated in range: count, Σ total. */
  nonVatPurchases: { count: number; total: Halalas };
};

export function buildVatReturn(input: VatReturnAggregate): Omit<VatReturnReport, 'header'> {
  const doc = (d: { count: number; net: Halalas; vat: Halalas }, at: string) => ({
    count: agg(d.count, `${at}.count`),
    amount: agg(d.net, `${at}.net`),
    vat: agg(d.vat, `${at}.vat`),
  });
  const sales = doc(input.sales, 'sales');
  const creditNotes = doc(input.creditNotes, 'creditNotes');
  const purchases = doc(input.purchases, 'purchases');
  const nonVatPurchases = {
    count: agg(input.nonVatPurchases.count, 'nonVatPurchases.count'),
    amount: agg(input.nonVatPurchases.total, 'nonVatPurchases.total'),
  };
  const outputVat = {
    amount: sub(sales.amount, creditNotes.amount),
    vat: sub(sales.vat, creditNotes.vat),
  };
  return {
    sales,
    creditNotes,
    outputVat,
    purchases,
    nonVatPurchases,
    netVatDue: sub(outputVat.vat, purchases.vat),
  };
}

// ───────────────────────────── journal-based ─────────────────────────────

/** Live accounts of the tenant (headers included: P&L sections walk parentId). */
export type ReportAccount = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  type: AccountType;
  parentId: string | null;
  systemKey: string | null;
  isPostable: boolean;
};

/**
 * Per account, from journal_lines ⨝ journal_entries (tenant, [entries.branch_id]):
 *   opening* = Σ of lines whose entry_date < from; debit/credit = Σ of lines with entry_date in range.
 * Accounts without lines may be omitted.
 */
export type AccountMovement = {
  accountId: string;
  openingDebit: Halalas;
  openingCredit: Halalas;
  debit: Halalas;
  credit: Halalas;
};

/** A movement whose accountId is not in `accounts` → RangeError. */
export function buildTrialBalance(
  accounts: readonly ReportAccount[],
  movements: readonly AccountMovement[],
): Omit<TrialBalanceReport, 'header'> {
  const byId = accountIndex(accounts);
  const merged = mergeMovements(byId, movements);
  const rows: TrialBalanceRow[] = [];
  const totals = { debit: 0, credit: 0, closingDebit: 0, closingCredit: 0 };
  for (const [accountId, m] of merged) {
    const a = byId.get(accountId) as ReportAccount;
    const openingBalance = sub(m.openingDebit, m.openingCredit, `opening ${a.code}`);
    // A non-postable (header) account with lines is a data error the posting rules never create;
    // it is still listed so the trial balance shows the ledger as it is and stays balanced.
    if (openingBalance === 0 && m.debit === 0 && m.credit === 0) continue;
    const closingBalance = sub(add(openingBalance, m.debit), m.credit, `closing ${a.code}`);
    const row: TrialBalanceRow = {
      accountId,
      code: a.code,
      nameAr: a.nameAr,
      nameEn: a.nameEn,
      type: a.type,
      openingBalance,
      debit: m.debit,
      credit: m.credit,
      closingBalance,
      closingDebit: Math.max(closingBalance, 0),
      closingCredit: Math.max(-closingBalance, 0),
    };
    rows.push(row);
    totals.debit = add(totals.debit, row.debit, 'totals.debit');
    totals.credit = add(totals.credit, row.credit, 'totals.credit');
    totals.closingDebit = add(totals.closingDebit, row.closingDebit, 'totals.closingDebit');
    totals.closingCredit = add(totals.closingCredit, row.closingCredit, 'totals.closingCredit');
  }
  rows.sort(byCode);
  const balanced = totals.debit === totals.credit && totals.closingDebit === totals.closingCredit;
  return { rows, totals, balanced };
}

function byCode(a: { code: string; accountId: string }, b: { code: string; accountId: string }) {
  return cmpStr(a.code, b.code) || cmpStr(a.accountId, b.accountId);
}

function accountIndex(accounts: readonly ReportAccount[]): Map<string, ReportAccount> {
  const byId = new Map<string, ReportAccount>();
  for (const a of accounts) {
    if (byId.has(a.id)) throw new RangeError(`duplicate account ${a.id}`);
    byId.set(a.id, a);
  }
  return byId;
}

type Movement = Omit<AccountMovement, 'accountId'>;
const MOVEMENT_FIELDS = ['openingDebit', 'openingCredit', 'debit', 'credit'] as const;

/** Validates movements, rejects unknown accounts and sums duplicate accountIds (insertion order). */
function mergeMovements(
  byId: ReadonlyMap<string, ReportAccount>,
  movements: readonly AccountMovement[],
): Map<string, Movement> {
  const out = new Map<string, Movement>();
  for (const m of movements) {
    if (!byId.has(m.accountId)) throw new RangeError(`movement for unknown account ${m.accountId}`);
    const prev = out.get(m.accountId) ?? { openingDebit: 0, openingCredit: 0, debit: 0, credit: 0 };
    for (const k of MOVEMENT_FIELDS) {
      prev[k] = add(
        prev[k],
        agg(m[k], `movement ${m.accountId}.${k}`),
        `movement ${m.accountId}.${k}`,
      );
    }
    out.set(m.accountId, prev);
  }
  return out;
}

/** Uses only the period debit/credit (opening* ignored). Asset/liability/equity rows ignored. */
export function buildProfitLoss(
  accounts: readonly ReportAccount[],
  movements: readonly AccountMovement[],
): Omit<ProfitLossReport, 'header'> {
  const byId = accountIndex(accounts);
  const merged = mergeMovements(byId, movements);
  const revenue: PnlRow[] = [];
  const costOfSales: PnlRow[] = [];
  const operatingExpenses: PnlRow[] = [];
  const otherExpenses: PnlRow[] = [];
  for (const [accountId, m] of merged) {
    const a = byId.get(accountId) as ReportAccount;
    if (a.type !== 'revenue' && a.type !== 'expense') continue;
    if (m.debit === 0 && m.credit === 0) continue;
    const row: PnlRow = {
      accountId,
      code: a.code,
      nameAr: a.nameAr,
      nameEn: a.nameEn,
      systemKey: a.systemKey,
      amount: a.type === 'revenue' ? sub(m.credit, m.debit) : sub(m.debit, m.credit),
    };
    if (a.type === 'revenue') revenue.push(row);
    else {
      const section = pnlSection(a, byId);
      if (section === 'costOfSales') costOfSales.push(row);
      else if (section === 'operatingExpenses') operatingExpenses.push(row);
      else otherExpenses.push(row);
    }
  }
  const sum = (rows: PnlRow[]) => rows.reduce((s, r) => add(s, r.amount, 'P&L section'), 0);
  for (const rows of [revenue, costOfSales, operatingExpenses, otherExpenses]) rows.sort(byCode);
  const netRevenue = sum(revenue);
  const totalCostOfSales = sum(costOfSales);
  const grossProfit = sub(netRevenue, totalCostOfSales);
  const totalOperatingExpenses = sum(operatingExpenses);
  const totalOtherExpenses = sum(otherExpenses);
  return {
    revenue,
    netRevenue,
    costOfSales,
    totalCostOfSales,
    grossProfit,
    operatingExpenses,
    totalOperatingExpenses,
    otherExpenses,
    totalOtherExpenses,
    netProfit: sub(sub(grossProfit, totalOperatingExpenses), totalOtherExpenses),
  };
}

/**
 * The P&L section of an expense account: the first ancestor whose systemKey is a
 * PNL_SECTION_HEADER_KEYS value (for the seeded chart this is the nearest header; walking further
 * also covers sub-headers a tenant may add later). No such ancestor → 'otherExpenses'.
 */
function pnlSection(
  account: ReportAccount,
  byId: ReadonlyMap<string, ReportAccount>,
): keyof typeof PNL_SECTION_HEADER_KEYS | 'otherExpenses' {
  const seen = new Set<string>([account.id]);
  let parentId = account.parentId;
  while (parentId !== null) {
    if (seen.has(parentId)) throw new RangeError(`account parent cycle at ${parentId}`);
    seen.add(parentId);
    const p = byId.get(parentId);
    if (!p) break;
    if (p.systemKey === PNL_SECTION_HEADER_KEYS.costOfSales) return 'costOfSales';
    if (p.systemKey === PNL_SECTION_HEADER_KEYS.operatingExpenses) return 'operatingExpenses';
    parentId = p.parentId;
  }
  return 'otherExpenses';
}
