import { PENDING_OPS_HEADER } from '@diyaf/shared';
import { db } from '../db/dexie';
import { API_BASE, ApiError } from '../lib/api-client';
import type { ErrorCode } from '../lib/types';
import { useDeviceStore } from '../stores/device-store';

/*
 * Device-authenticated requests for /sync/pull and /sync/push. Same error mapping as
 * lib/api-client `request` (ApiError, code NETWORK on a transport failure), plus the
 * `x-diyaf-pending-ops` header (ARCHITECTURE §5.4.12/§5.4.13, decision #62).
 */

/** outbox + outboxFailed rows: what the device still has to get onto the server. */
export async function pendingOpsCount(): Promise<number> {
  const [a, b] = await Promise.all([db.outbox.count(), db.outboxFailed.count()]);
  return a + b;
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const j = (await res.json()) as {
      error?: { code?: ErrorCode; message?: string; details?: unknown; requestId?: string };
    };
    if (j.error) {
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
  return new ApiError(res.status, res.status >= 500 ? 'INTERNAL' : 'UNKNOWN', res.statusText);
}

export async function deviceRequest<T>(
  path: string,
  opts: { method?: 'GET' | 'POST'; body?: unknown; token?: string } = {},
): Promise<T> {
  const token = opts.token ?? useDeviceStore.getState().deviceToken;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    headers[PENDING_OPS_HEADER] = String(await pendingOpsCount());
  } catch {
    /* the header is advisory: never fail a sync request over it */
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      credentials: 'same-origin',
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
