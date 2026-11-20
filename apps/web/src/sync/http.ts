import { PENDING_OPS_HEADER } from '@diyaf/shared';
import { db } from '../db/dexie';
import { API_BASE, ApiError } from '../lib/api-client';
import type { ErrorCode } from '../lib/types';
import { useDeviceStore } from '../stores/device-store';
import { UPSTREAM_UNAVAILABLE, isUpstreamStatus, reportOutcome, withTimeout } from './reachability';

/*
 * Device-authenticated requests (/sync/pull, /sync/push, the KDS bump, /auth/pin-login). Same
 * error mapping as lib/api-client `request` (ApiError, code NETWORK on a transport failure), plus:
 *  - the `x-diyaf-pending-ops` header (ARCHITECTURE §5.4.12/§5.4.13, decision #62) on sync calls;
 *  - a timeout (§14.11): the whole request, body included, is aborted after `timeoutMs` and fails
 *    with ApiError(0, 'NETWORK', 'timeout');
 *  - a 502/503/504 without our JSON error envelope → ApiError(status, 'UPSTREAM_UNAVAILABLE');
 *  - reachability: every outcome is reported (an answer → reachable; NETWORK/timeout/upstream →
 *    unreachable), so the offline badge follows what our server actually does.
 */

/** outbox + outboxFailed rows: what the device still has to get onto the server. */
export async function pendingOpsCount(): Promise<number> {
  const [a, b] = await Promise.all([db.outbox.count(), db.outboxFailed.count()]);
  return a + b;
}

/** Shared by lib/sse: our envelope → its code; none → UPSTREAM_UNAVAILABLE for 502–504. */
export async function toError(res: Response): Promise<ApiError> {
  try {
    const j = (await res.json()) as {
      error?: { code?: ErrorCode; message?: string; details?: unknown; requestId?: string };
    };
    if (j && j.error) {
      return new ApiError(
        res.status,
        j.error.code ?? 'UNKNOWN',
        j.error.message ?? res.statusText,
        j.error.requestId,
        j.error.details,
      );
    }
  } catch {
    /* non-JSON body */
  }
  if (isUpstreamStatus(res.status)) {
    return new ApiError(res.status, UPSTREAM_UNAVAILABLE, res.statusText || 'Upstream unavailable');
  }
  return new ApiError(res.status, res.status >= 500 ? 'INTERNAL' : 'UNKNOWN', res.statusText);
}

export interface DeviceRequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  token?: string;
  /** Abort after this many ms (ApiError NETWORK 'timeout'). Default SYNC_TIMEOUTS.pullMs-like 15 s. */
  timeoutMs?: number;
  /** Send `x-diyaf-pending-ops` (sync endpoints). Default true. */
  pendingOps?: boolean;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export async function deviceRequest<T>(path: string, opts: DeviceRequestOptions = {}): Promise<T> {
  const token = opts.token ?? useDeviceStore.getState().deviceToken;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.pendingOps !== false) {
    try {
      headers[PENDING_OPS_HEADER] = String(await pendingOpsCount());
    } catch {
      /* the header is advisory: never fail a sync request over it */
    }
  }

  try {
    const out = await withTimeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, async (signal) => {
      let res: Response;
      try {
        res = await fetch(`${API_BASE}${path}`, {
          method: opts.method ?? 'GET',
          headers,
          credentials: 'same-origin',
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          signal,
        });
      } catch {
        throw new ApiError(0, 'NETWORK', 'Network error');
      }
      if (!res.ok) throw await toError(res);
      if (res.status === 204) return undefined as T;
      try {
        return (await res.json()) as T;
      } catch {
        // The connection dropped mid-body, or the body is not JSON: no usable answer.
        throw new ApiError(0, 'NETWORK', 'Invalid or interrupted response body');
      }
    });
    reportOutcome(new ApiError(200, 'UNKNOWN', 'ok'));
    return out;
  } catch (e) {
    reportOutcome(e);
    throw e;
  }
}
