import bcrypt from 'bcryptjs';
import { getMeta } from '../../db/dexie';
import { settingsRepo, staffRepo } from '../../db/repos';
import { ApiError, api } from '../../lib/api-client';
import { applyToken } from '../../lib/session';
import type { Me } from '../../lib/types';
import { useAuthStore } from '../../stores/auth-store';
import { pullOnce } from '../../sync/pull';
import { handleDeviceRevoked } from '../../sync/revoked';

const invalid = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid PIN');

/**
 * Offline PIN login (ARCHITECTURE §4): check the PIN against the pulled bcrypt hash locally and
 * start a PIN session with no server JWT. A wrong PIN (or an inactive/PIN-less user) throws
 * ApiError INVALID_CREDENTIALS, which PinPad counts toward the 5-failure lockout.
 * When online, a server PIN JWT is fetched in the background for online-only actions.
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

  const online = opts.online ?? (typeof navigator === 'undefined' || navigator.onLine !== false);
  if (online) void upgradeToServerSession(userId, pin);
  return me;
}

/** Background: exchange the PIN for a server PIN JWT. Never throws. */
export async function upgradeToServerSession(userId: string, pin: string): Promise<void> {
  try {
    const tok = await api.pinLogin(userId, pin);
    const cur = useAuthStore.getState().user;
    // Only if the same person is still signed in on this device.
    if (cur?.id === userId && cur.amr === 'pin') applyToken(tok);
  } catch (e) {
    if (!(e instanceof ApiError)) return;
    if (e.code === 'DEVICE_REVOKED') await handleDeviceRevoked();
    // The local hash is stale (PIN changed in the back office): refresh reference data.
    else if (e.code === 'INVALID_CREDENTIALS') void pullOnce().catch(() => undefined);
  }
}
