import type {
  CreateTenantBody,
  CreateTenantResponse,
  OwnerPasswordResetResponse,
  PlatformAuditPage,
  PlatformAuditQuery,
  PlatformChangePasswordBody,
  PlatformTenantDetail,
  PlatformTenantsPage,
  PlatformTokenResponse,
  TenantUsage,
  UpdatePlatformTenantBody,
} from '@diyaf/shared';
import { usePlatformAuthStore } from '../stores/platform-auth-store';
import { ApiError } from './api-client';
import type { ErrorCode } from './types';

/**
 * Fetch wrapper of the platform console (ARCHITECTURE §20.6). Sends ONLY the platform token,
 * refreshes through `/platform/auth/refresh` (cookie `diyaf_prt`) and never touches the tenant
 * stores. Online only: there is no offline queue here.
 */
export const PLATFORM_BASE = '/api/v1/platform';

interface Opts {
  method?: string;
  body?: unknown;
  /** false for login/refresh (no bearer, no refresh-and-retry). */
  auth?: boolean;
  retried?: boolean;
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const j = (await res.json()) as {
      error?: { code?: ErrorCode; message?: string; details?: unknown; requestId?: string };
    };
    if (j.error)
      return new ApiError(
        res.status,
        j.error.code ?? 'UNKNOWN',
        j.error.message ?? res.statusText,
        j.error.requestId,
        j.error.details,
      );
  } catch {
    /* non-JSON body */
  }
  return new ApiError(res.status, res.status >= 500 ? 'INTERNAL' : 'UNKNOWN', res.statusText);
}

let refreshing: Promise<PlatformTokenResponse | null> | null = null;

/** Single-flight refresh: the cookie rotates on every use. Null = no valid console session. */
export function refreshPlatformSession(): Promise<PlatformTokenResponse | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${PLATFORM_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const tok = (await res.json()) as PlatformTokenResponse;
      usePlatformAuthStore.getState().setSession(tok.accessToken, tok.admin);
      return tok;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function platformRequest<T>(path: string, opts: Opts = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = opts;
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (auth) {
    const t = usePlatformAuthStore.getState().accessToken;
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  let res: Response;
  try {
    res = await fetch(`${PLATFORM_BASE}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    const err = await parseError(res);
    if (auth && err.status === 401 && !opts.retried) {
      if (await refreshPlatformSession())
        return platformRequest<T>(path, { ...opts, retried: true });
      usePlatformAuthStore.getState().clear();
    }
    throw err;
  }
  return (await res.json()) as T;
}

function qs(params: Record<string, string | number | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
}

const enc = encodeURIComponent;

export const platformApi = {
  login: (email: string, password: string) =>
    platformRequest<PlatformTokenResponse>('/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    }),
  logout: () => platformRequest<void>('/auth/logout', { method: 'POST', auth: false }),
  changePassword: (body: PlatformChangePasswordBody) =>
    platformRequest<void>('/auth/change-password', { method: 'POST', body }),
  tenants: (p: { q?: string; status?: string; cursor?: string; limit?: number }) =>
    platformRequest<PlatformTenantsPage>(`/tenants${qs(p)}`),
  tenant: (id: string) => platformRequest<PlatformTenantDetail>(`/tenants/${enc(id)}`),
  usage: (id: string) => platformRequest<TenantUsage>(`/tenants/${enc(id)}/usage`),
  createTenant: (body: CreateTenantBody) =>
    platformRequest<CreateTenantResponse>('/tenants', { method: 'POST', body }),
  updateTenant: (id: string, body: UpdatePlatformTenantBody) =>
    platformRequest<PlatformTenantDetail>(`/tenants/${enc(id)}`, { method: 'PATCH', body }),
  uploadLogo: (id: string, file: File) => {
    const body = new FormData();
    body.append('file', file);
    return platformRequest<PlatformTenantDetail>(`/tenants/${enc(id)}/logo`, {
      method: 'POST',
      body,
    });
  },
  suspend: (id: string, reason: string) =>
    platformRequest<PlatformTenantDetail>(`/tenants/${enc(id)}/suspend`, {
      method: 'POST',
      body: { reason },
    }),
  reactivate: (id: string) =>
    platformRequest<PlatformTenantDetail>(`/tenants/${enc(id)}/reactivate`, {
      method: 'POST',
      body: {},
    }),
  resetOwnerPassword: (id: string, userId: string) =>
    platformRequest<OwnerPasswordResetResponse>(
      `/tenants/${enc(id)}/owners/${enc(userId)}/reset-password`,
      { method: 'POST', body: {} },
    ),
  audit: (p: Partial<PlatformAuditQuery>) =>
    platformRequest<PlatformAuditPage>(`/audit${qs(p as Record<string, string | number>)}`),
};
