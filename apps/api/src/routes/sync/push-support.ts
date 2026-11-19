import { APPROVER_ROLES, POS_ROLES, type SyncOpErrorCode } from '@diyaf/shared';
import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Tx } from '../../db/client';
import { shifts, users } from '../../db/schema';
import type { DeviceAuth } from '../../plugins/auth';
import type { DomainEvent } from '../../services/events';
import { postEvent, type PostingEvent } from '../../services/posting';

/** A permanent, business-rule failure of one op: the op transaction rolls back and the op is recorded `rejected`. */
export class OpRejected extends Error {
  constructor(
    public readonly code: SyncOpErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'OpRejected';
  }
}

/** What a handler reports; the engine writes the sync_ops row and publishes the events after commit. */
export type OpOutcome = {
  status: 'applied' | 'stale';
  serverVersion?: number;
  warnings?: OpWarning[];
  events: DomainEvent[];
};

export type PushCtx = Pick<DeviceAuth, 'tenantId' | 'branchId' | 'deviceId'>;

export const toDate = (s: string): Date => new Date(s);
export const toDateOrNull = (s: string | null): Date | null => (s ? new Date(s) : null);
export const uniq = <T>(xs: readonly T[]): T[] => [...new Set(xs)];

/** The payload's branch/device must equal the token's (§5.4.12). */
export function assertSameDevice(ctx: PushCtx, row: { branchId: string; deviceId: string }): void {
  if (row.branchId !== ctx.branchId || row.deviceId !== ctx.deviceId)
    throw new OpRejected('DEVICE_MISMATCH', 'branchId/deviceId do not match the device token');
}

type Scoped = PgTable & { id: PgColumn; tenantId: PgColumn };

/**
 * Every id exists in the tenant (soft-deleted rows allowed: an order taken offline must still sync
 * after a menu change). `extra` narrows further (e.g. the device's branch for tables).
 */
export async function assertExist(
  tx: Tx,
  table: Scoped,
  ids: readonly string[],
  ctx: PushCtx,
  what: string,
  extra?: SQL,
): Promise<void> {
  const unique = uniq(ids);
  if (unique.length === 0) return;
  const [row] = await tx
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(table)
    .where(and(inArray(table.id, unique), eq(table.tenantId, ctx.tenantId), extra));
  if ((row?.n ?? 0) !== unique.length) throw new OpRejected('NOT_FOUND', `${what} not found`);
}

type UserRule = { approver?: boolean; liveActive?: boolean; pos?: boolean };

/** A recorded anomaly on an applied fiscal op (decisions #80-#82); stored in sync_ops.result.warnings. */
export type OpWarning = { code: string; field?: string; userId?: string; detail?: string };

/**
 * User refs (§5.4.12): exist in the tenant with branch null or the device's branch; soft-deleted or
 * inactive users are accepted unless `liveActive`. `approver` additionally needs an approver role.
 * With `warnings` (fiscal ops, decision #80) only existence in the tenant is a hard check; branch,
 * role and active failures are appended to `warnings` instead.
 */
