import { create } from 'zustand';
import { ApiError } from '../lib/api-client';

/** Reactive sync status for the UI. M2.3 adds pending/failed outbox counts here. */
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
}

const initial: SyncStatus = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  pulling: false,
  lastPulledAt: null,
  error: null,
  revoked: false,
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
