import {
  PENDING_OPS_HEADER,
  SYNC_OP_KINDS,
  syncOpSchema,
  type OpResult,
  type PushRequest,
  type PushResponse,
  type SyncOp,
  type SyncOpEnvelope,
  type SyncOpErrorCode,
} from '@diyaf/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Db, Tx } from '../../db/client';
import { devices, syncOps } from '../../db/schema';
import type { DeviceAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { publishDomainEvent, type DomainEvent } from '../../services/events';
import {
  applyOrderRefund,
  applyOrderSettle,
  applyOrderUpsert,
  applyShiftOpen,
} from './push-orders';
import { applyCashMovementCreate, applyShiftClose } from './push-shifts';
import { isTransientError, OpRejected, pgInfo, type OpOutcome } from './push-support';

/** Parses `x-diyaf-pending-ops`: a non-negative integer, else ignored (decision #62). */
export function parsePendingOps(header: string | string[] | undefined): number | null {
  const v = Array.isArray(header) ? header[0] : header;
  if (v === undefined || !/^\d{1,9}$/.test(v.trim())) return null;
  return Number(v.trim());
}
export const pendingOpsOf = (headers: Record<string, string | string[] | undefined>) =>
  parsePendingOps(headers[PENDING_OPS_HEADER]);

/** Bookkeeping like last_seen_at: no change_seq bump, never fails the request. */
export async function recordPendingOps(
  db: Db,
  dev: DeviceAuth,
  count: number | null,
  log?: FastifyBaseLogger,
): Promise<void> {
  if (count === null) return;
  try {
    await db
      .update(devices)
      .set({ pendingOps: count, pendingReportedAt: new Date() })
      .where(and(eq(devices.id, dev.deviceId), eq(devices.tenantId, dev.tenantId)));
  } catch (err) {
    log?.warn({ err }, 'could not store pending ops');
  }
}

type Ctx = Pick<DeviceAuth, 'tenantId' | 'branchId' | 'deviceId'>;

/** Dispatch by (entity, action). */
async function apply(tx: Tx, ctx: Ctx, op: SyncOp): Promise<OpOutcome> {
  switch (op.action) {
    case 'open':
      return applyShiftOpen(tx, ctx, op.payload);
    case 'upsert':
      return applyOrderUpsert(tx, ctx, op.payload);
    case 'settle':
      return applyOrderSettle(tx, ctx, op.payload);
    case 'refund':
      return applyOrderRefund(tx, ctx, op.payload);
    case 'close':
      return applyShiftClose(tx, ctx, op.payload);
    case 'create':
      return applyCashMovementCreate(tx, ctx, op.payload);
  }
}

type Done = { result: OpResult; events: DomainEvent[] };

const rejected = (opId: string, code: SyncOpErrorCode, message: string): OpResult => ({
  opId,
  status: 'rejected',
  error: { code, message },
});

async function recordOp(
  tx: Tx,
  dev: Ctx,
  env: SyncOpEnvelope,
  status: 'applied' | 'stale' | 'rejected',
  extra: { errorCode?: string; result?: unknown } = {},
): Promise<void> {
  await tx.insert(syncOps).values({
    deviceId: dev.deviceId,
    opId: env.opId,
    tenantId: dev.tenantId,
    entity: env.entity,
    action: env.action,
    status,
    errorCode: extra.errorCode ?? null,
    result: extra.result ?? null,
    clientTs: new Date(env.clientTs),
  });
}

/**
 * One op in ONE transaction (§5.3 step 3): per-device advisory lock (serialises pushes of the same
 * device), duplicate lookup, validation, apply inside a savepoint (a business rejection rolls back
 * only the op's writes), then the sync_ops row. Throws on anything unexpected: the caller treats it
 * as transient and stops the batch.
 */
async function processOp(
  db: Db,
  dev: DeviceAuth,
  env: SyncOpEnvelope,
  log?: FastifyBaseLogger,
  requestId?: string,
): Promise<Done> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${dev.deviceId}, 0))`);

    // 1. duplicate?
    const [prev] = await tx
      .select({ status: syncOps.status, errorCode: syncOps.errorCode, result: syncOps.result })
      .from(syncOps)
      .where(and(eq(syncOps.deviceId, dev.deviceId), eq(syncOps.opId, env.opId)))
      .limit(1);
    if (prev) {
      if (prev.status === 'rejected') {
        const message =
          (prev.result as { message?: string } | null)?.message ?? prev.errorCode ?? '';
        return {
          result: rejected(
            env.opId,
            (prev.errorCode ?? 'VALIDATION_FAILED') as SyncOpErrorCode,
            message,
          ),
          events: [],
        };
      }
      return { result: { opId: env.opId, status: 'duplicate' }, events: [] };
    }

    const reject = async (code: SyncOpErrorCode, message: string): Promise<Done> => {
      await recordOp(tx, dev, env, 'rejected', { errorCode: code, result: { message } });
      return { result: rejected(env.opId, code, message), events: [] };
    };

    // 2. validate
    if (!SYNC_OP_KINDS.some((k) => k.entity === env.entity && k.action === env.action))
      return reject('UNKNOWN_OP', `unknown op ${env.entity}.${env.action}`);
    const parsed = syncOpSchema.safeParse(env);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.join('.') ?? '';
      return reject(
        'VALIDATION_FAILED',
        `${path ? `${path}: ` : ''}${issue?.message ?? 'invalid'}`,
      );
    }

    // 3. apply in a savepoint
    let outcome: OpOutcome;
    try {
      outcome = await tx.transaction((sp) => apply(sp, dev, parsed.data));
    } catch (err) {
      if (err instanceof OpRejected) return reject(err.code, err.message);
      // Decision #77: only connection-level / retryable errors stop the batch.
      if (isTransientError(err)) throw err;
      const pg = pgInfo(err);
      if (pg.code?.startsWith('23'))
        return reject('VALIDATION_FAILED', `constraint violated: ${pg.constraint ?? pg.code}`);
      if (pg.code?.startsWith('22')) return reject('VALIDATION_FAILED', `invalid data: ${pg.code}`);
      log?.error({ err, opId: env.opId }, 'op failed with an unexpected error');
      return reject('INTERNAL_OP_ERROR', `internal error, request ${requestId ?? 'n/a'}`);
    }
    if (outcome.warnings && outcome.warnings.length > 0)
      log?.warn({ opId: env.opId, warnings: outcome.warnings }, 'fiscal op applied with warnings');
    const result: Record<string, unknown> = {};
    if (outcome.serverVersion !== undefined) result.serverVersion = outcome.serverVersion;
    if (outcome.warnings && outcome.warnings.length > 0) result.warnings = outcome.warnings;
    await recordOp(tx, dev, env, outcome.status, {
      ...(Object.keys(result).length > 0 ? { result } : {}),
    });
    return {
      result: {
        opId: env.opId,
        status: outcome.status,
        ...(outcome.status === 'stale' && outcome.serverVersion !== undefined
          ? { serverVersion: outcome.serverVersion }
          : {}),
      },
      events: outcome.events,
    };
  });
}

/**
 * POST /sync/push: ops are applied sequentially in array order. A transient (unexpected) error
 * stops the batch: that op and all later ones come back `not_processed`.
 * Returns the number of ops whose result lets the device drop them from its outbox.
 */
export async function push(
  db: Db,
  dev: DeviceAuth,
  body: PushRequest,
  log?: FastifyBaseLogger,
  requestId?: string,
): Promise<{ response: PushResponse; settled: number; processedAny: boolean }> {
  const results: OpResult[] = [];
  let halted = false;
  let processedAny = false;
  for (const env of body.ops) {
    if (halted) {
      results.push({ opId: env.opId, status: 'not_processed' });
      continue;
    }
    try {
      const done = await processOp(db, dev, env, log, requestId);
      results.push(done.result);
      processedAny = true;
      // After commit only. A listener failure must never turn a committed op into an error.
      for (const e of done.events) publishDomainEvent(e);
    } catch (err) {
      halted = true;
      log?.error({ err, opId: env.opId }, 'push stopped on a transient error');
      results.push({ opId: env.opId, status: 'not_processed' });
    }
  }
  const settled = results.filter((r) =>
    ['applied', 'duplicate', 'stale'].includes(r.status),
  ).length;
  return {
    response: { results, serverTime: new Date().toISOString() },
    settled,
    processedAny,
  };
}

export function assertPushAllowed(dev: DeviceAuth, body: PushRequest): void {
  if (dev.deviceType !== 'pos') throw new AppError('FORBIDDEN', 'Only POS devices can push');
  if (body.deviceId !== dev.deviceId)
    throw new AppError('TENANT_MISMATCH', 'deviceId does not match the device token');
}
