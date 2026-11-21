import { useCallback, useSyncExternalStore } from 'react';
import { useDeviceClass, type DeviceClass } from './device-class';

/** Chromium's event (not in lib.dom). Recognised by shape, never `instanceof`. */
export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: readonly string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
  prompt(): Promise<unknown>;
}

const isPromptEvent = (e: Event): e is BeforeInstallPromptEvent =>
  typeof (e as Partial<BeforeInstallPromptEvent>).prompt === 'function';

const INSTALLED_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)',
  '(display-mode: minimal-ui)',
] as const;
const COARSE_QUERY = '(pointer: coarse)';

const hasWindow = () => typeof window !== 'undefined';

function mq(win: Window | undefined, q: string): boolean {
  try {
    return !!win?.matchMedia?.(q)?.matches;
  } catch {
    return false;
  }
}

/** Installed = running as an app (display-mode or iOS navigator.standalone). No matchMedia -> false. */
export function isRunningInstalled(win: Window | undefined = hasWindow() ? window : undefined) {
  if (!win) return false;
  if (INSTALLED_QUERIES.some((q) => mq(win, q))) return true;
  return (win.navigator as { standalone?: boolean } | undefined)?.standalone === true;
}

/** iPhone/iPad/iPod in the UA, or iPadOS desktop mode (Macintosh + touch). A capability check. */
export function isIosLike(nav: { userAgent: string; maxTouchPoints?: number }): boolean {
  const ua = nav.userAgent ?? '';
  if (/iPhone|iPad|iPod/.test(ua)) return true;
  return /Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1;
}

export type InstallFormFactor = 'handset' | 'tablet' | 'desktop';

/** touch = ios || coarse. !touch -> desktop; else handset class -> handset; else tablet. */
export function classifyInstallFormFactor(i: {
  deviceClass: DeviceClass;
  ios: boolean;
  coarse: boolean;
}): InstallFormFactor {
  if (!i.ios && !i.coarse) return 'desktop';
  return i.deviceClass === 'handset' ? 'handset' : 'tablet';
}

export type InstallMethod = 'native' | 'ios' | 'manual';
export type InstallSurface = 'backoffice' | 'pin' | 'login';
export const INSTALL_DISMISS_KEY = 'diyaf.ui.installDismissedAt';
export const INSTALL_DISMISS_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export interface InstallSnapshot {
  installed: boolean;
  method: InstallMethod;
  ios: boolean;
  coarse: boolean;
  dismissedAt: number | null;
  howTo: null | 'ios' | 'manual';
}

// ---------------------------------------------------------------- dismissal memory

