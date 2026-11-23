import { and, asc, desc, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import { accounts, branches, devices, expenses, invoices, shifts } from '../../db/schema';
import type { Scope } from '../../routes/reports/service';

/*
 * The three NEW tool queries (§21.3). All tenant-scoped, branch-scoped through the resolved Scope,
 * and never selecting a person (no created_by / opened_by / closed_by / approver, no free text).
 */

/** Simplified invoices per local hour of issued_at (0..23) or per weekday of business_date (0 = Sunday). */
export async function salesByTimeRows(
  db: DbOrTx,
  s: Scope,
  range: { from: string; to: string },
  bucket: 'hour' | 'weekday',
  timezone: string,
): Promise<{ key: number; invoices: number; sales: number }[]> {
  const keyExpr =
    bucket === 'hour'
      ? sql<number>`extract(hour from ${invoices.issuedAt} at time zone ${timezone})::int`
      : sql<number>`extract(dow from ${invoices.businessDate})::int`;
  return db
    .select({
      key: keyExpr.mapWith(Number),
      invoices: sql<number>`count(*)`.mapWith(Number),
      sales: sql<number>`coalesce(sum(${invoices.total}), 0)::bigint`.mapWith(Number),
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, s.tenantId),
        s.branchId ? eq(invoices.branchId, s.branchId) : undefined,
        isNull(invoices.deletedAt),
        eq(invoices.type, 'simplified'),
        gte(invoices.businessDate, range.from),
        lte(invoices.businessDate, range.to),
      ),
    )
    .groupBy(sql`1`); // by ordinal: a parameterised expression would not match its select twin
}

export interface ExpenseAccountRow {
  code: string;
  nameAr: string;
  nameEn: string;
  count: number;
  total: number;
  vat: number;
  net: number;
}

/** Live expenses in range by expense account, total DESC (all accounts; the caller caps the rows). */
export async function expensesByAccount(
  db: DbOrTx,
  s: Scope,
  range: { from: string; to: string },
): Promise<{ accounts: ExpenseAccountRow[]; paidFrom: { cash: number; bank: number } }> {
  const where = and(
    eq(expenses.tenantId, s.tenantId),
    s.branchId ? eq(expenses.branchId, s.branchId) : undefined,
    isNull(expenses.deletedAt),
    gte(expenses.expenseDate, range.from),
    lte(expenses.expenseDate, range.to),
  );
  const total = sql<number>`coalesce(sum(${expenses.total}), 0)::bigint`.mapWith(Number);
  const rows = await db
    .select({
      code: accounts.code,
      nameAr: accounts.nameAr,
      nameEn: accounts.nameEn,
      count: sql<number>`count(*)`.mapWith(Number),
      total,
      vat: sql<number>`coalesce(sum(${expenses.vatAmount}), 0)::bigint`.mapWith(Number),
      net: sql<number>`coalesce(sum(${expenses.netAmount}), 0)::bigint`.mapWith(Number),
    })
    .from(expenses)
    .innerJoin(
      accounts,
      and(eq(accounts.id, expenses.accountId), eq(accounts.tenantId, expenses.tenantId)),
    )
    .where(where)
    .groupBy(accounts.code, accounts.nameAr, accounts.nameEn)
    .orderBy(desc(total), asc(accounts.code));
  const paid = await db
    .select({ paidFrom: expenses.paidFrom, total })
    .from(expenses)
    .where(where)
    .groupBy(expenses.paidFrom);
  return {
    accounts: rows,
    paidFrom: {
      cash: paid.find((p) => p.paidFrom === 'cash')?.total ?? 0,
      bank: paid.find((p) => p.paidFrom === 'bank')?.total ?? 0,
    },
  };
}

