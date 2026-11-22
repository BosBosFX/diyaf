import { createContext } from 'react';

/** The element AdminLayout renders at the bottom of the scroll region; StickyActionBar portals into it. */
export const ActionBarSlotContext = createContext<HTMLElement | null>(null);
