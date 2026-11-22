import {
  ROLES,
  TEMP_PASSWORD_TTL_HOURS,
  businessDateOf,
  type PlatformTenantDetail,
  type PlatformTenantListItem,
  type PlatformTenantsPage,
  type PlatformTenantsQuery,
  type TenantUsage,
} from '@diyaf/shared';
import { and, asc, desc, eq, ilike, inArray, isNull, lt, max, or, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import { branches, devices, invoices, syncOps, tenants, users } from '../../db/schema';
import { makeIdCursor, parseIdCursor } from '../../lib/cursor';
import { AppError } from '../../plugins/errors';

type TenantRow = typeof tenants.$inferSelect;

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export async function loadLiveTenant(tx: DbOrTx, id: string): Promise<TenantRow> {
  const [t] = await tx
    .select()
    .from(tenants)
    .where(and(eq(tenants.id, id), isNull(tenants.deletedAt)))
    .limit(1);
  if (!t) throw new AppError('NOT_FOUND', 'Tenant not found');
  return t;
}

export async function loadDetail(tx: DbOrTx, id: string): Promise<PlatformTenantDetail> {
  const t = await loadLiveTenant(tx, id);
  const owners = await tx
    .select()
    .from(users)
    .where(and(eq(users.tenantId, id), eq(users.role, 'owner'), isNull(users.deletedAt)))
    .orderBy(asc(users.createdAt), asc(users.id));
  const brs = await tx
    .select()
    .from(branches)
    .where(and(eq(branches.tenantId, id), isNull(branches.deletedAt)))
    .orderBy(asc(branches.code));
  return {
    id: t.id,
    slug: t.slug,
    nameAr: t.nameAr,
    nameEn: t.nameEn,
    vatNumber: t.vatNumber,
    crNumber: t.crNumber,
    logoUrl: t.logoUrl,
    timezone: t.timezone,
    currency: t.currency,
    receiptFooterAr: t.receiptFooterAr,
    receiptFooterEn: t.receiptFooterEn,
    discountApprovalBp: t.discountApprovalBp,
    status: t.status as PlatformTenantDetail['status'],
    suspendedAt: iso(t.suspendedAt),
    suspendedReason: t.suspendedReason,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    version: t.version,
    owners: owners.map((o) => ({
      id: o.id,
      nameAr: o.nameAr,
      nameEn: o.nameEn,
      email: o.email,
      isActive: o.isActive,
      mustChangePassword: o.mustChangePassword,
      tempPasswordExpiresAt: iso(o.tempPasswordExpiresAt),
      lastLoginAt: iso(o.lastLoginAt),
    })),
    branches: brs.map((b) => ({
      id: b.id,
      code: b.code,
      nameAr: b.nameAr,
      nameEn: b.nameEn,
      isActive: b.isActive,
    })),
  };
}

/** Fields of the tenant detail a before/after audit snapshot may carry (no secrets exist here). */
export const AUDIT_TENANT_FIELDS = [
  'nameAr',
  'nameEn',
  'vatNumber',
  'crNumber',
  'logoUrl',
  'receiptFooterAr',
  'receiptFooterEn',
  'discountApprovalBp',
  'status',
  'suspendedReason',
] as const;

export const pickAudit = (d: PlatformTenantDetail, keys: readonly string[] = AUDIT_TENANT_FIELDS) =>
  Object.fromEntries(keys.map((k) => [k, (d as unknown as Record<string, unknown>)[k]]));

// Column refs inside subqueries must be qualified (a single-table select renders bare names).
const TENANT_ID = sql.raw('"tenants"."id"');

const escapeLike = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listTenants(
  tx: DbOrTx,
  q: PlatformTenantsQuery,
): Promise<PlatformTenantsPage> {
  const after = parseIdCursor(q.cursor);
  const pat = q.q ? `%${escapeLike(q.q)}%` : null;
  const ownerMatch = pat
    ? sql`exists (select 1 from ${users} u where u.tenant_id = ${TENANT_ID} and u.role = 'owner' and u.deleted_at is null and u.email ilike ${pat})`
    : undefined;
  const rows = await tx
    .select({
      id: tenants.id,
      slug: tenants.slug,
      nameAr: tenants.nameAr,
      nameEn: tenants.nameEn,
      vatNumber: tenants.vatNumber,
      crNumber: tenants.crNumber,
      status: tenants.status,
      suspendedAt: tenants.suspendedAt,
      createdAt: tenants.createdAt,
      ownerEmail: sql<
        string | null
      >`(select u.email from ${users} u where u.tenant_id = ${TENANT_ID} and u.role = 'owner' and u.deleted_at is null order by u.created_at, u.id limit 1)`,
      branchCount:
        sql<number>`(select count(*) from ${branches} b where b.tenant_id = ${TENANT_ID} and b.deleted_at is null)`.mapWith(
          Number,
        ),
    })
    .from(tenants)
    .where(
      and(
        isNull(tenants.deletedAt),
        q.status ? eq(tenants.status, q.status) : undefined,
        after ? lt(tenants.id, after) : undefined,
        pat
          ? or(
              ilike(tenants.slug, pat),
              ilike(tenants.nameAr, pat),
              ilike(tenants.nameEn, pat),
              ilike(tenants.vatNumber, pat),
              ilike(tenants.crNumber, pat),
              ownerMatch,
            )
          : undefined,
      ),
    )
    .orderBy(desc(tenants.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const items: PlatformTenantListItem[] = page.map((r) => ({
    ...r,
    status: r.status as PlatformTenantListItem['status'],
    suspendedAt: iso(r.suspendedAt),
    createdAt: r.createdAt.toISOString(),
  }));
  const last = page[page.length - 1];
  return { items, nextCursor: rows.length > q.limit && last ? makeIdCursor(last.id) : null };
}

const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export async function loadUsage(tx: DbOrTx, tenantId: string): Promise<TenantUsage> {
  const t = await loadLiveTenant(tx, tenantId);
  const cutoff = addDays(businessDateOf(new Date(), t.timezone), -29);
  const count = sql<number>`count(*)`.mapWith(Number);

  const brs = await tx
    .select({ active: branches.isActive, n: count })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), isNull(branches.deletedAt)))
    .groupBy(branches.isActive);
  const devs = await tx
    .select({
      type: devices.type,
      revoked: sql<boolean>`${devices.revokedAt} is not null`,
      n: count,
    })
    .from(devices)
    .where(and(eq(devices.tenantId, tenantId), isNull(devices.deletedAt)))
    .groupBy(devices.type, sql`${devices.revokedAt} is not null`);
  const usr = await tx
    .select({ role: users.role, n: count })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), isNull(users.deletedAt), eq(users.isActive, true)))
    .groupBy(users.role);
  const inv = await tx
    .select({ type: invoices.type, n: count })
    .from(invoices)
    .where(
      and(
        eq(invoices.tenantId, tenantId),
        inArray(invoices.type, ['simplified', 'credit_note']),
        sql`${invoices.businessDate} >= ${cutoff}`,
      ),
    )
    .groupBy(invoices.type);
  const [seen] = await tx
    .select({ d: max(devices.lastSeenAt) })
    .from(devices)
    .where(eq(devices.tenantId, tenantId));
  const [push] = await tx
    .select({ d: max(syncOps.receivedAt) })
    .from(syncOps)
    .where(eq(syncOps.tenantId, tenantId));
  const [own] = await tx
    .select({ d: max(users.lastLoginAt) })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, 'owner'), isNull(users.deletedAt)));

  const byRole = Object.fromEntries(ROLES.map((r) => [r, 0])) as Record<
    (typeof ROLES)[number],
    number
  >;
  for (const r of usr) byRole[r.role as (typeof ROLES)[number]] = r.n;
  return {
    tenantId,
    asOf: new Date().toISOString(),
    branches: {
      active: brs.find((b) => b.active)?.n ?? 0,
      inactive: brs.find((b) => !b.active)?.n ?? 0,
    },
    devices: {
      pos: devs.filter((d) => d.type === 'pos' && !d.revoked).reduce((a, d) => a + d.n, 0),
      kds: devs.filter((d) => d.type === 'kds' && !d.revoked).reduce((a, d) => a + d.n, 0),
      revoked: devs.filter((d) => d.revoked).reduce((a, d) => a + d.n, 0),
    },
    users: { active: usr.reduce((a, r) => a + r.n, 0), byRole },
    invoices30d: inv.find((i) => i.type === 'simplified')?.n ?? 0,
    creditNotes30d: inv.find((i) => i.type === 'credit_note')?.n ?? 0,
    lastDeviceSeenAt: iso(seen?.d ?? null),
    lastPushAt: iso(push?.d ?? null),
    lastOwnerLoginAt: iso(own?.d ?? null),
  };
}

export const tempExpiry = (): Date => new Date(Date.now() + TEMP_PASSWORD_TTL_HOURS * 3_600_000);
