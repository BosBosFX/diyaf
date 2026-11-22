import {
  PRIVILEGED_ROLES,
  newId,
  staffRuleIssues,
  type CreateUserBody,
  type Role,
  type StaffAdminDto,
  type UpdateUserBody,
} from '@diyaf/shared';
import { and, asc, eq, isNull, ne, type SQL } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db, DbOrTx } from '../../db/client';
import { refreshTokens, users } from '../../db/schema';
import { countLive, defined, findLive, patchVersioned, softDeleteOne } from '../../lib/crud';
import { hashPassword, hashPin } from '../../lib/passwords';
import { assertBranchActive, assertOwned, resolveReportBranch } from '../../lib/scope';
import { branches } from '../../db/schema';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';

type Row = typeof users.$inferSelect;

export const toStaffAdminDto = (r: Row): StaffAdminDto => ({
  id: r.id,
  branchId: r.branchId,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  email: r.email,
  role: r.role as Role,
  isActive: r.isActive,
  hasPassword: r.passwordHash !== null,
  hasPin: r.pinHash !== null,
  lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
  version: r.version,
});

const forbidden = (reason: string, message: string) =>
  new AppError('FORBIDDEN', message, { reason });
const isPrivileged = (role: string) => (PRIVILEGED_ROLES as readonly string[]).includes(role);

/** Branch-bound actors only see and manage users of their own branch. */
const scopeOf = (auth: UserAuth): SQL | undefined =>
  auth.branchId ? eq(users.branchId, auth.branchId) : undefined;

/** The acting user, re-read from the DB so a stale JWT role cannot widen what they may do. */
async function loadActor(tx: DbOrTx, auth: UserAuth): Promise<Row> {
  const actor = await findLive(tx, users, auth.tenantId, auth.userId);
  if (!actor || !actor.isActive) throw new AppError('UNAUTHENTICATED', 'User is no longer active');
  return actor;
}

async function revokeSessions(tx: DbOrTx, tenantId: string, userId: string) {
  await tx
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(refreshTokens.tenantId, tenantId),
        eq(refreshTokens.userId, userId),
        isNull(refreshTokens.revokedAt),
      ),
    );
}

/** Another live, active owner must remain after `excludingId` stops being one. */
async function assertOtherOwner(tx: DbOrTx, tenantId: string, excludingId: string) {
  const n = await countLive(
    tx,
    users,
    tenantId,
    and(eq(users.role, 'owner'), eq(users.isActive, true), ne(users.id, excludingId)),
  );
  if (n === 0)
    throw new AppError('CONFLICT', 'The tenant must keep at least one active owner', {
      reason: 'last_owner',
    });
}

export async function listUsers(db: Db, auth: UserAuth, branchId?: string) {
  // Tenant-wide: absent -> every user, given -> users bound to that branch. Branch-bound: own branch only.
  const branch = await resolveReportBranch(db, auth, branchId);
  const rows = await db
    .select()
    .from(users)
    .where(
      and(
        eq(users.tenantId, auth.tenantId),
        isNull(users.deletedAt),
        branch ? eq(users.branchId, branch) : undefined,
      ),
    )
    .orderBy(asc(users.id));
  return rows.map(toStaffAdminDto);
}

export async function getUser(db: Db, auth: UserAuth, id: string) {
  const row = await findLive(db, users, auth.tenantId, id, scopeOf(auth));
  if (!row) throw new AppError('NOT_FOUND', 'User not found');
  return toStaffAdminDto(row);
}

export async function createUser(db: Db, auth: UserAuth, body: CreateUserBody) {
  // Hash outside the transaction: bcrypt is slow and the tenant lock must not be held meanwhile.
  const [passwordHash, pinHash] = await Promise.all([
    body.password ? hashPassword(body.password) : null,
    body.pin ? hashPin(body.pin) : null,
  ]);
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const actor = await loadActor(tx, auth);
    if (actor.role !== 'owner' && isPrivileged(body.role))
      throw forbidden('role_hierarchy', 'Only an owner can grant this role');

    let branchId: string | null;
    if (auth.branchId) {
      if (body.branchId !== undefined && body.branchId !== auth.branchId)
        throw forbidden('branch_scope', 'Branch not permitted');
      branchId = auth.branchId;
    } else {
      branchId = body.branchId ?? null;
      if (branchId) await assertOwned(tx, branches, [branchId], auth.tenantId);
    }
    if (branchId) await assertBranchActive(tx, auth.tenantId, branchId);
    const issues = staffRuleIssues({
      role: body.role,
      branchId,
      hasEmail: body.email != null,
      hasPassword: passwordHash !== null,
      hasPin: pinHash !== null,
    });
    if (issues.length > 0)
      throw new AppError('VALIDATION_FAILED', 'Request validation failed', issues);

    const [row] = await tx
      .insert(users)
      .values({
        id: body.id ?? newId(),
        tenantId: auth.tenantId,
        changeSeq,
        branchId,
        nameAr: body.nameAr,
        nameEn: body.nameEn,
        role: body.role,
        email: body.email ?? null,
        passwordHash,
        pinHash,
        isActive: body.isActive,
      })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    return toStaffAdminDto(row);
  });
}

