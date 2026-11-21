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

export interface DeviceMock {
  screenWidth: number;
  screenHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}

/**
 * Defines window.screen.width/height and window.innerWidth/innerHeight, installs a matchMedia stub
 * when there is none (min-width against `viewportWidth`) and dispatches `resize`. Returns a
 * restore function (use in afterEach).
 */
export function mockDevice(o: DeviceMock): () => void {
  const own = (obj: object, name: string) => Object.getOwnPropertyDescriptor(obj, name);
  const saved = [
    [window, 'innerWidth', own(window, 'innerWidth')],
    [window, 'innerHeight', own(window, 'innerHeight')],
    [window.screen, 'width', own(window.screen, 'width')],
    [window.screen, 'height', own(window.screen, 'height')],
  ] as const;
  const set = (obj: object, name: string, value: number) =>
    Object.defineProperty(obj, name, { configurable: true, writable: true, value });
  set(window, 'innerWidth', o.viewportWidth);
  set(window, 'innerHeight', o.viewportHeight);
  set(window.screen, 'width', o.screenWidth);
  set(window.screen, 'height', o.screenHeight);
  const hadMatchMedia = typeof window.matchMedia === 'function';
  if (!hadMatchMedia) {
    window.matchMedia = ((query: string) => {
      const m = /min-width:\s*(\d+)px/.exec(query);
      return {
        matches: m ? window.innerWidth >= Number(m[1]) : false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }) as typeof window.matchMedia;
  }
  window.dispatchEvent(new Event('resize'));
  return () => {
    for (const [obj, name, d] of saved) {
      if (d) Object.defineProperty(obj, name, d);
      else delete (obj as unknown as Record<string, unknown>)[name];
    }
    if (!hadMatchMedia) delete (window as { matchMedia?: unknown }).matchMedia;
    window.dispatchEvent(new Event('resize'));
  };
}

/** A full-screen device: the screen equals the viewport. */
export function mockViewport(width: number, height: number): () => void {
  return mockDevice({
    screenWidth: width,
    screenHeight: height,
    viewportWidth: width,
    viewportHeight: height,
  });
}
