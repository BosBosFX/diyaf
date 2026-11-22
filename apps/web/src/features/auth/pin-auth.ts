import bcrypt from 'bcryptjs';
import { getMeta } from '../../db/dexie';
import { settingsRepo, staffRepo } from '../../db/repos';
import { ApiError } from '../../lib/api-client';
import { applyToken } from '../../lib/session';
import type { Me, TokenResponse } from '../../lib/types';
import { useAuthStore } from '../../stores/auth-store';
import { deviceRequest } from '../../sync/http';
import { pullOnce } from '../../sync/pull';
import { SYNC_TIMEOUTS, isOnline } from '../../sync/reachability';
import { accessBlockedCode, markAccessBlocked } from '../../sync/access-blocked';
import { handleDeviceRevoked, isDeviceAuthLost } from '../../sync/revoked';

const invalid = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid PIN');

/**
 * Offline PIN login (ARCHITECTURE §4): check the PIN against the pulled bcrypt hash locally and
 * start a PIN session with no server JWT. A wrong PIN (or an inactive/PIN-less user) throws
 * ApiError INVALID_CREDENTIALS, which PinPad counts toward the 5-failure lockout.
 * When online (OS online AND server reachable, §14.11), a server PIN JWT is fetched in the
 * background for online-only actions.
 */
export async function pinLogin(
  userId: string,
  pin: string,
  opts: { online?: boolean } = {},
): Promise<Me> {
  const user = await staffRepo.getUser(userId);
  if (!user || !user.isActive || !user.pinHash) throw invalid();
  if (!(await bcrypt.compare(pin, user.pinHash))) throw invalid();

  const [tenant, device] = await Promise.all([settingsRepo.getTenant(), getMeta('device')]);
  const me: Me = {
    id: user.id,
    tenantId: tenant?.id ?? '',
    branchId: user.branchId,
    role: user.role,
    nameAr: user.nameAr,
    nameEn: user.nameEn,
    email: null,
    deviceId: device?.id ?? null,
    amr: 'pin',
    tenant: {
      id: tenant?.id ?? '',
      nameAr: tenant?.nameAr ?? '',
      nameEn: tenant?.nameEn ?? '',
    },
  };
  useAuthStore.getState().setSession(null, me);

  const online = opts.online ?? isOnline();
  if (online) void upgradeToServerSession(userId, pin);
  return me;
}

/**
 * Background: exchange the PIN for a server PIN JWT (device token, SYNC_TIMEOUTS.pinLoginMs; the
 * outcome reports reachability). Never throws. A 401 DEVICE_REVOKED/UNAUTHENTICATED (#118) runs
 * the revoke flow; a 403 TENANT_SUSPENDED/BRANCH_INACTIVE (§20.4) marks the device blocked (the
 * local PIN session and the binding are kept, the gate covers the screen).
 */
export async function upgradeToServerSession(userId: string, pin: string): Promise<void> {
  try {
    const tok = await deviceRequest<TokenResponse>('/auth/pin-login', {
      method: 'POST',
      body: { userId, pin },
      timeoutMs: SYNC_TIMEOUTS.pinLoginMs,
      pendingOps: false,
    });
    const cur = useAuthStore.getState().user;
    // Only if the same person is still signed in on this device.
    if (cur?.id === userId && cur.amr === 'pin') applyToken(tok);
  } catch (e) {
    if (!(e instanceof ApiError)) return;
    const blocked = accessBlockedCode(e);
    if (blocked) markAccessBlocked(blocked);
    else if (isDeviceAuthLost(e)) await handleDeviceRevoked();
    // The local hash is stale (PIN changed in the back office): refresh reference data.
    else if (e.code === 'INVALID_CREDENTIALS') void pullOnce().catch(() => undefined);
  }
}
