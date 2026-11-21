import { createContext, useContext, useEffect } from 'react';

/** AppShell provides this so it can pad the content region while a FAB is on screen. */
export const FabPresenceContext = createContext<((present: boolean) => void) | null>(null);

export function useRegisterFab(active: boolean) {
  const register = useContext(FabPresenceContext);
  useEffect(() => {
    if (!register || !active) return;
    register(true);
    return () => register(false);
  }, [register, active]);
}
