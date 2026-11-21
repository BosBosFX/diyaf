import type { Breakpoint } from '../../lib/breakpoints';

const WIDTH: Record<Breakpoint, number> = { phone: 390, tablet: 1024, desktop: 1440 };

/**
 * Stubs window.matchMedia so `useBreakpoint()` reports `bp`. Returns a restore function:
 * `const restore = mockBreakpoint('phone'); ... restore();` (call it in afterEach).
 * Only min-width queries are evaluated; listeners are inert (the tier is fixed for the test).
 */
export function mockBreakpoint(bp: Breakpoint): () => void {
  const original = window.matchMedia;
  const width = WIDTH[bp];
  window.matchMedia = ((query: string) => {
    const m = /min-width:\s*(\d+)px/.exec(query);
    return {
      matches: m ? width >= Number(m[1]) : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList;
  }) as typeof window.matchMedia;
  return () => {
    if (original) window.matchMedia = original;
    else delete (window as { matchMedia?: unknown }).matchMedia;
  };
}
