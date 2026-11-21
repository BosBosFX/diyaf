/*
 * M6 X1 (decision #132, ARCHITECTURE §15.2): the PIN session survives a page reload in the same
 * tab. Owner: offline-sync-engineer (M6.3b). Idle auto-lock of running POS screens: #136. Frontend code never imports this
 * file directly except main.tsx (installPinSessionPersistence) — bootstrapSession calls restore.
 *
 * Storage: window.sessionStorage key PIN_SESSION_KEY (per tab; gone when the tab/PWA window
 * closes; a Chrome "duplicate tab" copies it, accepted). NO token is stored: a restored session has
 * accessToken null, exactly like an offline PIN login (§4). No POS/KDS feature needs the PIN JWT
 * (the KDS bump uses the device token, #85).
 */
import { db, getMeta } from '../../db/dexie';
import { isRepoBusy, whenRepoIdle } from '../../db/repos/busy';
import { logout } from '../../lib/session';
import type { Me } from '../../lib/types';
import { useAuthStore } from '../../stores/auth-store';

export const PIN_SESSION_KEY = 'diyaf.pinSession';
/** Absolute cap from startedAt, equal to the server PIN_TOKEN_TTL default (12 h). */
export const PIN_SESSION_MAX_AGE_MS = 12 * 60 * 60_000;
/**
 * Idle window (15 min). Two uses (#132, amended by #136):
 *  - running POS screens (`/pos/**`) lock back to /pin after this long with no INPUT (startIdleLock);
 *  - a reload restores the session only within it, measured from lastInputAt on `/pos/**` and from
 *    lastSeenAt (visible heartbeat) on `/kds`.
 */
export const PIN_SESSION_IDLE_MS = 15 * 60_000;
/** How often the idle check runs (also on visibilitychange → visible). */
export const IDLE_CHECK_INTERVAL_MS = 15_000;
/** DOM events that count as input (capture phase, passive). Pointer moves, scrolling, sync and SSE don't. */
export const IDLE_INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel'] as const;
/** Heartbeat cadence while the document is visible; also written on pagehide/visibility hidden. */
export const PIN_SESSION_HEARTBEAT_MS = 60_000;

/** sessionStorage JSON value (v = 1). Only identity, never a credential. */
export interface StoredPinSession {
  v: 1;
  /** Me snapshot as built by pinLogin (amr 'pin', email null). */
  user: Me;
  /** Device the session was started on (= user.deviceId); must equal the current binding. */
  deviceId: string;
  /** ISO, device clock. */
  startedAt: string;
  /** ISO, device clock; refreshed by user input (throttled 30 s), the visible heartbeat and pagehide. */
  lastSeenAt: string;
  /** ISO, device clock; refreshed by IDLE_INPUT_EVENTS only (throttled 30 s in storage, exact in memory). */
  lastInputAt: string;
}

/** Storage writes for input are throttled to this (memory is exact). */
const INPUT_PERSIST_THROTTLE_MS = 30_000;
/** A stored time further ahead of the clock than this means the clock moved back: reject. */
const CLOCK_SKEW_MS = 60_000;
/** A BeforeIdleLock hook that takes longer is skipped (the lock still happens). */
const HOOK_TIMEOUT_MS = 5_000;

// ───────────────────────────── in-memory session ─────────────────────────────

interface SessionMem {
  user: Me;
  deviceId: string;
  startedAt: string;
  lastSeenMs: number;
  /** Exact; the idle lock reads it. */
  lastInputMs: number;
  /** lastInputMs as last written to storage (throttle). */
  persistedInputMs: number;
}

/** The current tab's PIN session activity; null without a PIN session. */
let mem: SessionMem | null = null;

const iso = (ms: number) => new Date(ms).toISOString();

/** window.sessionStorage, read at call time (null when unavailable or blocked). */
function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function removeStored(): void {
  try {
    storage()?.removeItem(PIN_SESSION_KEY);
  } catch {
    /* storage blocked: nothing to remove */
  }
}

function persist(): void {
  if (!mem) return;
  const value: StoredPinSession = {
    v: 1,
    user: mem.user,
    deviceId: mem.deviceId,
    startedAt: mem.startedAt,
    lastSeenAt: iso(mem.lastSeenMs),
    lastInputAt: iso(mem.lastInputMs),
  };
  try {
    storage()?.setItem(PIN_SESSION_KEY, JSON.stringify(value));
    mem.persistedInputMs = mem.lastInputMs;
  } catch {
    /* quota or blocked storage: the session simply won't survive a reload */
  }
}

