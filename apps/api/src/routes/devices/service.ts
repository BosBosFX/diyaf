import { DEFAULT_PIH, newId, type CreateDeviceBody, type DeviceDto } from '@diyaf/shared';
import { and, asc, eq, isNotNull, isNull, like, or, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db } from '../../db/client';
import {
  branches,
  devices,
  invoiceCounters,
  kitchenStations,
  tenants,
  users,
} from '../../db/schema';
import { assertOwned } from '../../lib/scope';
import { newDeviceToken, sha256Hex } from '../../lib/tokens';
import type { DeviceAuth, UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';

type DeviceRow = typeof devices.$inferSelect;

export function toDeviceDto(d: DeviceRow): DeviceDto {
  return {
    id: d.id,
    branchId: d.branchId,
    code: d.code,
    name: d.name,
    type: d.type as DeviceDto['type'],
    stationId: d.stationId,
    lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
    revokedAt: d.revokedAt?.toISOString() ?? null,
    version: d.version,
  };
}

/** Users bound to a branch only see that branch's devices. */
const branchScope = (auth: UserAuth) =>
  auth.branchId ? eq(devices.branchId, auth.branchId) : undefined;

export async function createDevice(
  db: Db,
  auth: UserAuth,
  body: CreateDeviceBody,
): Promise<{ device: DeviceDto; deviceToken: string }> {
  const deviceToken = newDeviceToken();
  const row = await db.transaction(async (tx) => {
    // Serialises device creation per tenant (and bumps the REF change counter).
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);

    let branchId: string;
    if (auth.branchId) {
      if (body.branchId && body.branchId !== auth.branchId)
        throw new AppError('FORBIDDEN', 'Branch not permitted');
      branchId = auth.branchId;
    } else if (body.branchId) {
      branchId = body.branchId;
    } else {
      // MVP: single branch.
      const [b] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(
            eq(branches.tenantId, auth.tenantId),
            isNull(branches.deletedAt),
            eq(branches.isActive, true),
          ),
        )
        .orderBy(asc(branches.createdAt))
        .limit(1);
      if (!b) throw new AppError('NOT_FOUND', 'No branch configured');
      branchId = b.id;
    }
    await assertOwned(tx, branches, [branchId], auth.tenantId);
    if (body.stationId) await assertOwned(tx, kitchenStations, [body.stationId], auth.tenantId);

    // Next free code per tenant and type. Revoked and deleted devices still hold their code (never reused).
    const prefix = body.type === 'pos' ? 'P' : 'K';
    const [{ n } = { n: 0 }] = await tx
      .select({
        n: sql<number>`coalesce(max(substring(${devices.code} from 2)::int), 0)`.mapWith(Number),
      })
      .from(devices)
      .where(and(eq(devices.tenantId, auth.tenantId), like(devices.code, `${prefix}%`)));
    const code = `${prefix}${String(n + 1).padStart(2, '0')}`;

    const id = body.id ?? newId();
    const [dev] = await tx
      .insert(devices)
      .values({
        id,
        tenantId: auth.tenantId,
        changeSeq,
        branchId,
        code,
        name: body.name,
        type: body.type,
        stationId: body.stationId ?? null,
        tokenHash: sha256Hex(deviceToken),
        tokenIssuedAt: new Date(),
      })
      .returning();
    if (!dev) throw new AppError('INTERNAL');
    await tx.insert(invoiceCounters).values({
      id: newId(),
      tenantId: auth.tenantId,
      deviceId: dev.id,
      lastCounter: 0,
      lastHash: DEFAULT_PIH,
    });
    return dev;
  });
  return { device: toDeviceDto(row), deviceToken };
}

export async function listDevices(db: Db, auth: UserAuth): Promise<DeviceDto[]> {
  const rows = await db
    .select()
    .from(devices)
    .where(and(eq(devices.tenantId, auth.tenantId), isNull(devices.deletedAt), branchScope(auth)))
    .orderBy(asc(devices.code));
  return rows.map(toDeviceDto);
}

export async function revokeDevice(db: Db, auth: UserAuth, id: string): Promise<DeviceDto> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(devices)
      .where(
        and(
          eq(devices.id, id),
          eq(devices.tenantId, auth.tenantId),
          isNull(devices.deletedAt),
          branchScope(auth),
        ),
      )
      .limit(1);
    if (!existing) throw new AppError('NOT_FOUND', 'Device not found');
    if (existing.revokedAt) return toDeviceDto(existing);
    const changeSeq = await nextChangeSeq(tx, auth.tenantId);
    const [updated] = await tx
      .update(devices)
      .set({ revokedAt: new Date(), changeSeq, version: sql`${devices.version} + 1` })
      .where(and(eq(devices.id, id), eq(devices.tenantId, auth.tenantId)))
      .returning();
    if (!updated) throw new AppError('INTERNAL');
    return toDeviceDto(updated);
  });
}

export async function getDeviceMe(db: Db, auth: DeviceAuth) {
  const [row] = await db
    .select({ device: devices, tenant: tenants, branch: branches, counter: invoiceCounters })
    .from(devices)
    .innerJoin(tenants, eq(tenants.id, devices.tenantId))
    .innerJoin(branches, eq(branches.id, devices.branchId))
    .leftJoin(
      invoiceCounters,
      and(eq(invoiceCounters.deviceId, devices.id), eq(invoiceCounters.tenantId, devices.tenantId)),
    )
    .where(and(eq(devices.id, auth.deviceId), eq(devices.tenantId, auth.tenantId)))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'Device not found');
  return {
    device: toDeviceDto(row.device),
    tenant: {
      id: row.tenant.id,
      nameAr: row.tenant.nameAr,
      nameEn: row.tenant.nameEn,
      vatNumber: row.tenant.vatNumber,
    },
    branch: {
      id: row.branch.id,
      code: row.branch.code,
      nameAr: row.branch.nameAr,
      nameEn: row.branch.nameEn,
    },
    invoiceChain: {
      lastCounter: row.counter?.lastCounter ?? 0,
      lastHash: row.counter?.lastHash ?? DEFAULT_PIH,
    },
  };
}

export async function listDeviceStaff(db: Db, auth: DeviceAuth) {
  const rows = await db
    .select({ id: users.id, nameAr: users.nameAr, nameEn: users.nameEn, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.tenantId, auth.tenantId),
        isNull(users.deletedAt),
        eq(users.isActive, true),
        isNotNull(users.pinHash),
        or(isNull(users.branchId), eq(users.branchId, auth.branchId)),
      ),
    )
    .orderBy(asc(users.nameEn));
  return rows.map((r) => ({
    ...r,
    role: r.role as 'owner' | 'admin' | 'manager' | 'cashier' | 'kitchen',
  }));
}
