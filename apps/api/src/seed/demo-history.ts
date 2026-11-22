import { DEFAULT_PIH, newId, syncOpSchema, type SyncOp } from '@diyaf/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../db/change-seq';
import type { Tx } from '../db/client';
import {
  branches,
  devices,
  invoiceCounters,
  invoices,
  itemModifierGroups,
  items,
  menuAvailability,
  modifierGroups,
  modifiers,
  orderLines,
  tables,
  tenants,
  users,
} from '../db/schema';
import { toItemDto, toLinkDto } from '../routes/items/service';
import { toModifierDto, toModifierGroupDto } from '../routes/modifier-groups/service';
import { applyOrderRefund, applyOrderSettle, applyShiftOpen } from '../routes/sync/push-orders';
import { applyCashMovementCreate, applyShiftClose } from '../routes/sync/push-shifts';
import type { OpOutcome, PushCtx } from '../routes/sync/push-support';
import { sha256Hex } from '../lib/tokens';
import { randomBytes } from 'node:crypto';
import { toTableDto } from '../routes/tables/service';
import {
  buildDemoHistory,
  DEMO_HISTORY_DEVICE_CODE,
  type DemoHistoryDeviceCode,
} from './demo-history-plan';

export interface DemoHistoryResult {
  days: number;
  invoices: number;
  creditNotes: number;
}

async function applyOp(tx: Tx, ctx: PushCtx, raw: SyncOp): Promise<void> {
  const parsed = syncOpSchema.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new Error(
      `demo history: invalid op ${raw.entity}.${raw.action}: ${i?.path.join('.')} ${i?.message}`,
    );
  }
  const op = parsed.data;
  let out: OpOutcome;
  switch (op.action) {
    case 'open':
      out = await applyShiftOpen(tx, ctx, op.payload);
      break;
    case 'settle':
      out = await applyOrderSettle(tx, ctx, op.payload);
      break;
    case 'refund':
      out = await applyOrderRefund(tx, ctx, op.payload);
      break;
    case 'create':
      out = await applyCashMovementCreate(tx, ctx, op.payload);
      break;
    case 'close':
      out = await applyShiftClose(tx, ctx, op.payload);
      break;
    default:
      throw new Error(`demo history: unsupported op ${op.entity}.${op.action}`);
  }
  if (out.status !== 'applied' || (out.warnings && out.warnings.length > 0))
    throw new Error(
      `demo history: ${op.entity}.${op.action} ${out.status} ${JSON.stringify(out.warnings ?? [])}`,
    );
}

/** Per-branch knobs of the history (M13, #151); omitted = the Riyadh/H01 defaults. */
export interface DemoHistoryOptions {
  deviceCode?: DemoHistoryDeviceCode;
  deviceName?: string;
  days?: number;
  prngSeed?: number;
  volumeBp?: number;
}

/**
 * M6 X5 (decision #134, §15.6; per branch since M13): past sales through the REAL push handlers, on
 * a seed-only revoked POS device (H01 for the first branch, H02 for the second). Runs only when
 * the tenant has no device with that code and the branch has no invoices (fresh DB or demo:reset).
 * Cashiers and the approver come from the branch's own staff; only items sellable in the branch
 * (no availability override) are sold. Returns null when skipped. Throws (rolling back the seed)
 * on any non-applied outcome or warning.
 */
