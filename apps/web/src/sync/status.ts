import { create } from 'zustand';
import { ApiError } from '../lib/api-client';

/**
 * Reactive sync status for the UI (`useSyncStatus(selector)`), ARCHITECTURE §11.3.
 * Written only by apps/web/src/sync/* (offline-sync-engineer); screens only read it.
 * Offline badge: `!online`. Pending counter: `pending` (+ `failed` in a warning colour).
 */
export interface SyncStatus {
  /** navigator.onLine as last observed (true can be optimistic; a failed fetch is the truth). */
  online: boolean;
  pulling: boolean;
  /** ISO time of the last applied pull (device clock), restored from meta on start. */
  lastPulledAt: string | null;
  /** Last pull error, cleared by the next successful pull. */
  error: ApiError | null;
  /** Set when the server answered DEVICE_REVOKED; the device binding has been cleared. */
  revoked: boolean;
  // ── push (M2.3b) ──
  pushing: boolean;
  /** Rows in `outbox` (not yet accepted by the server). Kept live from Dexie. */
  pending: number;
  /** Rows in `outboxFailed` (rejected ops, need attention). Kept live from Dexie. */
  failed: number;
  /** ISO time of the last push that got a response (device clock). */
  lastPushedAt: string | null;
  /** Last push transport error, cleared by the next successful push. */
  pushError: ApiError | null;
}

const initial: SyncStatus = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  pulling: false,
  lastPulledAt: null,
  error: null,
  revoked: false,
  pushing: false,
  pending: 0,
  failed: 0,
  lastPushedAt: null,
  pushError: null,
};

export const useSyncStatus = create<SyncStatus>(() => ({ ...initial }));

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  return new ApiError(0, 'UNKNOWN', e instanceof Error ? e.message : String(e));
}

/** Test helper. */
export function resetSyncStatus(): void {
  useSyncStatus.setState({ ...initial, online: true });
}
