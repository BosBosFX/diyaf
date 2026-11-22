import { ACCESS_BLOCKED_CODES, type AccessBlockedCode } from '@diyaf/shared';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import type {
  DeviceType,
  ErrorCode,
  Me,
  RegisterDeviceResponse,
  StaffTile,
  TokenResponse,
} from './types';

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: ErrorCode,
    message: string,
    public requestId?: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type AuthKind = 'none' | 'user' | 'device';

interface Opts {
  method?: string;
  body?: unknown;
  auth?: AuthKind;
  /** internal: set once a TOKEN_EXPIRED retry was made */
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

/** M14 (#158-#160): 403 TENANT_SUSPENDED | BRANCH_INACTIVE means "valid credential, access blocked". */
export function isAccessBlockedCode(code: unknown): code is AccessBlockedCode {
  return (ACCESS_BLOCKED_CODES as readonly unknown[]).includes(code);
}

/** Public route slug of a blocked code: `/blocked/:reason`. */
export const BLOCKED_SLUG: Record<AccessBlockedCode, string> = {
  TENANT_SUSPENDED: 'tenant-suspended',
  BRANCH_INACTIVE: 'branch-inactive',
};

type AccessBlockedHandler = (code: AccessBlockedCode) => void;
/** Set by app/guards.tsx: end the password session and go to /blocked/:reason. */
let passwordBlockedHandler: AccessBlockedHandler = () => useAuthStore.getState().clear();
export function setPasswordAccessBlockedHandler(fn: AccessBlockedHandler): void {
  passwordBlockedHandler = fn;
}

/**
 * A blocked 403 on an authenticated request (§20.4).
 * - Password session: clear it (the query cache follows, #113) and show /blocked/:reason.
 * - PIN session or device token: the device keeps its binding and data; the sync layer shows the
 *   gate (`markAccessBlocked`). Never clears the session or the binding.
 * Dynamic import: sync/ imports this module (ApiError), so a static edge would be a cycle.
 */
function onAccessBlocked(code: AccessBlockedCode, auth: AuthKind): void {
  const me = useAuthStore.getState().user;
  if (auth === 'user' && me?.amr === 'pwd') {
    passwordBlockedHandler(code);
    return;
  }
  if (auth === 'device' || (auth === 'user' && me?.amr === 'pin')) {
    void import('../sync/access-blocked')
      .then((m) => m.markAccessBlocked(code))
      .catch(() => {
        /* the sync layer is not available: nothing to pause */
      });
  }
}

let refreshing: Promise<TokenResponse | null> | null = null;

const CHANNEL = 'diyaf-auth';
let channel: BroadcastChannel | null = null;

/**
 * Share refreshed access tokens between tabs so they skip a second refresh. Only password
 * sessions are broadcast (doRefresh); PIN logins and their JWT upgrade never are, so a PIN login
 * in one tab can't touch an admin tab. Only a tab that already holds a password session applies
 * the broadcast: a PIN tab keeps its own session (§15.2 item 6), and neither a PIN tab nor a
 * locked/logged-out tab may ever gain an admin token.
 */
export function initAuthBroadcast(): void {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (ev: MessageEvent<{ accessToken: string; user: Me }>) => {
    const d = ev.data;
    // Only a tab that already holds a password session takes it. A PIN tab, and a locked or
    // logged-out tab (e.g. after the idle lock), must never turn into an admin session.
    if (useAuthStore.getState().user?.amr !== 'pwd') return;
    if (d?.accessToken && d.user?.amr === 'pwd') {
      useAuthStore.getState().setSession(d.accessToken, d.user);
    }
  };
}

/** Test helper: closes the tab's auth channel. */
export function __closeAuthBroadcastForTests(): void {
  channel?.close();
  channel = null;
}

async function doRefresh(): Promise<TokenResponse | null> {
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      // A suspended tenant / inactive branch refuses the refresh with 403 (the cookie is cleared).
      if (res.status === 403 && useAuthStore.getState().user?.amr === 'pwd') {
        const err = await parseError(res);
        if (isAccessBlockedCode(err.code)) passwordBlockedHandler(err.code);
      }
      return null;
    }
    const tok = (await res.json()) as TokenResponse;
    useAuthStore.getState().setSession(tok.accessToken, tok.user);
    channel?.postMessage({ accessToken: tok.accessToken, user: tok.user });
    return tok;
  } catch {
    return null;
  }
}

/**
 * Single-flight per tab, and serialised across tabs with a Web Lock: the cookie is
 * rotated on every use, so two tabs refreshing with the same cookie would look like
 * token reuse to the server. A tab that waited on the lock sends the already-rotated
 * cookie, which succeeds.
 */
export function refreshSession(): Promise<TokenResponse | null> {
  refreshing ??= (async () => {
    try {
      const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
      if (!locks) return await doRefresh();
      return await locks.request('diyaf-refresh', doRefresh);
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function request<T>(path: string, opts: Opts = {}): Promise<T> {
  const { method = 'GET', body, auth = 'none' } = opts;
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  // multipart: the browser sets the Content-Type with its boundary
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (auth === 'user') {
    const t = useAuthStore.getState().accessToken;
    if (t) headers.Authorization = `Bearer ${t}`;
  } else if (auth === 'device') {
    const t = useDeviceStore.getState().deviceToken;
    if (t) headers.Authorization = `Bearer ${t}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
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
    const me = useAuthStore.getState().user;
    // PIN sessions have no refresh cookie, only retry password sessions.
    if (auth === 'user' && err.code === 'TOKEN_EXPIRED' && !opts.retried && me?.amr !== 'pin') {
      if (await refreshSession()) return request<T>(path, { ...opts, retried: true });
      useAuthStore.getState().clear();
    }
    if (err.status === 403 && isAccessBlockedCode(err.code) && auth !== 'none') {
      onAccessBlocked(err.code, auth);
    }
    throw err;
  }
  return (await res.json()) as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<TokenResponse>('/auth/login', { method: 'POST', body: { email, password } }),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    request<TokenResponse>('/auth/change-password', { method: 'POST', body, auth: 'user' }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  me: () => request<Me>('/auth/me', { auth: 'user' }),
  registerDevice: (body: { name: string; type: DeviceType; branchId?: string }) =>
    request<RegisterDeviceResponse>('/devices', { method: 'POST', body, auth: 'user' }),
  deviceStaff: () => request<{ items: StaffTile[] }>('/device/staff', { auth: 'device' }),
  pinLogin: (userId: string, pin: string) =>
    request<TokenResponse>('/auth/pin-login', {
      method: 'POST',
      body: { userId, pin },
      auth: 'device',
    }),
};
