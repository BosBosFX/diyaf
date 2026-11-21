import {
  ACTIVE_ORDER_STATUSES,
  MAX_CASH_MOVEMENT,
  closeVariance,
  computeShiftReport,
  expectedCash,
  newId,
} from '@diyaf/shared';
import type {
  CashMovementDto,
  CashMovementType,
  Halalas,
  ShiftDto,
  ShiftReport,
  ShiftReportKind,
} from '@diyaf/shared';
import { db, type CloseReveal } from '../dexie';
import { enqueueOp } from '../../sync/outbox';
import { requestPush } from '../../sync/push';
import { trackRepoMutations } from './busy';
import {
  SalesError,
  findOpenShift,
  isApprover,
  loadCtx,
  nowIso,
  readDevice,
  requireOpenShift,
  salesTables,
  trimReason,
} from './sales';

/*
 * Shift repository (M3.0 contract; implemented by offline-sync-engineer in M3.3b).
 * ARCHITECTURE §12.4 and §12.6. Same rules as salesRepo (./sales.ts):
 *  - Screens (frontend-dev) never touch Dexie; they call shiftRepo (mutations) and the hooks in
 *    ./shifts-hooks.ts (reads). This module never imports React components.
 *  - Every mutation is ONE Dexie 'rw' transaction over the sales stores (salesTables() of
 *    sales.ts, plus cashMovements): read, validate, write, enqueueOp(...) in the same
 *    transaction; requestPush() after commit. Errors are SalesError (codes in SALES_ERROR_CODES,
 *    i18n `shifts.errors.<code>` / `pos.errors.<code>`).
 *  - All money math is shared (expectedCash, computeShiftReport, closeVariance).
 *  - Approver PINs are checked by the screen with salesRepo.verifyApproverPin BEFORE calling;
 *    the repo re-checks that the approver id is an active APPROVER_ROLES user (NOT_AN_APPROVER).
 * Implementation note: the private helpers of sales.ts (loadCtx, findOpenShift, salesTables,
 * readDevice) may be exported from sales.ts or moved to a `sales-internal.ts` (same owner).
 */

export interface CashMovementInput {
  type: CashMovementType;
  /** Integer halalas, 1..MAX_CASH_MOVEMENT (INVALID_AMOUNT otherwise). */
  amount: Halalas;
  /** Trimmed, 1..REASON_MAX (REASON_REQUIRED if blank). */
  reason: string;
  /** The signed-in user. */
  userId: string;
  /**
   * type 'out': REQUIRED, the approver whose PIN the screen verified (may equal userId when the
   * signed-in user is a manager) → APPROVAL_REQUIRED / NOT_AN_APPROVER. type 'in': must be null.
   */
  approvedBy: string | null;
}

/**
 * The blind-count result, shown only AFTER countedCash was entered. The first reveal of a shift
 * is persisted (meta.closeReveal) so a recount always needs the manager PIN, even after a reload.
 */
export interface ClosePreview {
  shiftId: string;
  /** shared expectedCash over this shift's local rows (signed). */
  expectedCash: number;
  countedCash: Halalas;
  /** countedCash − expectedCash (signed). */
  variance: number;
  /** The count of the shift's FIRST reveal (= countedCash on the first preview). */
  firstCount: Halalas;
  /** A reveal existed before this count and countedCash ≠ firstCount. */
  recount: boolean;
  /** variance ≠ 0 || recount → the manager PIN is required to close. */
  needsApproval: boolean;
}

export interface CloseShiftInput {
  /** The blind count (integer halalas ≥ 0, ≤ 100,000,000 = 1M SAR; INVALID_AMOUNT otherwise). */
  countedCash: Halalas;
  /** The expectedCash the screen showed (from previewClose); a different value → STALE_SHIFT. */
  expectedCash: number;
  /** The signed-in user → closedBy. Any POS role may close. */
  userId: string;
  /**
   * Required when variance ≠ 0 or when this is a recount (a reveal exists and countedCash ≠ its
   * firstCount) → APPROVAL_REQUIRED / NOT_AN_APPROVER. Stored as closeApprovedBy only when
   * variance ≠ 0 (the schemas require closeApprovedBy iff variance ≠ 0); otherwise ignored.
   */
  approvedBy: string | null;
}

export interface CloseShiftResult {
  /** The closed shift (status 'closed', version 2, zSummary set). */
  shift: ShiftDto;
  /** = shift.zSummary (for printing right away). */
  report: ShiftReport;
}

/** Max blind count: 1,000,000.00 SAR. */
const MAX_COUNTED_CASH = 100_000_000;

/** The sales stores plus cashMovements: shift mutations serialise with every sale. */
function shiftTables() {
  return [...salesTables(), db.cashMovements];
}

