import { and, eq, min } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { cashMovements, expenses, invoices, journalEntries, shifts } from '../db/schema';
import { postEvent } from '../services/posting';

/**
 * Demo opening balances (decision #112): main branch cash box 10,000.00 SAR, bank 50,000.00 SAR.
 * Per branch since M13 (#151): Jeddah petty 5,000.00, bank 30,000.00 (`amounts`).
 */
const PETTY_CASH = 1_000_000;
const BANK = 5_000_000;
export const OPENING_BALANCES_BRANCH2 = { pettyCash: 500_000, bank: 3_000_000 };

/**
 * Posts the demo opening balances once per branch. Returns true when posted, false when the
 * branch already has an opening_balance entry. Dated the first day of the month of the earliest
 * of today and every invoice / shift / cash movement / expense (whole tenant, soft-deleted
 * included), so no report range shows a balance before its funding.
 */
export async function seedOpeningBalances(
  tx: Tx,
  opts: {
    tenantId: string;
    branchId: string;
    today: string;
    amounts?: { pettyCash: number; bank: number };
  },
): Promise<boolean> {
  const { tenantId, branchId, today } = opts;
  const [existing] = await tx
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.tenantId, tenantId),
        eq(journalEntries.sourceType, 'opening_balance'),
        eq(journalEntries.sourceId, branchId),
      ),
    )
    .limit(1);
  if (existing) return false;

  const dates: string[] = [today];
  const add = (d: string | null | undefined) => {
    if (d) dates.push(d);
  };
  const [inv] = await tx
    .select({ d: min(invoices.businessDate) })
    .from(invoices)
    .where(eq(invoices.tenantId, tenantId));
  add(inv?.d);
  const [sh] = await tx
    .select({ d: min(shifts.businessDate) })
    .from(shifts)
    .where(eq(shifts.tenantId, tenantId));
  add(sh?.d);
  const [cm] = await tx
    .select({ d: min(cashMovements.businessDate) })
    .from(cashMovements)
    .where(eq(cashMovements.tenantId, tenantId));
  add(cm?.d);
  const [ex] = await tx
    .select({ d: min(expenses.expenseDate) })
    .from(expenses)
    .where(eq(expenses.tenantId, tenantId));
  add(ex?.d);
  const earliest = dates.reduce((a, b) => (b < a ? b : a));
  const entryDate = `${earliest.slice(0, 8)}01`;

  const outcome = await postEvent(
    tx,
    { tenantId },
    {
      sourceType: 'opening_balance',
      openingBalance: {
        id: branchId,
        branchId,
        entryDate,
        memo: null,
        lines: [
          {
            account: { key: 'petty_cash' },
            debit: opts.amounts?.pettyCash ?? PETTY_CASH,
            credit: 0,
          },
          { account: { key: 'bank' }, debit: opts.amounts?.bank ?? BANK, credit: 0 },
        ],
      },
    },
  );
  if (outcome.status !== 'posted') {
    throw new Error(
      `opening balance posting ${outcome.status}${outcome.status === 'failed' ? `: ${outcome.code} ${outcome.message}` : ''}`,
    );
  }
  return true;
}
