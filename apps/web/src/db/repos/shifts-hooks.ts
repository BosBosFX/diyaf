import { useLiveQuery } from 'dexie-react-hooks';
import type { CashMovementDto, ShiftDto, ShiftReport, ShiftReportKind } from '@diyaf/shared';
import { shiftRepo, type ClosePreview } from './shifts';

/*
 * Live reads for the shift screens (M3.0 contract; offline-sync-engineer, M3.3b).
 * Convention as sales-hooks: `undefined` = loading; `null` = loaded, not found.
 * The bodies below are the intended implementation; they work once shiftRepo is implemented.
 */

/** A shift by id (open or closed). */
export function useShift(shiftId: string | null | undefined): ShiftDto | null | undefined {
  return useLiveQuery(
    async () => (shiftId ? ((await shiftRepo.getShift(shiftId)) ?? null) : null),
    [shiftId],
  );
}

/** Cash movements of a shift, by createdAt (the /pos/shift list). */
export function useCashMovements(
  shiftId: string | null | undefined,
): CashMovementDto[] | undefined {
  return useLiveQuery(async () => (shiftId ? shiftRepo.listCashMovements(shiftId) : []), [shiftId]);
}

/**
 * X (live, recomputed whenever a sale/refund/cash movement changes Dexie) or the stored Z.
 * null = not available (X of a closed shift, Z of an open shift, unknown id).
 */
export function useShiftReport(
  shiftId: string | null | undefined,
  kind: ShiftReportKind,
): ShiftReport | null | undefined {
  return useLiveQuery(
    async () => (shiftId ? ((await shiftRepo.getShiftReport(shiftId, kind)) ?? null) : null),
    [shiftId, kind],
  );
}

/** Active orders blocking the close (live). */
export function useActiveOrderCount(): number | undefined {
  return useLiveQuery(() => shiftRepo.getActiveOrderCount(), []);
}

/** The last closed shift of this device (reprint the last Z after the close). */
export function useLastClosedShift(): ShiftDto | null | undefined {
  return useLiveQuery(async () => (await shiftRepo.getLastClosedShift()) ?? null, []);
}

/**
 * The persisted first blind-count reveal of the open shift (null = not revealed yet), so the
 * close screen restores the revealed state after a reload; a recount then needs the PIN.
 */
export function useCloseReveal(): ClosePreview | null | undefined {
  return useLiveQuery(() => shiftRepo.getCloseReveal(), []);
}