export interface ShiftVarianceRows {
  closed: number;
  balanced: number;
  short: number;
  over: number;
  shortage: number;
  overage: number;
  net: number;
  largestShortage: {
    amount: number;
    businessDate: string;
    branchCode: string;
    deviceCode: string;
  } | null;
  largestOverage: {
    amount: number;
    businessDate: string;
    branchCode: string;
    deviceCode: string;
  } | null;
  byBranch: { branchCode: string; closed: number; shortage: number; overage: number }[];
}

/** Closed live shifts with business_date in range. Identified by date, branch code and TABLET code only (#190). */
export async function shiftVarianceRows(
  db: DbOrTx,
  s: Scope,
  range: { from: string; to: string },
): Promise<ShiftVarianceRows> {
  const where = and(
    eq(shifts.tenantId, s.tenantId),
    s.branchId ? eq(shifts.branchId, s.branchId) : undefined,
    isNull(shifts.deletedAt),
    eq(shifts.status, 'closed'),
    gte(shifts.businessDate, range.from),
    lte(shifts.businessDate, range.to),
  );
  const agg = {
    closed: sql<number>`count(*)`.mapWith(Number),
    balanced: sql<number>`count(*) filter (where coalesce(${shifts.variance}, 0) = 0)`.mapWith(
      Number,
    ),
    short: sql<number>`count(*) filter (where ${shifts.variance} < 0)`.mapWith(Number),
    over: sql<number>`count(*) filter (where ${shifts.variance} > 0)`.mapWith(Number),
    shortage:
      sql<number>`coalesce(sum(-${shifts.variance}) filter (where ${shifts.variance} < 0), 0)::bigint`.mapWith(
        Number,
      ),
    overage:
      sql<number>`coalesce(sum(${shifts.variance}) filter (where ${shifts.variance} > 0), 0)::bigint`.mapWith(
        Number,
      ),
    net: sql<number>`coalesce(sum(${shifts.variance}), 0)::bigint`.mapWith(Number),
  };
  const [t] = await db.select(agg).from(shifts).where(where);
  const largest = async (negative: boolean) => {
    const [r] = await db
      .select({
        variance: shifts.variance,
        businessDate: shifts.businessDate,
        branchCode: branches.code,
        deviceCode: devices.code,
      })
      .from(shifts)
      .innerJoin(
        devices,
        and(eq(devices.id, shifts.deviceId), eq(devices.tenantId, shifts.tenantId)),
      )
      .innerJoin(
        branches,
        and(eq(branches.id, shifts.branchId), eq(branches.tenantId, shifts.tenantId)),
      )
      .where(and(where, negative ? lt(shifts.variance, 0) : sql`${shifts.variance} > 0`))
      .orderBy(
        negative ? asc(shifts.variance) : desc(shifts.variance),
        asc(shifts.businessDate),
        asc(devices.code),
        asc(shifts.id),
      )
      .limit(1);
    return r
      ? {
          amount: Math.abs(r.variance ?? 0),
          businessDate: r.businessDate,
          branchCode: r.branchCode,
          deviceCode: r.deviceCode,
        }
      : null;
  };
  const [largestShortage, largestOverage] = await Promise.all([largest(true), largest(false)]);
  const byBranch = s.branchId
    ? []
    : await db
        .select({
          branchCode: branches.code,
          closed: sql<number>`count(*)`.mapWith(Number),
          shortage: agg.shortage,
          overage: agg.overage,
        })
        .from(shifts)
        .innerJoin(
          branches,
          and(eq(branches.id, shifts.branchId), eq(branches.tenantId, shifts.tenantId)),
        )
        .where(where)
        .groupBy(branches.code)
        .orderBy(asc(branches.code));
  return {
    closed: t?.closed ?? 0,
    balanced: t?.balanced ?? 0,
    short: t?.short ?? 0,
    over: t?.over ?? 0,
    shortage: t?.shortage ?? 0,
    overage: t?.overage ?? 0,
    net: t?.net ?? 0,
    largestShortage,
    largestOverage,
    byBranch,
  };
}
