import { QueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../stores/auth-store';

/** The app's single TanStack Query client (back-office data only; the POS/KDS read Dexie). */
export const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } },
});

/**
 * Choke point for stale-data leaks: whenever the signed-in user changes (login, logout, forced
 * logout on 401/refresh failure, cross-tab session broadcast) the cache is dropped, so one user's
 * reports, branch list and accounts never show for the next user on the same tab. A token refresh
 * for the same user keeps the id and keeps the cache.
 */
export function clearCacheOnUserChange(): () => void {
  return useAuthStore.subscribe((state, prev) => {
    if (state.user?.id !== prev.user?.id) queryClient.clear();
  });
}

clearCacheOnUserChange();
