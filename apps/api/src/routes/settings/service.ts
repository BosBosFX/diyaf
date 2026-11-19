import type { BranchDto, SettingsDto, TenantDto, UpdateSettingsBody } from '@diyaf/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db, DbOrTx } from '../../db/client';
import { branches, tenants } from '../../db/schema';
import { assertOwnUpload, defined } from '../../lib/crud';
import { resolveBranchId } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';

export const toTenantDto = (r: typeof tenants.$inferSelect): TenantDto => ({
  id: r.id,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  vatNumber: r.vatNumber,
  crNumber: r.crNumber,
  logoUrl: r.logoUrl,
  receiptFooterAr: r.receiptFooterAr,
  receiptFooterEn: r.receiptFooterEn,
  timezone: r.timezone,
  currency: r.currency,
  discountApprovalBp: r.discountApprovalBp,
  version: r.version,
});

export const toBranchDto = (r: typeof branches.$inferSelect): BranchDto => ({
  id: r.id,
  code: r.code,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  street: r.street,
  buildingNo: r.buildingNo,
  district: r.district,
  city: r.city,
  postalCode: r.postalCode,
  additionalNo: r.additionalNo,
  phone: r.phone,
  isActive: r.isActive,
  version: r.version,
});

async function load(tx: DbOrTx, tenantId: string, branchId: string): Promise<SettingsDto> {
  const [tenant] = await tx
    .select()
    .from(tenants)
    .where(and(eq(tenants.id, tenantId), isNull(tenants.deletedAt)))
    .limit(1);
  const [branch] = await tx
    .select()
    .from(branches)
    .where(
      and(eq(branches.id, branchId), eq(branches.tenantId, tenantId), isNull(branches.deletedAt)),
    )
    .limit(1);
  if (!tenant || !branch) throw new AppError('NOT_FOUND', 'Settings not found');
  return { tenant: toTenantDto(tenant), branch: toBranchDto(branch) };
}

export async function getSettings(db: Db, auth: UserAuth, branchId?: string) {
  const branch = await resolveBranchId(db, auth, branchId);
  return load(db, auth.tenantId, branch);
}

export async function updateSettings(
  db: Db,
  auth: UserAuth,
  branchId: string | undefined,
  body: UpdateSettingsBody,
) {
  if (body.tenant && auth.branchId !== null)
    throw new AppError('FORBIDDEN', 'Tenant settings need a tenant-wide account', {
      reason: 'tenant_settings',
    });
  assertOwnUpload(body.tenant?.logoUrl, auth.tenantId, 'logoUrl');
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const branch = await resolveBranchId(tx, auth, branchId);

    if (body.tenant) {
      const { version, ...fields } = body.tenant;
      const rows = await tx
        .update(tenants)
        .set({ ...defined(fields), version: sql`${tenants.version} + 1`, changeSeq })
        .where(
          and(
            eq(tenants.id, auth.tenantId),
            isNull(tenants.deletedAt),
            eq(tenants.version, version),
          ),
        )
        .returning({ id: tenants.id });
      if (rows.length === 0) await versionConflict(tx, 'tenant', auth.tenantId, branch);
    }
    if (body.branch) {
      const { version, ...fields } = body.branch;
      const rows = await tx
        .update(branches)
        .set({ ...defined(fields), version: sql`${branches.version} + 1`, changeSeq })
        .where(
          and(
            eq(branches.id, branch),
            eq(branches.tenantId, auth.tenantId),
            isNull(branches.deletedAt),
            eq(branches.version, version),
          ),
        )
        .returning({ id: branches.id });
      if (rows.length === 0) await versionConflict(tx, 'branch', auth.tenantId, branch);
    }
    return load(tx, auth.tenantId, branch);
  });
}

async function versionConflict(
  tx: DbOrTx,
  section: 'tenant' | 'branch',
  tenantId: string,
  branchId: string,
): Promise<never> {
  const [row] =
    section === 'tenant'
      ? await tx.select({ v: tenants.version }).from(tenants).where(eq(tenants.id, tenantId))
      : await tx
          .select({ v: branches.version })
          .from(branches)
          .where(and(eq(branches.id, branchId), eq(branches.tenantId, tenantId)));
  if (!row) throw new AppError('NOT_FOUND', 'Settings not found');
  throw new AppError('VERSION_CONFLICT', 'Version conflict', {
    currentVersion: row.v,
    section,
  });
}
