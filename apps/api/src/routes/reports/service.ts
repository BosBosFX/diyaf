import {
  buildPaymentMethods,
  buildProfitLoss,
  buildSalesByCategory,
  buildSalesByItem,
  buildSalesSummary,
  buildTrialBalance,
  buildVatReturn,
  businessDateOf,
  type AccountMovement,
  type DailySalesAggregate,
  type ItemSalesAggregate,
  type JournalQuery,
  type JournalReport,
  type PaymentAggregate,
  type PaymentMethodsReport,
  type ProfitLossReport,
  type ReportAccount,
  type ReportBranch,
  type ReportHeader,
  type ReportQuery,
  type ReportsMeta,
  type SalesByCategoryReport,
  type SalesByItemReport,
  type SalesSummaryReport,
  type TrialBalanceReport,
  type VatReturnReport,
} from '@diyaf/shared';
import { and, asc, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import {
  accounts,
  branches,
  categories,
  expenses,
  invoices,
  items,
  journalEntries,
  journalLines,
  orderLines,
  payments,
  tenants,
} from '../../db/schema';
import { resolveReportBranch } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';

/** `coalesce(sum(expr), 0)::bigint` as a JS number (sums of integer halalas stay safe). */
const sum = (expr: SQL | { getSQL(): SQL }) =>
  sql<number>`coalesce(sum(${expr}), 0)::bigint`.mapWith(Number);
const sumIf = (cond: SQL, expr: SQL | { getSQL(): SQL }) =>
  sql<number>`coalesce(sum(case when ${cond} then ${expr} else 0 end), 0)::bigint`.mapWith(Number);
const countAll = () => sql<number>`count(*)`.mapWith(Number);
const countIf = (cond: SQL) => sql<number>`count(*) filter (where ${cond})`.mapWith(Number);

// ───────────────────────────── scope + header ─────────────────────────────

export type Scope = { tenantId: string; branchId: string | null; branch: ReportBranch | null };

/** Tenant-local "today" (decision #105). */
export async function tenantToday(
  db: DbOrTx,
  tenantId: string,
  now: Date = new Date(),
): Promise<{ today: string; timezone: string }> {
  const [t] = await db
    .select({ timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!t) throw new AppError('NOT_FOUND', 'Tenant not found');
  return { today: businessDateOf(now, t.timezone), timezone: t.timezone };
}

/** Effective branch scope (decision #98) plus the branch's header record. */
export async function resolveScope(
  db: DbOrTx,
  auth: UserAuth,
  requested?: string | null,
): Promise<Scope> {
  const branchId = await resolveReportBranch(db, auth, requested);
  if (!branchId) return { tenantId: auth.tenantId, branchId: null, branch: null };
  const [b] = await db
    .select({
      id: branches.id,
      code: branches.code,
      nameAr: branches.nameAr,
      nameEn: branches.nameEn,
    })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.tenantId, auth.tenantId)))
    .limit(1);
  if (!b) throw new AppError('NOT_FOUND', 'Branch not found');
  return { tenantId: auth.tenantId, branchId, branch: b };
}

const header = (q: { from: string; to: string }, s: Scope): ReportHeader => ({
  from: q.from,
  to: q.to,
  branchId: s.branchId,
  branch: s.branch,
  generatedAt: new Date().toISOString(),
  currency: 'SAR',
});

// ───────────────────────────── meta ─────────────────────────────

export async function getReportsMeta(db: DbOrTx, auth: UserAuth): Promise<ReportsMeta> {
  const rows = await db
    .select({
      id: branches.id,
      code: branches.code,
      nameAr: branches.nameAr,
      nameEn: branches.nameEn,
    })
    .from(branches)
    .where(
      and(
        eq(branches.tenantId, auth.tenantId),
        isNull(branches.deletedAt),
        auth.branchId ? eq(branches.id, auth.branchId) : undefined,
      ),
    )
    .orderBy(asc(branches.code), asc(branches.id));
  const { today, timezone } = await tenantToday(db, auth.tenantId);
  return {
    branches: rows,
    canSelectAll: auth.branchId === null,
    lockedBranchId: auth.branchId,
    today,
    timezone,
  };
}

