import type { AccessBlockedCode } from '@diyaf/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { branches, tenants } from '../db/schema';

/**
 * Access blocking (ARCHITECTURE §20.4, #158-#160): a valid credential of a suspended tenant gets
 * TENANT_SUSPENDED; of a branch-bound actor whose branch is inactive, BRANCH_INACTIVE (tenant first).
 * In-process cache per tenant (TTL 30 s); suspend/reactivate and branch isActive changes call
 * invalidateAccessCache after commit, so with one replica a block is immediate.
 */
const TTL_MS = 30_000;

interface Entry {
  status: string | null;
  inactiveBranchIds: Set<string>;
  expires: number;
}
const cache = new Map<string, Entry>();

export const invalidateAccessCache = (tenantId?: string): void => {
  if (tenantId) cache.delete(tenantId);
  else cache.clear();
};

async function load(db: DbOrTx, tenantId: string): Promise<Entry> {
  const [t] = await db
    .select({ status: tenants.status })
    .from(tenants)
    .where(and(eq(tenants.id, tenantId), isNull(tenants.deletedAt)))
    .limit(1);
  const rows = t
    ? await db
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(
            eq(branches.tenantId, tenantId),
            eq(branches.isActive, false),
            isNull(branches.deletedAt),
          ),
        )
    : [];
  return {
    status: t?.status ?? null,
    inactiveBranchIds: new Set(rows.map((r) => r.id)),
    expires: Date.now() + TTL_MS,
  };
}

export function blockOf(status: string | null, branchInactive: boolean): AccessBlockedCode | null {
  // A missing or soft-deleted tenant (status null) is blocked like a suspended one.
  if (status === null || status !== 'active') return 'TENANT_SUSPENDED';
  return branchInactive ? 'BRANCH_INACTIVE' : null;
}

export async function accessBlock(
  db: DbOrTx,
  tenantId: string,
  branchId: string | null,
  opts: { fresh?: boolean } = {},
): Promise<AccessBlockedCode | null> {
  let e = opts.fresh ? undefined : cache.get(tenantId);
  if (!e || e.expires < Date.now()) {
    e = await load(db, tenantId);
    cache.set(tenantId, e);
  }
  return blockOf(e.status, branchId !== null && e.inactiveBranchIds.has(branchId));
}
