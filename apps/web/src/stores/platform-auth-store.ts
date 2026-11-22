import { create } from 'zustand';
import type { PlatformAdminMe } from '@diyaf/shared';

/**
 * Console session (ARCHITECTURE §20.6). Memory only, and completely separate from the tenant
 * `auth-store`: a tenant token never lands here and the platform token never reaches tenant code.
 */
interface PlatformAuthState {
  accessToken: string | null;
  admin: PlatformAdminMe | null;
  /** True once the first silent refresh attempt (cookie) finished, successful or not. */
  ready: boolean;
  setSession: (accessToken: string, admin: PlatformAdminMe) => void;
  setReady: () => void;
  clear: () => void;
}

export const usePlatformAuthStore = create<PlatformAuthState>((set) => ({
  accessToken: null,
  admin: null,
  ready: false,
  setSession: (accessToken, admin) => set({ accessToken, admin, ready: true }),
  setReady: () => set({ ready: true }),
  clear: () => set({ accessToken: null, admin: null, ready: true }),
}));