// ───────────────────────────── document aggregates ─────────────────────────────

/** invoices rows in [from, to] grouped per business date (simplified + credit notes). */
export async function salesAggregates(
  db: DbOrTx,
  s: Scope,
  range: { from: string; to: string },
): Promise<DailySalesAggregate[]> {
  const simple = sql`${invoices.type} = 'simplified'`;
  const credit = sql`${invoices.type} = 'credit_note'`;
  const rows = await db
    .select({
      businessDate: invoices.businessDate,
      invoiceCount: countIf(simple),
      grossTotal: sumIf(simple, invoices.grossTotal),
      discountTotal: sumIf(simple, invoices.discountTotal),
      total: sumIf(simple, invoices.total),
      vatTotal: sumIf(simple, invoices.vatTotal),
      netTotal: sumIf(simple, invoices.netTotal),
      creditNoteCount: countIf(credit),
      refundTotal: sumIf(credit, invoices.total),
      refundVat: sumIf(credit, invoices.vatTotal),
      refundNet: sumIf(credit, invoices.netTotal),
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, s.tenantId),
        s.branchId ? eq(invoices.branchId, s.branchId) : undefined,
        isNull(invoices.deletedAt),
        gte(invoices.businessDate, range.from),
        lte(invoices.businessDate, range.to),
      ),
    )
    .groupBy(invoices.businessDate);
  return rows;
}

/** Per-item sold (simplified invoice in range) and refunded (credit note in range) line sums. */
export async function itemAggregates(
  db: DbOrTx,
  s: Scope,
  range: { from: string; to: string },
): Promise<ItemSalesAggregate[]> {
  const sold = sql`${invoices.type} = 'simplified'`;
  const refunded = sql`${invoices.type} = 'credit_note'`;
  const disc = sql`(${orderLines.lineDiscount} + ${orderLines.orderDiscountShare})`;
  const rows = await db
    .select({
      itemId: orderLines.itemId,
      nameAr: items.nameAr,
      nameEn: items.nameEn,
      categoryId: items.categoryId,
      categoryNameAr: categories.nameAr,
      categoryNameEn: categories.nameEn,
      soldQty: sumIf(sold, orderLines.qty),
      soldGross: sumIf(sold, orderLines.gross),
      soldDiscounts: sumIf(sold, disc),
      soldTotal: sumIf(sold, orderLines.total),
      soldVat: sumIf(sold, orderLines.vat),
      soldNet: sumIf(sold, orderLines.net),
      refQty: sumIf(refunded, orderLines.qty),
      refGross: sumIf(refunded, orderLines.gross),
      refDiscounts: sumIf(refunded, disc),
      refTotal: sumIf(refunded, orderLines.total),
      refVat: sumIf(refunded, orderLines.vat),
      refNet: sumIf(refunded, orderLines.net),
    })
    .from(orderLines)
    .innerJoin(
      invoices,
      and(eq(invoices.orderId, orderLines.orderId), eq(invoices.tenantId, orderLines.tenantId)),
    )
    .innerJoin(items, and(eq(items.id, orderLines.itemId), eq(items.tenantId, orderLines.tenantId)))
    .innerJoin(
      categories,
      and(eq(categories.id, items.categoryId), eq(categories.tenantId, items.tenantId)),
    )
    .where(
      and(
        eq(orderLines.tenantId, s.tenantId),
        isNull(orderLines.deletedAt),
        isNull(invoices.deletedAt),
        s.branchId ? eq(invoices.branchId, s.branchId) : undefined,
        gte(invoices.businessDate, range.from),
        lte(invoices.businessDate, range.to),
      ),
    )
    .groupBy(
      orderLines.itemId,
      items.nameAr,
      items.nameEn,
      items.categoryId,
      categories.nameAr,
      categories.nameEn,
    );
  return rows.map((r) => ({
    itemId: r.itemId,
    nameAr: r.nameAr,
    nameEn: r.nameEn,
    categoryId: r.categoryId,
    categoryNameAr: r.categoryNameAr,
    categoryNameEn: r.categoryNameEn,
    sold: {
      qty: r.soldQty,
      gross: r.soldGross,
      discounts: r.soldDiscounts,
      total: r.soldTotal,
      vat: r.soldVat,
      net: r.soldNet,
    },
    refunded: {
      qty: r.refQty,
      gross: r.refGross,
      discounts: r.refDiscounts,
      total: r.refTotal,
      vat: r.refVat,
      net: r.refNet,
    },
  }));
}

