import { useSyncExternalStore } from 'react';
import { BREAKPOINT_PX } from './breakpoints';

/**
 * Form factor policy (decisions #139, #140, #141). "Handset" is a property of the device screen,
 * not of the window; the window only decides whether the layout fits (`narrow`). Window height
 * plays no role. Separate from the layout tier `'phone'` in breakpoints.ts.
 */
export type DeviceClass = 'handset' | 'narrow' | 'ok';

export const DEVICE_CLASS_PX = {
  minScreenShortSide: 600,
  minWidth: BREAKPOINT_PX.tablet,
} as const;

export interface DeviceMetrics {
  screenWidth: number;
  screenHeight: number;
  viewportWidth: number;
}

const usable = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Pure. Any input missing, not finite or <= 0 (jsdom screen 0 x 0) -> 'ok'. */
export function classifyDevice(m: Partial<DeviceMetrics>): DeviceClass {
  if (!usable(m.screenWidth) || !usable(m.screenHeight) || !usable(m.viewportWidth)) return 'ok';
  const short = Math.min(Math.round(m.screenWidth), Math.round(m.screenHeight));
  if (short < DEVICE_CLASS_PX.minScreenShortSide) return 'handset';
  if (Math.round(m.viewportWidth) < DEVICE_CLASS_PX.minWidth) return 'narrow';
  return 'ok';
}

/** No window or no window.screen (SSR) -> null. */
export function readDeviceMetrics(): DeviceMetrics | null {
  if (typeof window === 'undefined' || !window.screen) return null;
  return {
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    viewportWidth: window.innerWidth,
  };
}

let cached: DeviceClass | null = null;
let installed = false;
const listeners = new Set<() => void>();

function compute(): DeviceClass {
  const m = readDeviceMetrics();
  return m ? classifyDevice(m) : 'ok';
}

function refresh(): void {
  const next = compute();
  if (next !== cached) {
    cached = next;
    listeners.forEach((l) => l());
  }
}

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const later = () => {
    requestAnimationFrame(refresh);
  };
  window.addEventListener('resize', refresh);
  window.addEventListener('orientationchange', later);
  window.screen?.orientation?.addEventListener?.('change', later);
}

export function getDeviceClass(): DeviceClass {
  if (typeof window === 'undefined') return 'ok';
  install();
  if (cached === null) cached = compute();
  return cached;
}

function subscribe(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  install();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useDeviceClass(): DeviceClass {
  return useSyncExternalStore(subscribe, getDeviceClass, () => 'ok');
}

/** Tests only: clears the cached class and the subscribers (listeners stay installed). */
export function __resetDeviceClassForTests(): void {
  cached = null;
  listeners.clear();
}
