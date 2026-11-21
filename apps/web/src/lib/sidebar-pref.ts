import { useCallback, useState } from 'react';
import { useBreakpoint } from './breakpoints';

export type SidebarTier = 'tablet' | 'desktop';
export type SidebarState = 'expanded' | 'collapsed';

const DEFAULTS: Record<SidebarTier, SidebarState> = { tablet: 'collapsed', desktop: 'expanded' };
const key = (viewerId: string | null) => `diyaf.ui.sidebar:${viewerId ?? 'anon'}`;

interface Stored {
  v: 1;
  tablet?: SidebarState;
  desktop?: SidebarState;
}

function readAll(viewerId: string | null): Stored {
  try {
    const raw = localStorage.getItem(key(viewerId));
    const o = raw ? (JSON.parse(raw) as unknown) : null;
    if (o && typeof o === 'object' && (o as Stored).v === 1) return o as Stored;
  } catch {
    /* private mode, bad JSON */
  }
  return { v: 1 };
}

const valid = (x: unknown): x is SidebarState => x === 'expanded' || x === 'collapsed';

/** Never throws: any storage problem yields the tier default. */
export function readSidebarPref(viewerId: string | null, tier: SidebarTier): SidebarState {
  const v = readAll(viewerId)[tier];
  return valid(v) ? v : DEFAULTS[tier];
}

/** Writes only the given tier. Never throws. */
export function writeSidebarPref(
  viewerId: string | null,
  tier: SidebarTier,
  state: SidebarState,
): void {
  try {
    localStorage.setItem(
      key(viewerId),
      JSON.stringify({ ...readAll(viewerId), v: 1, [tier]: state }),
    );
  } catch {
    /* quota / private mode: the in-memory state still applies */
  }
}

/** Expanded/collapsed state of the current tier (phone counts as tablet; the sidebar is not shown). */
export function useSidebarState(viewerId: string | null): {
  tier: SidebarTier;
  expanded: boolean;
  toggle: () => void;
} {
  const bp = useBreakpoint();
  const tier: SidebarTier = bp === 'desktop' ? 'desktop' : 'tablet';
  const [session, setSession] = useState<Record<string, SidebarState>>({});
  const stored = readSidebarPref(viewerId, tier);
  const sk = `${viewerId ?? 'anon'}:${tier}`;
  const state = session[sk] ?? stored;
  const toggle = useCallback(() => {
    const next: SidebarState = state === 'expanded' ? 'collapsed' : 'expanded';
    writeSidebarPref(viewerId, tier, next);
    setSession((s) => ({ ...s, [sk]: next }));
  }, [state, tier, viewerId, sk]);
  return { tier, expanded: state === 'expanded', toggle };
}
