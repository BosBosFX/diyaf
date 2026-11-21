import { useSyncExternalStore } from 'react';

export type Breakpoint = 'phone' | 'tablet' | 'desktop';
/** = Tailwind `md` and `xl`. Decided by width only, never by orientation or user agent. */
export const BREAKPOINT_PX = { tablet: 768, desktop: 1280 } as const;

const QUERIES = {
  tablet: `(min-width: ${BREAKPOINT_PX.tablet}px)`,
  desktop: `(min-width: ${BREAKPOINT_PX.desktop}px)`,
} as const;

const hasMatchMedia = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function';

/** No matchMedia (jsdom) -> 'desktop', so existing tests keep the current markup. */
export function getBreakpoint(): Breakpoint {
  if (!hasMatchMedia()) return 'desktop';
  if (window.matchMedia(QUERIES.desktop).matches) return 'desktop';
  if (window.matchMedia(QUERIES.tablet).matches) return 'tablet';
  return 'phone';
}

function subscribe(cb: () => void) {
  if (!hasMatchMedia()) return () => {};
  const lists = [window.matchMedia(QUERIES.tablet), window.matchMedia(QUERIES.desktop)];
  lists.forEach((l) => l.addEventListener?.('change', cb));
  return () => lists.forEach((l) => l.removeEventListener?.('change', cb));
}

export function useBreakpoint(): Breakpoint {
  return useSyncExternalStore(subscribe, getBreakpoint, () => 'desktop');
}
