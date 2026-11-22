import { addDaysToBusinessDate, computeExpenseAmounts, newId, type PaidFrom } from '@diyaf/shared';
import { eq, inArray, and, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { accounts, expenses } from '../db/schema';
import { postEvent } from '../services/posting';

type DemoExpense = {
  key: string;
  /** Fixed offset in days before today (X5 history purchases); default: the first six, max(month start, today - i). */
  daysAgo?: number;
  description: string;
  total: number;
  vatIncluded: boolean;
  paidFrom: PaidFrom;
  supplierName?: string;
  supplierVatNumber?: string;
};

/** Decision #108: dated max(first day of today's month, today - i) for i = 0..5. */
const DEMO_EXPENSES: DemoExpense[] = [
  {
    key: 'exp_rent',
    description: 'إيجار المحل',
    total: 800_000,
    vatIncluded: true,
    paidFrom: 'bank',
  },
  {
    key: 'exp_salaries',
    description: 'رواتب الموظفين',
    total: 1_200_000,
    vatIncluded: false,
    paidFrom: 'bank',
  },
  {
    key: 'exp_food_purchases',
    description: 'مشتريات مواد غذائية',
    total: 345_000,
    vatIncluded: true,
    paidFrom: 'cash',
    supplierName: 'مؤسسة الخير للمواد الغذائية',
    supplierVatNumber: '310000000000003',
  },
  {
    key: 'exp_utilities',
    description: 'فاتورة الكهرباء',
    total: 115_000,
    vatIncluded: true,
    paidFrom: 'bank',
  },
  {
    key: 'exp_packaging',
    description: 'عبوات وتغليف',
    total: 42_000,
    vatIncluded: true,
    paidFrom: 'cash',
  },
  {
    key: 'exp_marketing',
    description: 'حملة تسويق',
    total: 75_000,
    vatIncluded: true,
    paidFrom: 'bank',
  },
  // M6 X5 (#134): cash food purchases through the history period, so petty cash stays plausible.
  ...[7, 14, 21].map((daysAgo): DemoExpense => ({
    key: 'exp_food_purchases',
    daysAgo,
    description: 'مشتريات مواد غذائية',
    total: 230_000,
    vatIncluded: true,
    paidFrom: 'cash',
    supplierName: 'مؤسسة الخير للمواد الغذائية',
    supplierVatNumber: '310000000000003',
  })),
];

/** M13 (#151, §19.8): Jeddah's four expenses; same shape and posting path. */
export const DEMO_EXPENSES_BRANCH2: DemoExpense[] = [
  {
    key: 'exp_rent',
    description: 'إيجار المحل',
    total: 600_000,
    vatIncluded: true,
    paidFrom: 'bank',
  },
  {
    key: 'exp_salaries',
    description: 'رواتب الموظفين',
    total: 900_000,
    vatIncluded: false,
    paidFrom: 'bank',
  },
  {
    key: 'exp_food_purchases',
    description: 'مشتريات مواد غذائية',
    total: 210_000,
    vatIncluded: true,
    paidFrom: 'cash',
    supplierName: 'مؤسسة الخير للمواد الغذائية',
    supplierVatNumber: '310000000000003',
  },
  {
    key: 'exp_utilities',
    description: 'فاتورة الكهرباء',
    total: 80_000,
    vatIncluded: true,
    paidFrom: 'bank',
  },
];

/**
 * Demo expenses (§13.4, decision #108; per branch since M13): the main branch gets nine, Jeddah
 * four (`list`), each only when that BRANCH has no expense rows at all (live or deleted). Goes
 * through the same amounts and posting path as the API. The chart of accounts must already be
 * seeded. Returns how many were created.
 */
export async function seedDemoExpenses(
  tx: Tx,
  o: {
    tenantId: string;
    branchId: string;
    createdBy: string;
    today: string;
    list?: DemoExpense[];
  },
): Promise<number> {
  const list = o.list ?? DEMO_EXPENSES;
  const [any] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(expenses)
    .where(and(eq(expenses.tenantId, o.tenantId), eq(expenses.branchId, o.branchId)));
  if ((any?.n ?? 0) > 0) return 0;

  const rows = await tx
    .select({ id: accounts.id, systemKey: accounts.systemKey })
    .from(accounts)
    .where(
      and(
        eq(accounts.tenantId, o.tenantId),
        isNull(accounts.deletedAt),
        inArray(
          accounts.systemKey,
          list.map((d) => d.key),
        ),
      ),
    );
  const idByKey = new Map(rows.map((r) => [r.systemKey, r.id]));
  const monthStart = `${o.today.slice(0, 8)}01`;

  for (const [i, d] of list.entries()) {
    const accountId = idByKey.get(d.key);
    if (!accountId) throw new Error(`demo expenses: account ${d.key} missing`);
    const dated = addDaysToBusinessDate(o.today, d.daysAgo ? -d.daysAgo : -i);
    const id = newId();
    const amounts = computeExpenseAmounts(d.total, d.vatIncluded);
    await tx.insert(expenses).values({
      id,
      tenantId: o.tenantId,
      branchId: o.branchId,
      expenseDate: d.daysAgo || dated >= monthStart ? dated : monthStart,
      accountId,
      description: d.description,
      total: amounts.total,
      vatAmount: amounts.vatAmount,
      netAmount: amounts.netAmount,
      paidFrom: d.paidFrom,
      supplierName: d.supplierName ?? null,
      supplierVatNumber: d.supplierVatNumber ?? null,
      createdBy: o.createdBy,
    });
    const out = await postEvent(
      tx,
      { tenantId: o.tenantId },
      { sourceType: 'expense', expenseId: id },
    );
    if (out.status !== 'posted') throw new Error(`demo expense ${d.key} posting: ${out.status}`);
  }
  return list.length;
}