const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** The stored value if it is a well-formed v1 PIN session, else null. */
function readStored(): StoredPinSession | null {
  let raw: string | null;
  try {
    raw = storage()?.getItem(PIN_SESSION_KEY) ?? null;
  } catch {
    return null;
  }
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const s = v as Partial<StoredPinSession>;
  const u = s.user as Partial<Me> | undefined;
  if (
    s.v !== 1 ||
    !u ||
    typeof u !== 'object' ||
    u.amr !== 'pin' ||
    typeof u.id !== 'string' ||
    typeof u.role !== 'string' ||
    typeof s.deviceId !== 'string' ||
    !s.deviceId ||
    !isIso(s.startedAt) ||
    !isIso(s.lastSeenAt) ||
    !isIso(s.lastInputAt)
  ) {
    return null;
  }
  return s as StoredPinSession;
}

/** Mirrors an auth-store user change into `mem` and sessionStorage. */
function onAuthUser(user: Me | null): void {
  if (!user || user.amr !== 'pin') {
    // Lock/logout, revoke (#118), reset (#119), or a password session in this tab.
    mem = null;
    removeStored();
    return;
  }
  if (mem && mem.user.id === user.id) {
    // Same person re-applied (background PIN JWT upgrade, or restorePinSession): keep the clock.
    mem.user = user;
    if (user.deviceId) mem.deviceId = user.deviceId;
    persist();
    return;
  }
  const now = Date.now();
  mem = {
    user,
    deviceId: user.deviceId ?? '',
    startedAt: iso(now),
    lastSeenMs: now,
    lastInputMs: now,
    persistedInputMs: now,
  };
  persist();
}

function noteInput(): void {
  if (!mem) return;
  const now = Date.now();
  mem.lastInputMs = now;
  mem.lastSeenMs = now;
  if (now - mem.persistedInputMs >= INPUT_PERSIST_THROTTLE_MS) persist();
}

/** Visible heartbeat, hidden and pagehide: lastSeenAt = now, and flush the exact lastInputAt. */
function noteSeen(): void {
  if (!mem) return;
  mem.lastSeenMs = Date.now();
  persist();
}

// ───────────────────────────── tracker (persistence + input) ─────────────────────────────

let tracker: { refs: number; dispose: () => void } | null = null;