export async function seedDemoHistory(
  tx: Tx,
  o: { tenantId: string; branchId: string; today: string } & DemoHistoryOptions,
): Promise<DemoHistoryResult | null> {
  const { tenantId, branchId, today } = o;
  const deviceCode = o.deviceCode ?? DEMO_HISTORY_DEVICE_CODE;
  const [h0x] = await tx
    .select({ id: devices.id })
    .from(devices)
    .where(and(eq(devices.tenantId, tenantId), eq(devices.code, deviceCode)))
    .limit(1);
  if (h0x) return null;
  const [anyInv] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(invoices)
    .where(and(eq(invoices.tenantId, tenantId), eq(invoices.branchId, branchId)));
  if ((anyInv?.n ?? 0) > 0) return null;

  const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const [branch] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
    .limit(1);
  if (!tenant || !branch) throw new Error('demo history: tenant or branch missing');

  const staff = await tx
    .select({ id: users.id, role: users.role, nameAr: users.nameAr, nameEn: users.nameEn })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.branchId, branchId),
        isNull(users.deletedAt),
        eq(users.isActive, true),
      ),
    )
    .orderBy(asc(users.createdAt), asc(users.id));
  const managerId = (
    staff.find((u) => u.role === 'manager') ?? staff.find((u) => u.role === 'admin')
  )?.id;
  const cashierIds = staff.filter((u) => u.role === 'cashier').map((u) => u.id);
  if (!managerId || cashierIds.length === 0) throw new Error('demo history: staff missing');

  // Menu availability of this branch: sell only what the branch can sell (#151).
  const offRows = await tx
    .select({ itemId: menuAvailability.itemId, categoryId: menuAvailability.categoryId })
    .from(menuAvailability)
    .where(
      and(
        eq(menuAvailability.tenantId, tenantId),
        eq(menuAvailability.branchId, branchId),
        isNull(menuAvailability.deletedAt),
        eq(menuAvailability.isAvailable, false),
      ),
    );
  const offItems = new Set(offRows.flatMap((r) => (r.itemId ? [r.itemId] : [])));
  const offCategories = new Set(offRows.flatMap((r) => (r.categoryId ? [r.categoryId] : [])));
  const itemRows = (
    await tx
      .select()
      .from(items)
      .where(and(eq(items.tenantId, tenantId), isNull(items.deletedAt), eq(items.isActive, true)))
      .orderBy(asc(items.sortOrder), asc(items.id))
  ).filter((i) => !offItems.has(i.id) && !offCategories.has(i.categoryId));
  const groupRows = await tx
    .select()
    .from(modifierGroups)
    .where(and(eq(modifierGroups.tenantId, tenantId), isNull(modifierGroups.deletedAt)))
    .orderBy(asc(modifierGroups.sortOrder), asc(modifierGroups.id));
  const modRows = await tx
    .select()
    .from(modifiers)
    .where(and(eq(modifiers.tenantId, tenantId), isNull(modifiers.deletedAt)))
    .orderBy(asc(modifiers.sortOrder), asc(modifiers.id));
  const linkRows = await tx
    .select()
    .from(itemModifierGroups)
    .where(and(eq(itemModifierGroups.tenantId, tenantId), isNull(itemModifierGroups.deletedAt)));
  const tableRows = await tx
    .select()
    .from(tables)
    .where(
      and(
        eq(tables.tenantId, tenantId),
        eq(tables.branchId, branchId),
        isNull(tables.deletedAt),
        eq(tables.isActive, true),
      ),
    )
    .orderBy(asc(tables.sortOrder), asc(tables.id));

  // Seed-only device H0x (same shape as POST /devices; token never shown).
  const deviceId = newId();
  const changeSeq = await nextChangeSeq(tx, tenantId);
  await tx.insert(devices).values({
    id: deviceId,
    tenantId,
    changeSeq,
    branchId,
    code: deviceCode,
    name: o.deviceName ?? 'سجل المبيعات التجريبي',
    type: 'pos',
    tokenHash: sha256Hex(randomBytes(32).toString('hex')),
    tokenIssuedAt: new Date(),
  });
  await tx.insert(invoiceCounters).values({
    id: newId(),
    tenantId,
    deviceId,
    lastCounter: 0,
    lastHash: DEFAULT_PIH,
  });

  const plan = buildDemoHistory({
    today,
    timeZone: tenant.timezone,
    tenant: {
      id: tenant.id,
      nameAr: tenant.nameAr,
      vatNumber: tenant.vatNumber,
      discountApprovalBp: tenant.discountApprovalBp,
    },
    branch: { id: branchId },
    device: { id: deviceId, code: deviceCode },
    ...(o.days === undefined ? {} : { days: o.days }),
    ...(o.prngSeed === undefined ? {} : { prngSeed: o.prngSeed }),
    ...(o.volumeBp === undefined ? {} : { volumeBp: o.volumeBp }),
    cashierIds,
    managerId,
    userNames: new Map(staff.map((u) => [u.id, { nameAr: u.nameAr, nameEn: u.nameEn }])),
    items: itemRows.map(toItemDto),
    modifierGroups: groupRows.map((g) => ({
      ...toModifierGroupDto(g),
      modifiers: modRows.filter((m) => m.groupId === g.id).map(toModifierDto),
    })),
    itemModifierGroups: linkRows.map(toLinkDto),
    tables: tableRows.map(toTableDto),
    newId,
  });

  const ctx: PushCtx = { tenantId, branchId, deviceId };
  let invoiceCount = 0;
  let creditNotes = 0;
  for (const day of plan.days) {
    for (const op of day.ops) {
      await applyOp(tx, ctx, op);
      if (op.action === 'settle') invoiceCount++;
      if (op.action === 'refund') creditNotes++;
    }
    // Server-owned kitchen fields (no posting impact), so history never haunts the KDS.
    for (const k of day.kitchen) {
      await tx
        .update(orderLines)
        .set({
          kitchenStatus: 'ready',
          preparingAt: new Date(k.preparingAt),
          readyAt: new Date(k.readyAt),
          servedAt: new Date(k.servedAt),
        })
        .where(and(eq(orderLines.tenantId, tenantId), eq(orderLines.id, k.lineId)));
    }
  }

  const [counter] = await tx
    .select({ lastCounter: invoiceCounters.lastCounter, lastHash: invoiceCounters.lastHash })
    .from(invoiceCounters)
    .where(and(eq(invoiceCounters.tenantId, tenantId), eq(invoiceCounters.deviceId, deviceId)))
    .limit(1);
  if (!counter || counter.lastCounter !== plan.lastCounter || counter.lastHash !== plan.lastHash)
    throw new Error('demo history: invoice chain head differs from the plan');

  // Revoke the history device (it only exists to own the history).
  const revokeSeq = await nextChangeSeq(tx, tenantId);
  await tx
    .update(devices)
    .set({ revokedAt: new Date(), changeSeq: revokeSeq, version: sql`${devices.version} + 1` })
    .where(and(eq(devices.tenantId, tenantId), eq(devices.id, deviceId)));

  return { days: plan.days.length, invoices: invoiceCount, creditNotes };
}