export async function assertUsers(
  tx: Tx,
  ctx: PushCtx,
  ids: readonly (string | null)[],
  rule: UserRule = {},
  what = 'user',
  warnings?: OpWarning[],
): Promise<void> {
  const unique = uniq(ids.filter((i): i is string => i !== null));
  if (unique.length === 0) return;
  const rows = await tx
    .select({
      id: users.id,
      role: users.role,
      branchId: users.branchId,
      isActive: users.isActive,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(
      and(
        inArray(users.id, unique),
        eq(users.tenantId, ctx.tenantId),
        warnings ? undefined : or(isNull(users.branchId), eq(users.branchId, ctx.branchId)),
      ),
    );
  if (rows.length !== unique.length)
    throw new OpRejected(
      'USER_NOT_ALLOWED',
      warnings ? `${what} is not a user of this tenant` : `${what} is not a user of this branch`,
    );
  const fail = (code: string, u: { id: string }, message: string): void => {
    if (!warnings) throw new OpRejected('USER_NOT_ALLOWED', message);
    warnings.push({ code, field: what, userId: u.id });
  };
  for (const u of rows) {
    if (warnings && u.branchId !== null && u.branchId !== ctx.branchId)
      fail('USER_OTHER_BRANCH', u, `${what} is in another branch`);
    if (rule.approver && !(APPROVER_ROLES as readonly string[]).includes(u.role))
      fail('APPROVER_ROLE_CHANGED', u, `${what} is not an approver`);
    if (rule.pos && !(POS_ROLES as readonly string[]).includes(u.role))
      fail('USER_ROLE_CHANGED', u, `${what} cannot work on a POS`);
    if (rule.liveActive && (u.deletedAt !== null || !u.isActive))
      fail('USER_INACTIVE', u, `${what} is inactive`);
  }
}

/**
 * This device's OPEN shift (§5.4.12): NOT_FOUND outside the tenant, DEVICE_MISMATCH on another
 * device. With `allowClosed` (settle, refund, cash movement; decision #91) a closed shift of this
 * device is accepted and `SHIFT_CLOSED_LATE` is appended to the given warnings.
 */
export async function assertOpenShift(
  tx: Tx,
  ctx: PushCtx,
  shiftId: string,
  opts: { allowClosed?: OpWarning[] } = {},
): Promise<string> {
  const [s] = await tx
    .select({
      deviceId: shifts.deviceId,
      branchId: shifts.branchId,
      status: shifts.status,
      businessDate: shifts.businessDate,
    })
    .from(shifts)
    .where(and(eq(shifts.id, shiftId), eq(shifts.tenantId, ctx.tenantId)))
    .limit(1);
  if (!s) throw new OpRejected('NOT_FOUND', 'shift not found');
  if (s.deviceId !== ctx.deviceId || s.branchId !== ctx.branchId)
    throw new OpRejected('DEVICE_MISMATCH', 'shift belongs to another device');
  if (s.status !== 'open') {
    if (!opts.allowClosed) throw new OpRejected('SHIFT_NOT_OPEN', 'shift is not open');
    opts.allowClosed.push({ code: 'SHIFT_CLOSED_LATE', field: 'shiftId', detail: shiftId });
  }
  return s.businessDate;
}

/** Postgres error info, looking through drizzle's wrapper error. */
export function pgInfo(err: unknown): { code?: string; constraint?: string } {
  let e = err as { code?: unknown; constraint?: unknown; cause?: unknown } | undefined;
  for (let i = 0; e && i < 3; i++) {
    if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code))
      return {
        code: e.code,
        ...(typeof e.constraint === 'string' ? { constraint: e.constraint } : {}),
      };
    e = e.cause as typeof e;
  }
  return {};
}

const CONNECTION_ERRNO =
  /^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|ECONNABORTED)$/;
const CONNECTION_MSG =
  /connection terminated|connection timeout|timeout exceeded when trying to connect|client has encountered a connection error|cannot use a pool after calling end/i;

/**
 * Decision #77: transient = the batch should stop and the device retry later. Connection-level
 * errors, SQLSTATE classes 08/53/57/58, 40001, 40P01, 55P03. Everything else is deterministic.
 */
export function isTransientError(err: unknown): boolean {
  const pg = pgInfo(err);
  if (pg.code) {
    return (
      /^(08|53|57|58)/.test(pg.code) ||
      pg.code === '40001' ||
      pg.code === '40P01' ||
      pg.code === '55P03'
    );
  }
  let e = err as { code?: unknown; message?: unknown; cause?: unknown } | undefined;
  for (let i = 0; e && i < 3; i++) {
    if (typeof e.code === 'string' && CONNECTION_ERRNO.test(e.code)) return true;
    if (typeof e.message === 'string' && CONNECTION_MSG.test(e.message)) return true;
    e = e.cause as typeof e;
  }
  return false;
}

/**
 * Posts an accounting event inside the op transaction (§13.2). A `failed` outcome never rejects
 * the op (fiscal documents and drawer movements are already real, #23/#80): it adds the warning
 * `POSTING_FAILED` (detail = failure code) and the backfill retries later.
 */
export async function postWithWarning(
  tx: Tx,
  ctx: PushCtx,
  event: PostingEvent,
  warnings: OpWarning[],
): Promise<void> {
  const out = await postEvent(tx, ctx, event);
  if (out.status === 'failed')
    warnings.push({ code: 'POSTING_FAILED', field: event.sourceType, detail: out.code });
}