function startTracker(): () => void {
  const current = useAuthStore.getState().user;
  // Adopt a session that already exists. A null user at boot must NOT remove the key: the
  // restore that follows still needs it.
  if (current) onAuthUser(current);
  const unsubscribe = useAuthStore.subscribe((s, prev) => {
    if (s.user !== prev.user) onAuthUser(s.user);
  });

  const hasDocument = typeof document !== 'undefined';
  const hasWindow = typeof window !== 'undefined';
  const listenOpts: AddEventListenerOptions = { capture: true, passive: true };
  const onVisibility = () => noteSeen();
  if (hasDocument) {
    for (const ev of IDLE_INPUT_EVENTS) document.addEventListener(ev, noteInput, listenOpts);
    document.addEventListener('visibilitychange', onVisibility);
  }
  if (hasWindow) window.addEventListener('pagehide', noteSeen);
  const heartbeat = setInterval(() => {
    if (!hasDocument || document.visibilityState === 'visible') noteSeen();
  }, PIN_SESSION_HEARTBEAT_MS);

  return () => {
    unsubscribe();
    clearInterval(heartbeat);
    if (hasDocument) {
      for (const ev of IDLE_INPUT_EVENTS) document.removeEventListener(ev, noteInput, listenOpts);
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (hasWindow) window.removeEventListener('pagehide', noteSeen);
  };
}

/** Ref-counted: persistence and the idle lock share one subscription and one set of listeners. */
function acquireTracker(): () => void {
  tracker ??= { refs: 0, dispose: startTracker() };
  tracker.refs++;
  let released = false;
  return () => {
    if (released || !tracker) return;
    released = true;
    tracker.refs--;
    if (tracker.refs === 0) {
      tracker.dispose();
      tracker = null;
    }
  };
}

// ───────────────────────────── idle auto-lock ─────────────────────────────

/**
 * A hook run just before an idle lock (e.g. the POS cart saving its dirty draft). It may return a
 * path that replaces the return path (e.g. '/pos/order/<id>' after the draft was persisted).
 * Hooks run in registration order; one that throws or takes > 5 s is skipped (the lock still happens).
 */
export type BeforeIdleLock = () => Promise<string | void>;

const beforeIdleLockHooks: { fn: BeforeIdleLock }[] = [];

/** Register a BeforeIdleLock; returns the unregister function (call it on unmount). */
export function registerBeforeIdleLock(fn: BeforeIdleLock): () => void {
  const entry = { fn };
  beforeIdleLockHooks.push(entry);
  return () => {
    const i = beforeIdleLockHooks.indexOf(entry);
    if (i >= 0) beforeIdleLockHooks.splice(i, 1);
  };
}

export interface IdleLockOptions {
  /** Current location pathname + search; the lock applies only while it starts with '/pos'. */
  getLocation: () => { pathname: string; search: string };
  /**
   * Called after the hooks ran and the session was cleared (logout(): the existing Lock path, so
   * every Lock side effect applies). The caller navigates to '/pin' with
   * `state: { from, reason: 'idle' }`, where `from` = the last hook override or the current location.
   */
  onLocked: (from: { pathname: string; search: string }) => void;
}

interface IdleController {
  /** Active registrations; the newest one is used (StrictMode remounts, nested guards). */
  regs: { opts: IdleLockOptions }[];
  locking: boolean;
  dispose: () => void;
}

let idle: IdleController | null = null;

const isPosPath = (pathname: string) => pathname === '/pos' || pathname.startsWith('/pos/');

function currentReg(): { opts: IdleLockOptions } | undefined {
  return idle?.regs[idle.regs.length - 1];
}

/** The PIN session the lock would end, or null when nothing should lock right now. */
function idleTarget(): string | null {
  const reg = currentReg();
  if (!reg || !mem) return null;
  const user = useAuthStore.getState().user;
  if (!user || user.amr !== 'pin' || user.id !== mem.user.id) return null;
  let pathname: string;
  try {
    pathname = reg.opts.getLocation().pathname;
  } catch {
    return null;
  }
  if (!isPosPath(pathname)) return null;
  return Date.now() - mem.lastInputMs >= PIN_SESSION_IDLE_MS ? user.id : null;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function toLocation(path: unknown): { pathname: string; search: string } | null {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
  try {
    const u = new URL(path, 'http://diyaf.invalid');
    return { pathname: u.pathname, search: u.search };
  } catch {
    return null;
  }
}

async function runIdleLock(c: IdleController): Promise<void> {
  // Deferral (#136): only a sales/shift write in flight; wait until none is left.
  while (isRepoBusy()) await whenRepoIdle();
  // Re-check: input during the wait, a manual Lock, or navigation away all cancel it.
  const userId = idleTarget();
  const reg = currentReg();
  if (!userId || !reg || idle !== c) return;

  const loc = reg.opts.getLocation();
  let from = { pathname: loc.pathname, search: loc.search };
  for (const { fn } of [...beforeIdleLockHooks]) {
    try {
      const override = toLocation(await withTimeout(Promise.resolve().then(fn), HOOK_TIMEOUT_MS));
      if (override) from = override;
    } catch (e) {
      console.warn('[idle-lock] a before-lock hook failed or timed out; locking anyway', e);
    }
  }
  // Someone else ended or switched the session while the hooks ran: nothing to lock.
  if (useAuthStore.getState().user?.id !== userId) return;
  await logout();
  (currentReg() ?? reg).opts.onLocked(from);
}

function checkIdle(): void {
  const c = idle;
  if (!c || c.locking || !idleTarget()) return;
  c.locking = true;
  void runIdleLock(c)
    .catch((e: unknown) => console.error('[idle-lock] lock failed', e))
    .finally(() => {
      c.locking = false;
    });
}

/**
 * Idle auto-lock for running POS screens (#136). Active only while a PIN session exists and the
 * location is under '/pos' (never '/kds', '/pin', '/admin/**'). Every IDLE_CHECK_INTERVAL_MS and on
 * visibility → visible: if now − lastInputAt ≥ PIN_SESSION_IDLE_MS, lock. Time hidden counts as idle.
 * Deferral: while a sales/shift repo mutation is in flight (settle, refund, close shift, cash
 * movement: `whenRepoIdle()`), the lock waits for it to finish, then locks. Open dialogs do NOT
 * defer (their data is either saved or re-entered). Lock sequence: BeforeIdleLock hooks → logout()
 * → onLocked(from). Idempotent install; returns a disposer.
 */
export function startIdleLock(opts: IdleLockOptions): () => void {
  if (!idle) {
    const releaseTracker = acquireTracker();
    const timer = setInterval(checkIdle, IDLE_CHECK_INTERVAL_MS);
    const onVisibility = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') checkIdle();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    idle = {
      regs: [],
      locking: false,
      dispose: () => {
        clearInterval(timer);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibility);
        }
        releaseTracker();
      },
    };
  }
  const c = idle;
  const reg = { opts };
  c.regs.push(reg);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const i = c.regs.indexOf(reg);
    if (i >= 0) c.regs.splice(i, 1);
    if (c.regs.length === 0 && idle === c) {
      c.dispose();
      idle = null;
    }
  };
}