export function readDismissedAt(): number | null {
  try {
    const raw = localStorage.getItem(INSTALL_DISMISS_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { v?: unknown; at?: unknown } | null;
    if (!v || v.v !== 1 || typeof v.at !== 'number' || !Number.isFinite(v.at)) return null;
    return v.at;
  } catch {
    return null;
  }
}

export function writeDismissedAt(now: number): void {
  try {
    localStorage.setItem(INSTALL_DISMISS_KEY, JSON.stringify({ v: 1, at: now }));
  } catch {
    /* storage unavailable: the in-memory copy still hides the banner */
  }
}

/** Dismissed iff 0 <= now - at < TTL (a future `at` counts as expired). */
export function isDismissed(at: number | null, now: number): boolean {
  return at !== null && now - at >= 0 && now - at < INSTALL_DISMISS_TTL_MS;
}

// ---------------------------------------------------------------- visibility rules

/** Where a banner may show: the back office and /login on phones and tablets, /pin on tablets. */
export function surfaceAllows(surface: InstallSurface, ff: InstallFormFactor): boolean {
  if (surface === 'pin') return ff === 'tablet';
  return ff !== 'desktop';
}

/**
 * menu: the permanent back-office item, on every form factor (desktop browsers get it too, #143).
 * banner: touch devices only, and only when there is something to launch (native event or iOS).
 */
export function installVisibility(i: {
  surface: InstallSurface;
  ff: InstallFormFactor;
  installed: boolean;
  method: InstallMethod;
  dismissed: boolean;
}): { menu: boolean; banner: boolean } {
  const menu = !i.installed && i.surface === 'backoffice';
  const banner =
    !i.installed && surfaceAllows(i.surface, i.ff) && !i.dismissed && i.method !== 'manual';
  return { menu, banner };
}

// ---------------------------------------------------------------- the store

let deferred: BeforeInstallPromptEvent | null = null;
let installedThisSession = false;
let howTo: null | 'ios' | 'manual' = null;
let dismissedAt: number | null = null;
let dismissedLoaded = false;
let snap: InstallSnapshot | null = null;
let initialised = false;
const listeners = new Set<() => void>();

function build(): InstallSnapshot {
  if (!dismissedLoaded) {
    dismissedAt = readDismissedAt();
    dismissedLoaded = true;
  }
  const win = hasWindow() ? window : undefined;
  const ios = win ? isIosLike(win.navigator) : false;
  return {
    installed: isRunningInstalled(win) || installedThisSession,
    method: deferred ? 'native' : ios ? 'ios' : 'manual',
    ios,
    coarse: mq(win, COARSE_QUERY),
    dismissedAt,
    howTo,
  };
}

function notify(): void {
  snap = build();
  listeners.forEach((l) => l());
}

export function getInstallSnapshot(): InstallSnapshot {
  if (!snap) snap = build();
  return snap;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** main.tsx, once, before render. Idempotent. */
export function initInstallPrompt(): void {
  if (initialised || !hasWindow()) return;
  initialised = true;
  window.addEventListener('beforeinstallprompt', (e) => {
    if (!isPromptEvent(e)) return;
    e.preventDefault();
    deferred = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installedThisSession = true;
    deferred = null;
    notify();
  });
  for (const q of [...INSTALLED_QUERIES, COARSE_QUERY]) {
    try {
      window.matchMedia?.(q)?.addEventListener?.('change', notify);
    } catch {
      /* ignore */
    }
  }
  snap = build();
}

function openHowTo(kind: 'ios' | 'manual'): void {
  howTo = kind;
  notify();
}

async function runInstall(): Promise<'accepted' | 'dismissed' | 'instructions'> {
  const e = deferred;
  if (!e) {
    openHowTo(getInstallSnapshot().method === 'ios' ? 'ios' : 'manual');
    return 'instructions';
  }
  deferred = null; // single use
  let outcome: 'accepted' | 'dismissed';
  try {
    const shown = e.prompt(); // synchronously inside the click
    notify();
    await shown;
    outcome = (await e.userChoice).outcome;
  } catch {
    openHowTo('manual');
    return 'instructions';
  }
  if (outcome === 'accepted') {
    installedThisSession = true;
    notify();
  } else {
    dismissInstall();
  }
  return outcome;
}

function dismissInstall(): void {
  const now = Date.now();
  dismissedAt = now;
  dismissedLoaded = true;
  writeDismissedAt(now);
  notify();
}

export function useInstallPrompt(surface: InstallSurface): {
  menu: boolean;
  banner: boolean;
  method: InstallMethod;
  install(): Promise<'accepted' | 'dismissed' | 'instructions'>;
  dismiss(): void;
} {
  const s = useSyncExternalStore(subscribe, getInstallSnapshot, getInstallSnapshot);
  const deviceClass = useDeviceClass();
  const ff = classifyInstallFormFactor({ deviceClass, ios: s.ios, coarse: s.coarse });
  const vis = installVisibility({
    surface,
    ff,
    installed: s.installed,
    method: s.method,
    // eslint-disable-next-line react-hooks/purity -- TTL is evaluated at render by design
    dismissed: isDismissed(s.dismissedAt, Date.now()),
  });
  const install = useCallback(() => runInstall(), []);
  const dismiss = useCallback(() => dismissInstall(), []);
  return { ...vis, method: s.method, install, dismiss };
}

export function useInstallHowTo(): { open: null | 'ios' | 'manual'; close(): void } {
  const s = useSyncExternalStore(subscribe, getInstallSnapshot, getInstallSnapshot);
  const close = useCallback(() => {
    howTo = null;
    notify();
  }, []);
  return { open: s.howTo, close };
}

/** Tests only: clears deferred/installedThisSession/howTo, re-reads env and storage, clears subscribers. */
export function __resetInstallPromptForTests(): void {
  deferred = null;
  installedThisSession = false;
  howTo = null;
  dismissedAt = null;
  dismissedLoaded = false;
  listeners.clear();
  snap = null;
  snap = build();
}
