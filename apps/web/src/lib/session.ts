import { api, refreshSession } from './api-client';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import type { Role, TokenResponse } from './types';

/** Load device token from IndexedDB and try a cookie refresh. Never throws. */
export async function bootstrapSession(): Promise<void> {
  await Promise.all([useDeviceStore.getState().load(), refreshSession()]);
  useAuthStore.getState().setReady();
}

export function applyToken(tok: TokenResponse): void {
  useAuthStore.getState().setSession(tok.accessToken, tok.user);
}

export async function logout(): Promise<void> {
  const user = useAuthStore.getState().user;
  useAuthStore.getState().clear();
  if (user?.amr === 'pwd') {
    try {
      await api.logout();
    } catch {
      /* cookie clears on next refresh failure */
    }
  }
}

export function landingFor(
  user: { role: Role; amr: 'pwd' | 'pin' } | null,
  hasDevice: boolean,
): string {
  if (!user) return hasDevice ? '/pin' : '/login';
  if (user.amr === 'pwd') {
    // Managers get a reduced back office (dashboard, reports, expenses), decision #107.
    if (user.role === 'owner' || user.role === 'admin' || user.role === 'manager') return '/admin';
    return hasDevice ? '/pin' : '/login';
  }
  return user.role === 'kitchen' ? '/kds' : '/pos';
}
