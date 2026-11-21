import { api, refreshSession } from './api-client';
import { installPinSessionPersistence, restorePinSession } from '../features/auth/pin-session';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import type { Role, TokenResponse } from './types';

/**
 * Boot (ARCHITECTURE §15.2 item 5, #132): PIN-session persistence → device store load (Dexie) →
 * restore this tab's PIN session → only if nothing was restored, the cookie refresh → ready.
 * A tab that holds a PIN session never turns into an admin session on reload. Never throws.
 */
export async function bootstrapSession(): Promise<void> {
  try {
    installPinSessionPersistence();
  } catch {
    /* the session just won't survive a reload */
  }
  await useDeviceStore.getState().load();
  const restored = await restorePinSession();
  if (!restored) {
    try {
      await refreshSession();
    } catch {
      /* no admin session */
    }
  }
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
