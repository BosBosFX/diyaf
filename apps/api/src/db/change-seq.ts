import { eq, sql } from 'drizzle-orm';
import type { DbOrTx } from './client';
import { tenants } from './schema';

/**
 * Bumps and returns the tenant's sync_seq. Must run inside a transaction that writes REF rows:
 * the row lock serialises REF writers per tenant so sequence order equals commit order (§5.1).
 */
export async function nextChangeSeq(tx: DbOrTx, tenantId: string): Promise<number> {
  const [row] = await tx
    .update(tenants)
    .set({ syncSeq: sql`${tenants.syncSeq} + 1` })
    .where(eq(tenants.id, tenantId))
    .returning({ seq: tenants.syncSeq });
  if (!row) throw new Error(`tenant ${tenantId} not found`);
  return row.seq;
}
