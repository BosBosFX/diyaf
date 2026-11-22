import { NEW_TENANT_DEFAULTS, newId, type CreateTenantBody } from '@diyaf/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { nextChangeSeq } from '../db/change-seq';
import type { DbOrTx } from '../db/client';
import { branches, kitchenStations, tenants, users } from '../db/schema';
import { AppError } from '../plugins/errors';
import { seedChartOfAccounts } from '../seed/chart-of-accounts';

/**
 * Provisions a tenant inside the caller's transaction (ARCHITECTURE §20.2, #156): tenant (active),
 * branch B01, the standard chart of accounts, one kitchen station and the owner (must change the
 * temporary password at first sign-in). No opening balances, menu, floor or devices. Everything
 * rolls back with the caller's transaction. The route writes the audit row in the same one.
 */
export async function provisionTenant(
  tx: DbOrTx,
  input: CreateTenantBody & { id: string },
  owner: { passwordHash: string; tempExpiresAt: Date },
): Promise<{ tenantId: string; branchId: string; ownerId: string; stationId: string }> {
  const email = input.owner.email;
  const [idRow] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, input.id));
  if (idRow) throw new AppError('CONFLICT', 'Record already exists', { reason: 'id_exists' });
  const [slugRow] = await tx
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, input.slug));
  if (slugRow)
    throw new AppError('CONFLICT', 'Record already exists', { reason: 'duplicate', field: 'slug' });
  const [emailRow] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, email), isNull(users.deletedAt)));
  if (emailRow)
    throw new AppError('CONFLICT', 'Record already exists', {
      reason: 'duplicate',
      field: 'owner.email',
    });

  const tenantId = input.id;
  await tx.insert(tenants).values({
    id: tenantId,
    slug: input.slug,
    status: 'active',
    nameAr: input.nameAr,
    nameEn: input.nameEn,
    vatNumber: input.vatNumber,
    crNumber: input.crNumber ?? null,
    timezone: input.timezone ?? NEW_TENANT_DEFAULTS.timezone,
    currency: NEW_TENANT_DEFAULTS.currency,
    receiptFooterAr:
      input.receiptFooterAr === undefined
        ? NEW_TENANT_DEFAULTS.receiptFooterAr
        : input.receiptFooterAr,
    receiptFooterEn:
      input.receiptFooterEn === undefined
        ? NEW_TENANT_DEFAULTS.receiptFooterEn
        : input.receiptFooterEn,
    discountApprovalBp: input.discountApprovalBp ?? NEW_TENANT_DEFAULTS.discountApprovalBp,
  });
  const changeSeq = await nextChangeSeq(tx, tenantId);
  await tx.update(tenants).set({ changeSeq }).where(eq(tenants.id, tenantId));

  const b = input.branch;
  const branchId = newId();
  await tx.insert(branches).values({
    id: branchId,
    tenantId,
    changeSeq,
    code: NEW_TENANT_DEFAULTS.firstBranchCode,
    nameAr: b.nameAr,
    nameEn: b.nameEn,
    street: b.street ?? null,
    buildingNo: b.buildingNo ?? null,
    district: b.district ?? null,
    city: b.city ?? null,
    postalCode: b.postalCode ?? null,
    additionalNo: b.additionalNo ?? null,
    phone: b.phone ?? null,
    isActive: true,
  });

  await seedChartOfAccounts(tx, tenantId);

  const stationId = newId();
  await tx.insert(kitchenStations).values({
    id: stationId,
    tenantId,
    changeSeq,
    nameAr: NEW_TENANT_DEFAULTS.station.nameAr,
    nameEn: NEW_TENANT_DEFAULTS.station.nameEn,
  });

  const ownerId = newId();
  await tx.insert(users).values({
    id: ownerId,
    tenantId,
    changeSeq,
    branchId: null,
    nameAr: input.owner.nameAr,
    nameEn: input.owner.nameEn,
    email,
    passwordHash: owner.passwordHash,
    pinHash: null,
    role: 'owner',
    isActive: true,
    mustChangePassword: true,
    tempPasswordExpiresAt: owner.tempExpiresAt,
  });
  return { tenantId, branchId, ownerId, stationId };
}