export async function salesSummaryReport(
  db: DbOrTx,
  auth: UserAuth,
  q: ReportQuery,
): Promise<SalesSummaryReport> {
  const s = await resolveScope(db, auth, q.branchId);
  const rows = await salesAggregates(db, s, q);
  return { header: header(q, s), ...buildSalesSummary(q, rows) };
}

export async function salesByItemReport(
  db: DbOrTx,
  auth: UserAuth,
  q: ReportQuery,
): Promise<SalesByItemReport> {
  const s = await resolveScope(db, auth, q.branchId);
  return { header: header(q, s), ...buildSalesByItem(await itemAggregates(db, s, q)) };
}

export async function salesByCategoryReport(
  db: DbOrTx,
  auth: UserAuth,
  q: ReportQuery,
): Promise<SalesByCategoryReport> {
  const s = await resolveScope(db, auth, q.branchId);
  return { header: header(q, s), ...buildSalesByCategory(await itemAggregates(db, s, q)) };
}

export async function paymentMethodsReport(
  db: DbOrTx,
  auth: UserAuth,
  q: ReportQuery,
): Promise<PaymentMethodsReport> {
  const s = await resolveScope(db, auth, q.branchId);
  const rows = await db
    .select({
      method: payments.method,
      kind: payments.kind,
      count: countAll(),
      amount: sum(payments.amount),
    })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, s.tenantId),
        s.branchId ? eq(payments.branchId, s.branchId) : undefined,
        isNull(payments.deletedAt),
        gte(payments.businessDate, q.from),
        lte(payments.businessDate, q.to),
      ),
    )
    .groupBy(payments.method, payments.kind);
  return {
    header: header(q, s),
    ...buildPaymentMethods(rows as PaymentAggregate[]),
  };
}

export async function vatReturnReport(
  db: DbOrTx,
  auth: UserAuth,
  q: ReportQuery,
): Promise<VatReturnReport> {
  const s = await resolveScope(db, auth, q.branchId);
  const [inv] = await db
    .select({
      salesCount: countIf(sql`${invoices.type} = 'simplified'`),
      salesNet: sumIf(sql`${invoices.type} = 'simplified'`, invoices.netTotal),
      salesVat: sumIf(sql`${invoices.type} = 'simplified'`, invoices.vatTotal),
      creditCount: countIf(sql`${invoices.type} = 'credit_note'`),
      creditNet: sumIf(sql`${invoices.type} = 'credit_note'`, invoices.netTotal),
      creditVat: sumIf(sql`${invoices.type} = 'credit_note'`, invoices.vatTotal),
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, s.tenantId),
        s.branchId ? eq(invoices.branchId, s.branchId) : undefined,
        isNull(invoices.deletedAt),
        gte(invoices.businessDate, q.from),
        lte(invoices.businessDate, q.to),
      ),
    );
  const withVat = sql`${expenses.vatAmount} > 0`;
  const noVat = sql`${expenses.vatAmount} = 0`;
  const [exp] = await db
    .select({
      withVatCount: countIf(withVat),
      withVatNet: sumIf(withVat, expenses.netAmount),
      withVatVat: sumIf(withVat, expenses.vatAmount),
      noVatCount: countIf(noVat),
      noVatTotal: sumIf(noVat, expenses.total),
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.tenantId, s.tenantId),
        s.branchId ? eq(expenses.branchId, s.branchId) : undefined,
        isNull(expenses.deletedAt),
        gte(expenses.expenseDate, q.from),
        lte(expenses.expenseDate, q.to),
      ),
    );
  return {
    header: header(q, s),
    ...buildVatReturn({
      sales: { count: inv?.salesCount ?? 0, net: inv?.salesNet ?? 0, vat: inv?.salesVat ?? 0 },
      creditNotes: {
        count: inv?.creditCount ?? 0,
        net: inv?.creditNet ?? 0,
        vat: inv?.creditVat ?? 0,
      },
      purchases: {
        count: exp?.withVatCount ?? 0,
        net: exp?.withVatNet ?? 0,
        vat: exp?.withVatVat ?? 0,
      },
      nonVatPurchases: { count: exp?.noVatCount ?? 0, total: exp?.noVatTotal ?? 0 },
    }),
  };
}

