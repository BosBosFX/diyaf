import type { AccessBlockedCode } from '@diyaf/shared';
import { create } from 'zustand';
import { ApiError } from '../lib/api-client';

/** Why the device counts as offline (§14.11): the OS says so ('device', wins) or our server is unreachable. */
export type OfflineReason = 'device' | 'server';

/**
 * Reactive sync status for the UI (`useSyncStatus(selector)`), ARCHITECTURE §11.4, §14.11.
 * Written only by apps/web/src/sync/* (offline-sync-engineer); screens only read it.
 * Offline badge: `!online`. Pending counter: `pending` (+ `failed` in a warning colour).
 */
export interface SyncStatus {
  /**
   * navigator.onLine && reachable (decision #128). The ONE flag screens read (SyncPill offline
   * badge, gating). Connectivity fields are written only by sync/reachability.ts.
   */
  online: boolean;
  /** Last verdict about our server; true until a request proves otherwise. */
  reachable: boolean;
  /** null when online; 'device' = navigator.onLine false (wins); 'server' = unreachable. */
  offlineReason: OfflineReason | null;
  pulling: boolean;
  /** ISO time of the last applied pull (device clock), restored from meta on start. */
  lastPulledAt: string | null;
  /** Last pull error, cleared by the next successful pull. */
  error: ApiError | null;
  /** Set when the server rejected the device token (#68, #118); the device binding has been cleared. */
  revoked: boolean;
  /**
   * M14 (#159): a device-token request answered 403 TENANT_SUSPENDED or BRANCH_INACTIVE. The binding,
   * outbox and every local row are KEPT; push/pull pause; a probe (GET /device/me every 60 s, on
   * `online` and on tab visible) clears it on 200. Screens read it to show the blocked gate.
   * Persisted in Dexie meta `accessBlocked` so a reload while blocked shows the gate offline.
   */
  blocked: AccessBlockedCode | null;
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

export type Connectivity = Pick<SyncStatus, 'online' | 'reachable' | 'offlineReason'>;

/** The three connectivity fields from the two inputs (pure). */
export function connectivityOf(deviceOnline: boolean, reachable: boolean): Connectivity {
  return {
    online: deviceOnline && reachable,
    reachable,
    offlineReason: !deviceOnline ? 'device' : !reachable ? 'server' : null,
  };
}

const deviceOnlineAtLoad = typeof navigator === 'undefined' || navigator.onLine !== false;

/** Everything except connectivity: what a fresh device binding starts with. */
const freshSync = (): Omit<SyncStatus, keyof Connectivity> => ({
  pulling: false,
  lastPulledAt: null,
  error: null,
  revoked: false,
  blocked: null,
  pushing: false,
  pending: 0,
  failed: 0,
  lastPushedAt: null,
  pushError: null,
});

export const useSyncStatus = create<SyncStatus>(() => ({
  ...connectivityOf(deviceOnlineAtLoad, true),
  ...freshSync(),
}));

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  return new ApiError(0, 'UNKNOWN', e instanceof Error ? e.message : String(e));
}

/**
 * Back to the initial sync state after a device wipe (§14.6): revoked false, pending/failed 0,
 * no errors or timestamps. Connectivity is a fact about the network, so it is kept.
 */
export function clearSyncStatus(): void {
  useSyncStatus.setState(freshSync());
}

/** Test helper: initial state, online and reachable. */
export function resetSyncStatus(): void {
  useSyncStatus.setState({ ...connectivityOf(true, true), ...freshSync() });
}