const byCreatedThenId = <T extends { createdAt: string; id: string }>(a: T, b: T) =>
  a.createdAt === b.createdAt
    ? a.id < b.id
      ? -1
      : a.id > b.id
        ? 1
        : 0
    : a.createdAt < b.createdAt
      ? -1
      : 1;

/** The rows of one shift that the cash and report math needs. */
async function shiftRows(shiftId: string) {
  const [orders, invoices, payments, cashMovements] = await Promise.all([
    db.orders.where('shiftId').equals(shiftId).toArray(),
    db.invoices.where('shiftId').equals(shiftId).toArray(),
    db.payments.where('shiftId').equals(shiftId).toArray(),
    db.cashMovements.where('shiftId').equals(shiftId).toArray(),
  ]);
  return { orders, invoices, payments, cashMovements };
}

async function currentExpectedCash(shift: ShiftDto): Promise<number> {
  const [payments, cashMovements] = await Promise.all([
    db.payments.where('shiftId').equals(shift.id).toArray(),
    db.cashMovements.where('shiftId').equals(shift.id).toArray(),
  ]);
  return expectedCash({
    shiftId: shift.id,
    openingFloat: shift.openingFloat,
    payments,
    cashMovements,
  });
}

/** Active (open|held|billed) orders on this device. Only this device's rows are stored. */
function countActiveOrders(): Promise<number> {
  return db.orders
    .where('status')
    .anyOf([...ACTIVE_ORDER_STATUSES])
    .count();
}

async function assertNoActiveOrders(): Promise<void> {
  const count = await countActiveOrders();
  if (count > 0) throw new SalesError('ACTIVE_ORDERS', undefined, { count });
}

function assertCountedCash(v: number): void {
  if (!Number.isSafeInteger(v) || v < 0 || v > MAX_COUNTED_CASH) {
    throw new SalesError(
      'INVALID_AMOUNT',
      `countedCash must be integer halalas in 0..${MAX_COUNTED_CASH}`,
    );
  }
}

/** meta.closeReveal of this shift; a reveal of any other (closed) shift counts as none. */
async function readReveal(shiftId: string): Promise<CloseReveal | null> {
  const r = (await db.meta.get('closeReveal'))?.value as CloseReveal | undefined;
  return r && r.shiftId === shiftId ? r : null;
}

function toPreview(
  shiftId: string,
  expected: number,
  countedCash: Halalas,
  firstCount: Halalas,
  revealedBefore: boolean,
): ClosePreview {
  const { variance } = closeVariance(expected, countedCash);
  const recount = revealedBefore && countedCash !== firstCount;
  return {
    shiftId,
    expectedCash: expected,
    countedCash,
    variance,
    firstCount,
    recount,
    needsApproval: variance !== 0 || recount,
  };
}

async function userLookup(): Promise<Map<string, { nameAr: string; nameEn: string }>> {
  const users = await db.users.toArray();
  return new Map(users.map((u) => [u.id, { nameAr: u.nameAr, nameEn: u.nameEn }]));
}

async function buildReport(
  shift: ShiftDto,
  deviceCode: string,
  kind: ShiftReportKind,
  generatedAt: string,
  close?: NonNullable<Parameters<typeof computeShiftReport>[0]['close']>,
): Promise<ShiftReport> {
  const [rows, users] = await Promise.all([shiftRows(shift.id), userLookup()]);
  return computeShiftReport({ kind, shift, deviceCode, ...rows, users, generatedAt, close });
}

async function deviceCodeFor(shift: ShiftDto): Promise<string> {
  const device = await readDevice();
  if (device && device.id === shift.deviceId) return device.code;
  return (await db.devices.get(shift.deviceId))?.code ?? device?.code ?? '';
}