// ───────────────────────────── journal-based ─────────────────────────────

/** Soft-deleted accounts included: journal lines may still point at them (tenant-scoped). */
async function loadReportAccounts(db: DbOrTx, tenantId: string): Promise<ReportAccount[]> {
  const rows = await db
    .select()
    .from(accounts)
    .where(eq(accounts.tenantId, tenantId))
    .orderBy(asc(accounts.code));
  return rows.map((a) => ({
    id: a.id,
    code: a.code,
    nameAr: a.nameAr,
    nameEn: a.nameEn,
    type: a.type as ReportAccount['type'],
    parentId: a.parentId,
    systemKey: a.systemKey,
    isPostable: a.isPostable,
  }));
}

/** Σ debit/credit per account: before `from` (opening) and within from..to. */
async function accountMovements(
  db: DbOrTx,
  s: Scope,
  range: { from: string; to: string },
): Promise<AccountMovement[]> {
  const before = sql`${journalEntries.entryDate} < ${range.from}`;
  const within = sql`${journalEntries.entryDate} >= ${range.from}`;
  return db
    .select({
      accountId: journalLines.accountId,
      openingDebit: sumIf(before, journalLines.debit),
      openingCredit: sumIf(before, journalLines.credit),
      debit: sumIf(within, journalLines.debit),
      credit: sumIf(within, journalLines.credit),
    })
    .from(journalLines)
    .innerJoin(
      journalEntries,
      and(
        eq(journalEntries.id, journalLines.entryId),
        eq(journalEntries.tenantId, journalLines.tenantId),
      ),
    )
    .where(
      and(
        eq(journalLines.tenantId, s.tenantId),
        s.branchId ? eq(journalEntries.branchId, s.branchId) : undefined,
        lte(journalEntries.entryDate, range.to),
      ),
    )
    .groupBy(journalLines.accountId);
}

export async function trialBalanceReport(
  db: DbOrTx,
  auth: UserAuth,
  q: ReportQuery,
): Promise<TrialBalanceReport> {
  const s = await resolveScope(db, auth, q.branchId);
  const [accs, moves] = await Promise.all([
    loadReportAccounts(db, s.tenantId),
    accountMovements(db, s, q),
  ]);
  return { header: header(q, s), ...buildTrialBalance(accs, moves) };
}

export async function profitLossReport(
  db: DbOrTx,
  auth: UserAuth,
  q: ReportQuery,
): Promise<ProfitLossReport> {
  const s = await resolveScope(db, auth, q.branchId);
  const [accs, moves] = await Promise.all([
    loadReportAccounts(db, s.tenantId),
    accountMovements(db, s, q),
  ]);
  return { header: header(q, s), ...buildProfitLoss(accs, moves) };
}