// ───────────────────────────── persistence + restore ─────────────────────────────

let persistenceRelease: (() => void) | null = null;

/**
 * Subscribes to useAuthStore once (idempotent) and mirrors it:
 *  - user with amr 'pin' set or changed → write StoredPinSession (startedAt = now on a new user id,
 *    kept when the same user re-applies, e.g. the background JWT upgrade);
 *  - user cleared or a 'pwd' session → remove the key.
 * Also starts the heartbeat (pointerdown/keydown throttled to 30 s, a 60 s interval while visible,
 * visibilitychange → hidden and pagehide). Every existing exit path (Lock/logout, PIN change of
 * user, handleDeviceRevoked #118, resetThisDevice #119) clears the store and therefore the key.
 * Returns a disposer (tests).
 */
export function installPinSessionPersistence(): () => void {
  persistenceRelease ??= acquireTracker();
  return () => {
    persistenceRelease?.();
    persistenceRelease = null;
  };
}

/**
 * Boot-time restore, called by bootstrapSession AFTER the device store has loaded and BEFORE the
 * cookie refresh. Returns the restored user (also applied with setSession(null, me)) or null.
 * Restores only when ALL hold, else removes the key and returns null:
 *  1. the key parses as StoredPinSession v1 and user.amr === 'pin';
 *  2. a device binding exists and its id === stored.deviceId === user.deviceId;
 *  3. now − startedAt ≤ PIN_SESSION_MAX_AGE_MS and now − T ≤ PIN_SESSION_IDLE_MS, where T =
 *     lastInputAt when location.pathname starts with '/pos', else lastSeenAt (KDS: passive board)
 *     (a T more than 60 s in the future = clock moved back → reject);
 *  4. Dexie `users` still has the user: active, has a pinHash, same role, branchId null or the
 *     device's branch. The restored Me takes names/role from Dexie (fresh), the rest from storage.
 * Works offline (sessionStorage + Dexie only). Never throws.
 */
export async function restorePinSession(): Promise<Me | null> {
  try {
    // A session that is already live in this tab wins; nothing to restore.
    if (useAuthStore.getState().user) return null;
    const stored = readStored();
    if (!stored) {
      removeStored();
      return null;
    }
    const me = await validateStored(stored);
    if (!me) {
      removeStored();
      return null;
    }
    // A Lock (or another sign-in) during the Dexie reads beats the restore.
    if (useAuthStore.getState().user) return null;
    const lastSeenMs = Date.parse(stored.lastSeenAt);
    const lastInputMs = Date.parse(stored.lastInputAt);
    // Set before setSession so persistence sees the same user and keeps the stored clock: a
    // reload must never extend the idle window or the 12 h cap.
    mem = {
      user: me,
      deviceId: stored.deviceId,
      startedAt: stored.startedAt,
      lastSeenMs,
      lastInputMs,
      persistedInputMs: lastInputMs,
    };
    useAuthStore.getState().setSession(null, me);
    persist();
    return me;
  } catch {
    mem = null;
    removeStored();
    return null;
  }
}

async function validateStored(stored: StoredPinSession): Promise<Me | null> {
  const user = stored.user;
  const [token, device] = await Promise.all([getMeta('deviceToken'), getMeta('device')]);
  if (!token || !device) return null;
  if (device.id !== stored.deviceId || user.deviceId !== stored.deviceId) return null;

  const now = Date.now();
  const startedMs = Date.parse(stored.startedAt);
  if (startedMs > now + CLOCK_SKEW_MS || now - startedMs > PIN_SESSION_MAX_AGE_MS) return null;
  const pathname = typeof location === 'undefined' ? '' : location.pathname;
  const t = Date.parse(isPosPath(pathname) ? stored.lastInputAt : stored.lastSeenAt);
  if (t > now + CLOCK_SKEW_MS || now - t > PIN_SESSION_IDLE_MS) return null;

  const row = await db.users.get(user.id);
  if (!row || !row.isActive || !row.pinHash || row.role !== user.role) return null;
  if (row.branchId !== null) {
    const deviceRow = await db.devices.get(device.id);
    const branchId = deviceRow?.branchId ?? (await db.branches.toCollection().first())?.id ?? null;
    if (row.branchId !== branchId) return null;
  }
  return { ...user, role: row.role, nameAr: row.nameAr, nameEn: row.nameEn };
}

/** Test helper: drops listeners, hooks, the idle lock and the in-memory session (not storage). */
export function __resetPinSessionForTests(): void {
  idle?.dispose();
  idle = null;
  persistenceRelease = null;
  tracker?.dispose();
  tracker = null;
  beforeIdleLockHooks.length = 0;
  mem = null;
}
