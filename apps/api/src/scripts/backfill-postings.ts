import { pathToFileURL } from 'node:url';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { createDb, type Db } from '../db/client';
import { cashMovements, expenses, invoices, shifts, tenants } from '../db/schema';
import { parseEnv } from '../env';
import { postEvent, type PostingEvent } from '../services/posting';
import { seedChartOfAccounts } from '../seed/chart-of-accounts';

export type BackfillResult = { posted: number; exists: number; empty: number; failed: number };

type Source = { createdAt: Date; id: string; event: PostingEvent };

/** `NOT EXISTS (journal entry for (tenant, source_type, source_id))`. */
const noEntry = (tenantId: string, sourceType: SQL, sourceId: SQL): SQL =>
  sql`not exists (select 1 from journal_entries je where je.tenant_id = ${tenantId} and je.source_type = ${sourceType} and je.source_id = ${sourceId})`;

/** Every source of the tenant that has no journal entry yet (ARCHITECTURE §13.2). */
async function findSources(db: Db, tenantId: string): Promise<Source[]> {
  const lit = (v: string) => sql`${v}::text`;
  const out: Source[] = [];

  const inv = await db
    .select({ id: invoices.id, type: invoices.type, createdAt: invoices.createdAt })
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, tenantId),
        noEntry(
          tenantId,
          sql`case when ${invoices.type} = 'credit_note' then 'refund' else 'sale' end`,
          sql`${invoices.id}`,
        ),
      ),
    );
  for (const r of inv)
    out.push({
      createdAt: r.createdAt,
      id: r.id,
      event: { sourceType: r.type === 'credit_note' ? 'refund' : 'sale', invoiceId: r.id },
    });

  // Zero-amount events would only come back as `empty` on every run, so leave them out.
  const opened = await db
    .select({ id: shifts.id, createdAt: shifts.createdAt })
    .from(shifts)
    .where(
      and(
        eq(shifts.tenantId, tenantId),
        sql`${shifts.openingFloat} > 0`,
        noEntry(tenantId, lit('shift_open'), sql`${shifts.id}`),
      ),
    );
  for (const r of opened)
    out.push({
      createdAt: r.createdAt,
      id: r.id,
      event: { sourceType: 'shift_open', shiftId: r.id },
    });
  const closed = await db
    .select({ id: shifts.id, createdAt: shifts.createdAt })
    .from(shifts)
    .where(
      and(
        eq(shifts.tenantId, tenantId),
        eq(shifts.status, 'closed'),
        sql`${shifts.countedCash} > 0`,
        noEntry(tenantId, lit('shift_close'), sql`${shifts.id}`),
      ),
    );
  for (const r of closed)
    out.push({
      createdAt: r.createdAt,
      id: r.id,
      event: { sourceType: 'shift_close', shiftId: r.id },
    });
  const variances = await db
    .select({ id: shifts.id, createdAt: shifts.createdAt })
    .from(shifts)
    .where(
      and(
        eq(shifts.tenantId, tenantId),
        eq(shifts.status, 'closed'),
        sql`${shifts.variance} <> 0`,
        noEntry(tenantId, lit('shift_variance'), sql`${shifts.id}`),
      ),
    );
  for (const r of variances)
    out.push({
      createdAt: r.createdAt,
      id: r.id,
      event: { sourceType: 'shift_variance', shiftId: r.id },
    });

  const moves = await db
    .select({ id: cashMovements.id, type: cashMovements.type, createdAt: cashMovements.createdAt })
    .from(cashMovements)
    .where(
      and(
        eq(cashMovements.tenantId, tenantId),
        noEntry(
          tenantId,
          sql`case when ${cashMovements.type} = 'in' then 'cash_in' else 'cash_out' end`,
          sql`${cashMovements.id}`,
        ),
      ),
    );
  for (const r of moves)
    out.push({
      createdAt: r.createdAt,
      id: r.id,
      event: {
        sourceType: r.type === 'in' ? 'cash_in' : 'cash_out',
        cashMovementId: r.id,
      },
    });

  const exp = await db
    .select({ id: expenses.id, createdAt: expenses.createdAt })
    .from(expenses)
    .where(
      and(eq(expenses.tenantId, tenantId), noEntry(tenantId, lit('expense'), sql`${expenses.id}`)),
    );
  for (const r of exp)
    out.push({
      createdAt: r.createdAt,
      id: r.id,
      event: { sourceType: 'expense', expenseId: r.id },
    });

  out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1));
  return out;
}

/** Reversals of soft-deleted expenses that have none yet (run after the expense entries exist). */
async function findReversals(db: Db, tenantId: string): Promise<Source[]> {
  const rows = await db
    .select({ id: expenses.id, createdAt: expenses.createdAt })
    .from(expenses)
    .where(
      and(
        eq(expenses.tenantId, tenantId),
        sql`${expenses.deletedAt} is not null`,
        noEntry(tenantId, sql`${'reversal'}::text`, sql`${expenses.id}`),
      ),
    );
  return rows
    .map((r) => ({
      createdAt: r.createdAt,
      id: r.id,
      event: {
        sourceType: 'reversal',
        reverses: { sourceType: 'expense', sourceId: r.id },
      } satisfies PostingEvent,
    }))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1));
}

/**
 * Posts every source without a journal entry, per live tenant, oldest first, one transaction
 * each (§13.2). Idempotent: a second run finds nothing to post. Failures are counted and logged,
 * never thrown, so one bad row cannot block the rest.
 */
export async function backfillPostings(
  db: Db,
  opts: { tenantId?: string } = {},
): Promise<BackfillResult> {
  const result: BackfillResult = { posted: 0, exists: 0, empty: 0, failed: 0 };
  const tenantRows = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(
      and(isNull(tenants.deletedAt), opts.tenantId ? eq(tenants.id, opts.tenantId) : undefined),
    );

  for (const t of tenantRows) {
    await db.transaction((tx) => seedChartOfAccounts(tx, t.id));
    const run = async (sources: Source[]) => {
      for (const src of sources) {
        const out = await db.transaction((tx) => postEvent(tx, { tenantId: t.id }, src.event));
        result[out.status] += 1;
        if (out.status === 'failed')
          console.error(`backfill: ${src.event.sourceType} ${src.id}: ${out.code} ${out.message}`);
      }
    };
    await run(await findSources(db, t.id));
    await run(await findReversals(db, t.id));
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = parseEnv();
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    const r = await backfillPostings(db);
    console.log(
      `Backfill: posted ${r.posted}, exists ${r.exists}, empty ${r.empty}, failed ${r.failed}`,
    );
    if (r.failed > 0) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
