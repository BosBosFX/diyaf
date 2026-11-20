import { db } from '../db/dexie';
import { ApiError } from '../lib/api-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { useSyncStatus } from './status';

/** Public screen shown after a revoke (no session needed). */
export const DEVICE_REVOKED_PATH = '/device-revoked';

type Handler = () => void;
let onRevoked: Handler = () => undefined;

/** The app wires navigation here (main.tsx), so sync code stays free of router imports. */
export function setDeviceRevokedHandler(fn: Handler): void {
  onRevoked = fn;
}

/**
 * True for an ApiError with status 401 and code DEVICE_REVOKED or UNAUTHENTICATED (§14.5, #118).
 * Use it only for device-token requests (pull, push, stream, /auth/pin-login, the KDS bump): there
 * an unknown token (device row gone, e.g. after demo:reset) is as final as a revoke.
 * INVALID_CREDENTIALS (wrong PIN), other 4xx, 5xx and network errors are never auth-lost.
 */
export function isDeviceAuthLost(e: unknown): boolean {
  return (
    e instanceof ApiError &&
    e.status === 401 &&
    (e.code === 'DEVICE_REVOKED' || e.code === 'UNAUTHENTICATED')
  );
}

/**
 * The server rejected the device token (401 DEVICE_REVOKED, or UNAUTHENTICATED for a token it
 * does not know, #118): drop the device binding and its
 * reference data (staff PIN hashes included), end any PIN session, then route to registration.
 * Unsynced DEV data and the outbox are kept.
 */
export async function handleDeviceRevoked(): Promise<void> {
  await useDeviceStore.getState().forget();
  if (useAuthStore.getState().user?.amr === 'pin') useAuthStore.getState().clear();
  useSyncStatus.setState({ revoked: true, pulling: false });
  onRevoked();
}

/**
 * Boot check (after the device store has loaded): no binding but unsynced ops left means the
 * device was revoked before a reload, so show the revoked screen again instead of a login.
 * Admin routes are left alone (an admin may be on the way to /device-setup).
 */
export async function isRevokedWithUnsyncedOps(): Promise<boolean> {
  if (useDeviceStore.getState().deviceToken) return false;
  const [a, b] = await Promise.all([db.outbox.count(), db.outboxFailed.count()]);
  return a + b > 0;
}

export function shouldRedirectToRevoked(pathname: string): boolean {
  return !(
    pathname === DEVICE_REVOKED_PATH ||
    pathname.startsWith('/device-setup') ||
    pathname.startsWith('/admin')
  );
}