export const shiftRepo = {
  /**
   * Records cash in/out on this device's open shift (offline). One transaction: NO_OPEN_SHIFT;
   * validate input (INVALID_AMOUNT, REASON_REQUIRED, APPROVAL_REQUIRED, NOT_AN_APPROVER);
   * type 'out' → CASH_OUT_EXCEEDS_DRAWER when amount > expectedCash(current rows) (decision #93);
   * row = { id: newId(), branchId, deviceId, shiftId, userId, type, amount, reason (trimmed),
   * approvedBy, businessDate: shift.businessDate, createdAt: now }; add to cashMovements; enqueue
   * `cash_movement.create` (the row minus branchId/deviceId). The shift's version is NOT bumped.
   * (An approvedBy passed with type 'in' is dropped: cash-in needs no approval.)
   */
  async addCashMovement(input: CashMovementInput): Promise<CashMovementDto> {
    const row = await db.transaction('rw', shiftTables(), async () => {
      const ctx = await loadCtx();
      const shift = await requireOpenShift(ctx);
      const { amount, type } = input;
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_CASH_MOVEMENT) {
        throw new SalesError(
          'INVALID_AMOUNT',
          `amount must be integer halalas in 1..${MAX_CASH_MOVEMENT}`,
        );
      }
      const reason = trimReason(input.reason);
      let approvedBy: string | null = null;
      if (type === 'out') {
        if (!input.approvedBy) throw new SalesError('APPROVAL_REQUIRED');
        if (!(await isApprover(input.approvedBy, { requireActive: true }))) {
          throw new SalesError('NOT_AN_APPROVER');
        }
        approvedBy = input.approvedBy;
        const expected = await currentExpectedCash(shift);
        if (amount > expected) {
          throw new SalesError('CASH_OUT_EXCEEDS_DRAWER', undefined, { expected });
        }
      }
      const m: CashMovementDto = {
        id: newId(),
        branchId: shift.branchId,
        deviceId: shift.deviceId,
        shiftId: shift.id,
        userId: input.userId,
        type,
        amount,
        reason,
        approvedBy,
        businessDate: shift.businessDate,
        createdAt: nowIso(),
      };
      await db.cashMovements.add(m);
      const { branchId: _b, deviceId: _d, ...payload } = m;
      await enqueueOp({ entity: 'cash_movement', action: 'create', payload });
      return m;
    });
    requestPush();
    return row;
  },

  /** Cash movements of a shift, by createdAt then id. */
  async listCashMovements(shiftId: string): Promise<CashMovementDto[]> {
    const rows = await db.cashMovements.where('shiftId').equals(shiftId).toArray();
    return rows.map((r) => ({ ...r, approvedBy: r.approvedBy ?? null })).sort(byCreatedThenId);
  },

  /**
   * open|held|billed orders of this device's open shift (close is blocked while > 0). Counts every
   * active order stored (all belong to this device, and only the open shift can have them), so it
   * always agrees with closeShift's ACTIVE_ORDERS check.
   */
  async getActiveOrderCount(): Promise<number> {
    return countActiveOrders();
  },

  /**
   * Blind count step 2: called only after the cashier entered countedCash. NO_OPEN_SHIFT;
   * ACTIVE_ORDERS (details { count }) when active orders exist; INVALID_AMOUNT. Returns
   * expectedCash(local rows) and closeVariance(...). The FIRST call for the open shift persists
   * meta.closeReveal { shiftId, firstCount, revealedAt } (never overwritten until the close; a
   * reveal of another shift is replaced); later calls with another count are recounts.
   */
  async previewClose(countedCash: Halalas): Promise<ClosePreview> {
    return db.transaction('rw', shiftTables(), async () => {
      const ctx = await loadCtx();
      const shift = await requireOpenShift(ctx);
      await assertNoActiveOrders();
      assertCountedCash(countedCash);
      const expected = await currentExpectedCash(shift);
      let reveal = await readReveal(shift.id);
      const existed = reveal !== null;
      if (!reveal) {
        reveal = { shiftId: shift.id, firstCount: countedCash, revealedAt: nowIso() };
        await db.meta.put({ key: 'closeReveal', value: reveal });
      }
      return toPreview(shift.id, expected, countedCash, reveal.firstCount, existed);
    });
  },

  /**
   * The persisted first reveal of the OPEN shift, recomputed now (countedCash = firstCount,
   * recount false); null when nothing was revealed for it. Lets the close screen restore the
   * revealed state after a reload or navigation. Writes nothing.
   */
  async getCloseReveal(): Promise<ClosePreview | null> {
    const device = await readDevice();
    const shift = await findOpenShift(device?.id);
    if (!shift) return null;
    const reveal = await readReveal(shift.id);
    if (!reveal) return null;
    const expected = await currentExpectedCash(shift);
    return toPreview(shift.id, expected, reveal.firstCount, reveal.firstCount, false);
  },

  /**
   * Closes the open shift (offline). One transaction:
   *  1. NO_OPEN_SHIFT; ACTIVE_ORDERS when any open|held|billed order exists (§5.4.9);
   *  2. expected = expectedCash(local rows); expected ≠ input.expectedCash → STALE_SHIFT;
   *  3. variance = countedCash − expected; variance ≠ 0 OR a recount (meta.closeReveal of this
   *     shift with firstCount ≠ countedCash) needs approvedBy (APPROVAL_REQUIRED) that is an
   *     active approver (NOT_AN_APPROVER); variance = 0 stores closeApprovedBy null;
   *  4. closedAt = now; report = computeShiftReport({ kind 'z', shift, deviceCode, the shift's
   *     orders/invoices/payments/cashMovements, users from Dexie, generatedAt = closedAt,
   *     close: { closedBy: userId, closedAt, countedCash, closeApprovedBy } });
   *  5. shift ← { status 'closed', closedBy, closedAt, expectedCash, countedCash, variance,
   *     closeApprovedBy, zSummary: report, version: stored + 1 (= 2) };
   *  6. enqueue `shift.close` { id, closedBy, closedAt, expectedCash, countedCash, variance,
   *     closeApprovedBy, zSummary, version }. meta.ticketSeq is left as is (openShift resets it);
   *     meta.closeReveal is deleted.
   */
  async closeShift(input: CloseShiftInput): Promise<CloseShiftResult> {
    const result = await db.transaction('rw', shiftTables(), async () => {
      const ctx = await loadCtx();
      const shift = await requireOpenShift(ctx);
      await assertNoActiveOrders();
      assertCountedCash(input.countedCash);
      const expected = await currentExpectedCash(shift);
      if (expected !== input.expectedCash) {
        throw new SalesError('STALE_SHIFT', undefined, { expected });
      }
      const { variance } = closeVariance(expected, input.countedCash);
      const reveal = await readReveal(shift.id);
      const recount = reveal !== null && input.countedCash !== reveal.firstCount;
      let closeApprovedBy: string | null = null;
      if (variance !== 0 || recount) {
        if (!input.approvedBy) throw new SalesError('APPROVAL_REQUIRED', undefined, { recount });
        if (!(await isApprover(input.approvedBy, { requireActive: true }))) {
          throw new SalesError('NOT_AN_APPROVER');
        }
        // The schemas allow closeApprovedBy only with a variance: a recount to 0 is verified
        // here but not stored.
        if (variance !== 0) closeApprovedBy = input.approvedBy;
      }
      const closedAt = nowIso();
      const report = await buildReport(shift, ctx.device.code, 'z', closedAt, {
        closedBy: input.userId,
        closedAt,
        countedCash: input.countedCash,
        closeApprovedBy,
      });
      const closed: ShiftDto = {
        ...shift,
        status: 'closed',
        closedBy: input.userId,
        closedAt,
        expectedCash: expected,
        countedCash: input.countedCash,
        variance,
        closeApprovedBy,
        zSummary: report,
        version: shift.version + 1,
      };
      await db.shifts.put(closed);
      await db.meta.delete('closeReveal');
      await enqueueOp({
        entity: 'shift',
        action: 'close',
        payload: {
          id: closed.id,
          closedBy: input.userId,
          closedAt,
          expectedCash: expected,
          countedCash: input.countedCash,
          variance,
          closeApprovedBy,
          zSummary: report,
          version: closed.version,
        },
      });
      return { shift: closed, report };
    });
    requestPush();
    return result;
  },

  async getShift(shiftId: string): Promise<ShiftDto | undefined> {
    const s = await db.shifts.get(shiftId);
    return s ? { ...s, closeApprovedBy: s.closeApprovedBy ?? null } : undefined;
  },

  /** The most recently closed shift of this device (by closedAt), for "reprint last Z". */
  async getLastClosedShift(): Promise<ShiftDto | undefined> {
    const device = await readDevice();
    if (!device) return undefined;
    const closed = await db.shifts
      .where('status')
      .equals('closed')
      .filter((s) => s.deviceId === device.id)
      .toArray();
    let last: ShiftDto | undefined;
    for (const s of closed) {
      if (!last || (s.closedAt ?? '') > (last.closedAt ?? '')) last = s;
    }
    return last ? { ...last, closeApprovedBy: last.closeApprovedBy ?? null } : undefined;
  },

  /**
   * kind 'x': computeShiftReport over the local rows NOW (generatedAt = now) for an OPEN shift
   *   (undefined when the shift is closed or unknown);
   * kind 'z': the stored zSummary of a CLOSED shift (never recomputed; undefined otherwise).
   * The X shows expected cash: the SCREEN requires the manager PIN unless the signed-in user is
   * an approver (decision #90); this read does not check it.
   */
  async getShiftReport(shiftId: string, kind: ShiftReportKind): Promise<ShiftReport | undefined> {
    if (kind === 'z') {
      const s = await db.shifts.get(shiftId);
      return s?.status === 'closed' ? (s.zSummary ?? undefined) : undefined;
    }
    // No explicit transaction: this runs inside useLiveQuery, where an explicit transaction
    // commits early (PrematureCommitError); liveQuery re-runs on every change of these stores.
    const s = await db.shifts.get(shiftId);
    if (!s || s.status !== 'open') return undefined;
    return buildReport(s, await deviceCodeFor(s), 'x', nowIso());
  },
};

// M6 X1 (#136): the idle auto-lock waits for these writes to settle (busy.ts whenRepoIdle).
trackRepoMutations(shiftRepo, ['addCashMovement', 'previewClose', 'closeShift']);