const JOURNAL_CURSOR_RE =
  /^v1:(\d{4}-\d{2}-\d{2}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

function parseJournalCursor(cursor: string | undefined): { date: string; id: string } | null {
  if (cursor === undefined) return null;
  const m = JOURNAL_CURSOR_RE.exec(cursor);
  const date = m?.[1];
  const id = m?.[2];
  // Round-trip through Date so '2026-02-30' is refused instead of reaching Postgres.
  if (!date || !id || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)
    throw new AppError('VALIDATION_FAILED', 'Invalid cursor', [
      { path: ['cursor'], message: 'malformed' },
    ]);
  return { date, id: id.toLowerCase() };
}

/** GET /reports/journal: entry_date ASC, id ASC, cursor 'v1:<date>:<id>' (decision #109). */
export async function journalReport(
  db: DbOrTx,
  auth: UserAuth,
  q: JournalQuery,
): Promise<JournalReport> {
  const s = await resolveScope(db, auth, q.branchId);
  const after = parseJournalCursor(q.cursor);
  const filter = and(
    eq(journalEntries.tenantId, s.tenantId),
    s.branchId ? eq(journalEntries.branchId, s.branchId) : undefined,
    gte(journalEntries.entryDate, q.from),
    lte(journalEntries.entryDate, q.to),
    q.sourceType ? eq(journalEntries.sourceType, q.sourceType) : undefined,
    q.accountId
      ? sql`exists (select 1 from ${journalLines} jl where jl.entry_id = ${journalEntries.id} and jl.tenant_id = ${journalEntries.tenantId} and jl.account_id = ${q.accountId})`
      : undefined,
  );

  const [tot] = await db
    .select({ entryCount: countAll(), total: sum(journalEntries.total) })
    .from(journalEntries)
    .where(filter);

  const entries = await db
    .select({
      e: journalEntries,
      branchCode: branches.code,
      invoiceNumber: invoices.invoiceNumber,
    })
    .from(journalEntries)
    .innerJoin(
      branches,
      and(eq(branches.id, journalEntries.branchId), eq(branches.tenantId, journalEntries.tenantId)),
    )
    .leftJoin(
      invoices,
      and(
        eq(invoices.tenantId, journalEntries.tenantId),
        eq(invoices.id, journalEntries.sourceId),
        sql`${journalEntries.sourceType} in ('sale', 'refund')`,
      ),
    )
    .where(
      and(
        filter,
        after
          ? sql`(${journalEntries.entryDate}, ${journalEntries.id}) > (${after.date}::date, ${after.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(asc(journalEntries.entryDate), asc(journalEntries.id))
    .limit(q.limit + 1);

  const page = entries.slice(0, q.limit);
  const lines =
    page.length === 0
      ? []
      : await db
          .select({
            entryId: journalLines.entryId,
            lineNo: journalLines.lineNo,
            accountId: journalLines.accountId,
            accountCode: accounts.code,
            accountNameAr: accounts.nameAr,
            accountNameEn: accounts.nameEn,
            debit: journalLines.debit,
            credit: journalLines.credit,
            memo: journalLines.memo,
          })
          .from(journalLines)
          .innerJoin(
            accounts,
            and(
              eq(accounts.id, journalLines.accountId),
              eq(accounts.tenantId, journalLines.tenantId),
            ),
          )
          .where(
            and(
              eq(journalLines.tenantId, s.tenantId),
              inArray(
                journalLines.entryId,
                page.map((p) => p.e.id),
              ),
            ),
          )
          .orderBy(asc(journalLines.lineNo));
  const byEntry = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = byEntry.get(l.entryId) ?? [];
    arr.push(l);
    byEntry.set(l.entryId, arr);
  }
  const last = page[page.length - 1];
  const totalAmount = tot?.total ?? 0;
  return {
    header: header(q, s),
    items: page.map(({ e, branchCode, invoiceNumber }) => ({
      id: e.id,
      entryDate: e.entryDate,
      branchId: e.branchId,
      branchCode,
      sourceType: e.sourceType as JournalReport['items'][number]['sourceType'],
      sourceId: e.sourceId,
      sourceRef: invoiceNumber ?? null,
      memo: e.memo,
      total: e.total,
      reversesEntryId: e.reversesEntryId,
      createdAt: e.createdAt.toISOString(),
      lines: (byEntry.get(e.id) ?? []).map(({ entryId: _entryId, ...l }) => l),
    })),
    nextCursor: entries.length > q.limit && last ? `v1:${last.e.entryDate}:${last.e.id}` : null,
    totals: { entryCount: tot?.entryCount ?? 0, debit: totalAmount, credit: totalAmount },
  };
}
