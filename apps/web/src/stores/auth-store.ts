import { create } from 'zustand';
import type { Me } from '../lib/types';

interface AuthState {
  /** null for an offline PIN session (local bcrypt check, no server JWT yet). */
  accessToken: string | null;
  user: Me | null;
  /** false until the first refresh attempt on load has finished */
  ready: boolean;
  setSession: (accessToken: string | null, user: Me) => void;
  clear: () => void;
  setReady: () => void;
}

// Access token lives in memory only (ARCHITECTURE §4).
export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  ready: false,
  setSession: (accessToken, user) => set({ accessToken, user }),
  clear: () => set({ accessToken: null, user: null }),
  setReady: () => set({ ready: true }),
}));
