import {
  BRANCH_CODE_PREFIX,
  newId,
  type BranchAdminDto,
  type BranchesList,
  type CreateBranchBody,
  type UpdateBranchBody,
} from '@diyaf/shared';
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db, DbOrTx } from '../../db/client';
import { branches, refreshTokens, shifts, users } from '../../db/schema';
import { invalidateAccessCache } from '../../lib/access';
import { publishDomainEvent } from '../../services/events';
import { defined, findLive, patchVersioned } from '../../lib/crud';
import { assertTenantWide } from '../../lib/scope';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';

type Row = typeof branches.$inferSelect;

export const toBranchAdminDto = (r: Row): BranchAdminDto => ({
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

/** A branch-bound actor only sees its own branch (404 for any other id). */
const scopeOf = (auth: UserAuth) => (auth.branchId ? eq(branches.id, auth.branchId) : undefined);

export async function listBranches(db: Db, auth: UserAuth): Promise<BranchesList> {
  const rows = await db
    .select()
    .from(branches)
    .where(and(eq(branches.tenantId, auth.tenantId), isNull(branches.deletedAt), scopeOf(auth)))
    .orderBy(asc(branches.code));
  return { items: rows.map(toBranchAdminDto) };
}

export async function getBranch(db: Db, auth: UserAuth, id: string): Promise<BranchAdminDto> {
  const row = await findLive(db, branches, auth.tenantId, id, scopeOf(auth));
  if (!row) throw new AppError('NOT_FOUND', 'Branch not found');
  return toBranchAdminDto(row);
}

export async function createBranch(
  db: Db,
  auth: UserAuth,
  body: CreateBranchBody,
): Promise<BranchAdminDto> {
  assertTenantWide(auth);
  return db.transaction(async (tx) => {
    // Serialises branch creation per tenant (and bumps the REF change counter).
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    // Next free code per tenant; deleted/inactive branches keep theirs (never reused, #149).
    const [agg] = await tx
      .select({
        n: sql<number>`coalesce(max(substring(${branches.code} from 2)::int), 0)`.mapWith(Number),
      })
      .from(branches)
      .where(eq(branches.tenantId, auth.tenantId));
    const code = `${BRANCH_CODE_PREFIX}${String((agg?.n ?? 0) + 1).padStart(2, '0')}`;
    const [row] = await tx
      .insert(branches)
      .values({
        id: body.id ?? newId(),
        tenantId: auth.tenantId,
        changeSeq,
        code,
        nameAr: body.nameAr,
        nameEn: body.nameEn,
        street: body.street ?? null,
        buildingNo: body.buildingNo ?? null,
        district: body.district ?? null,
        city: body.city ?? null,
        postalCode: body.postalCode ?? null,
        additionalNo: body.additionalNo ?? null,
        phone: body.phone ?? null,
        isActive: true,
      })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    return toBranchAdminDto(row);
  });
}

async function assertCanDeactivate(tx: DbOrTx, tenantId: string, branchId: string) {
  const [others] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(branches)
    .where(
      and(
        eq(branches.tenantId, tenantId),
        isNull(branches.deletedAt),
        eq(branches.isActive, true),
        ne(branches.id, branchId),
      ),
    );
  if ((others?.n ?? 0) === 0)
    throw new AppError('CONFLICT', 'The tenant must keep at least one active branch', {
      reason: 'last_branch',
    });
  const [sh] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(shifts)
    .where(
      and(
        eq(shifts.tenantId, tenantId),
        eq(shifts.branchId, branchId),
        isNull(shifts.deletedAt),
        eq(shifts.status, 'open'),
      ),
    );
  const dependants: Record<string, number> = {};
  if ((sh?.n ?? 0) > 0) dependants.shifts = sh?.n ?? 0;
  if (Object.keys(dependants).length > 0)
    throw new AppError('CONFLICT', 'Branch has dependants', {
      reason: 'has_dependants',
      dependants,
    });
}

export async function updateBranch(
  db: Db,
  auth: UserAuth,
  id: string,
  body: UpdateBranchBody,
): Promise<BranchAdminDto> {
  // A branch-bound actor may not (de)activate branches, whatever the target.
  if (body.isActive !== undefined) assertTenantWide(auth);
  let activeChanged = false;
  const result = await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const current = await findLive(tx, branches, auth.tenantId, id, scopeOf(auth));
    if (!current) throw new AppError('NOT_FOUND', 'Branch not found');
    if (current.version !== body.version)
      throw new AppError('VERSION_CONFLICT', 'Version conflict', {
        currentVersion: current.version,
      });
    if (body.isActive === false && current.isActive)
      await assertCanDeactivate(tx, auth.tenantId, id);
    const { version, ...fields } = body;
    const row = await patchVersioned(tx, branches, {
      tenantId: auth.tenantId,
      id,
      version,
      changeSeq,
      set: defined(fields),
      scope: scopeOf(auth),
      label: 'Branch',
    });
    if (body.isActive !== undefined && body.isActive !== current.isActive) {
      activeChanged = true;
      // #160: users bound to a deactivated branch lose their sessions; devices are never revoked.
      if (body.isActive === false)
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(refreshTokens.tenantId, auth.tenantId),
              isNull(refreshTokens.revokedAt),
              sql`${refreshTokens.userId} in (select id from ${users} where tenant_id = ${auth.tenantId} and branch_id = ${id})`,
            ),
          );
    }
    return toBranchAdminDto(row);
  });
  if (activeChanged) {
    invalidateAccessCache(auth.tenantId);
    if (body.isActive === false)
      publishDomainEvent({ type: 'access.blocked', tenantId: auth.tenantId, branchId: id });
  }
  return result;
}
