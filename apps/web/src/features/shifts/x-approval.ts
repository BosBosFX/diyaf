import { useAuthStore } from '../../stores/auth-store';

/**
 * In-memory X-report approvals per shift (P2-09). Screen-only gate (decision #90): nothing is
 * persisted, and every approval is dropped when the signed-in user changes (Lock / logout).
 */
const approvedShifts = new Map<string, string>();

useAuthStore.subscribe((state, prev) => {
  if (state.user?.id !== prev.user?.id) approvedShifts.clear();
});

export const rememberXApproval = (shiftId: string, approvedBy: string) =>
  void approvedShifts.set(shiftId, approvedBy);

export const hasXApproval = (shiftId: string | undefined) =>
  shiftId !== undefined && approvedShifts.has(shiftId);