export async function updateUser(db: Db, auth: UserAuth, id: string, body: UpdateUserBody) {
  const [newPasswordHash, newPinHash] = await Promise.all([
    body.password ? hashPassword(body.password) : undefined,
    body.pin ? hashPin(body.pin) : undefined,
  ]);
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const actor = await loadActor(tx, auth);
    const target = await findLive(tx, users, auth.tenantId, id, scopeOf(auth));
    if (!target) throw new AppError('NOT_FOUND', 'User not found');
    const self = target.id === actor.id;

    if (self) {
      if (
        (body.role !== undefined && body.role !== target.role) ||
        (body.branchId !== undefined && body.branchId !== target.branchId) ||
        body.isActive === false
      )
        throw forbidden('self_change', 'You cannot change your own role, branch or status');
    }
    if (actor.role !== 'owner') {
      if (!self && isPrivileged(target.role))
        throw forbidden('role_hierarchy', 'Only an owner can manage this user');
      if (body.role !== undefined && body.role !== target.role && isPrivileged(body.role))
        throw forbidden('role_hierarchy', 'Only an owner can grant this role');
    }
    if (auth.branchId && body.branchId !== undefined && body.branchId !== auth.branchId)
      throw forbidden('branch_scope', 'Branch not permitted');
    if (body.branchId) {
      await assertOwned(tx, branches, [body.branchId], auth.tenantId);
      if (body.branchId !== target.branchId)
        await assertBranchActive(tx, auth.tenantId, body.branchId);
    }
    if (body.version !== target.version)
      throw new AppError('VERSION_CONFLICT', 'Version conflict', {
        currentVersion: target.version,
      });

    // Merged state, with the role-change and email-removal side effects applied first.
    const role = (body.role ?? target.role) as Role;
    const clearLogin =
      body.email === null ||
      (body.role !== undefined && (role === 'cashier' || role === 'kitchen'));
    const branchId = body.branchId !== undefined ? body.branchId : target.branchId;
    const hasEmail = body.email !== undefined ? body.email !== null : !clearLogin && !!target.email;
    const hasPassword = newPasswordHash !== undefined || (!clearLogin && !!target.passwordHash);
    const hasPin = body.pin !== undefined ? body.pin !== null : !!target.pinHash;
    const issues = staffRuleIssues({ role, branchId, hasEmail, hasPassword, hasPin });
    if (issues.length > 0)
      throw new AppError('VALIDATION_FAILED', 'Request validation failed', issues);

    const losesOwner = target.role === 'owner' && (role !== 'owner' || body.isActive === false);
    if (losesOwner) await assertOtherOwner(tx, auth.tenantId, target.id);

    const set: Record<string, unknown> = defined({
      nameAr: body.nameAr,
      nameEn: body.nameEn,
      role: body.role,
      branchId: body.branchId,
      isActive: body.isActive,
      email: body.email,
      pinHash: body.pin === null ? null : newPinHash,
      passwordHash: newPasswordHash,
      // #165: a password set from Staff replaces a console-issued temporary one.
      ...(newPasswordHash !== undefined
        ? { mustChangePassword: false, tempPasswordExpiresAt: null, passwordChangedAt: new Date() }
        : {}),
    });
    if (clearLogin) {
      if (body.email === undefined) set.email = null;
      set.passwordHash = newPasswordHash ?? null;
    }
    if (body.pin === null) set.pinHash = null;
    const row = await patchVersioned(tx, users, {
      tenantId: auth.tenantId,
      id,
      version: body.version,
      changeSeq,
      set,
      label: 'User',
    });
    if (
      newPasswordHash !== undefined ||
      clearLogin ||
      (body.role !== undefined && body.role !== target.role) ||
      (body.isActive !== undefined && body.isActive !== target.isActive) ||
      (body.branchId !== undefined && body.branchId !== target.branchId)
    )
      await revokeSessions(tx, auth.tenantId, id);
    return toStaffAdminDto(row);
  });
}

export async function deleteUser(db: Db, auth: UserAuth, id: string) {
  await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const actor = await loadActor(tx, auth);
    const target = await findLive(tx, users, auth.tenantId, id, scopeOf(auth));
    if (!target) throw new AppError('NOT_FOUND', 'User not found');
    if (target.id === actor.id) throw forbidden('self_change', 'You cannot delete yourself');
    if (actor.role !== 'owner' && isPrivileged(target.role))
      throw forbidden('role_hierarchy', 'Only an owner can manage this user');
    if (target.role === 'owner') await assertOtherOwner(tx, auth.tenantId, target.id);
    await softDeleteOne(tx, users, {
      tenantId: auth.tenantId,
      changeSeq,
      id,
      label: 'User',
    });
    await revokeSessions(tx, auth.tenantId, id);
  });
}
