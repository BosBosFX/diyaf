/*
 * Repo write tracking (M6 X1, decision #136, ARCHITECTURE §15.2 item 9; offline-sync-engineer).
 *
 * The idle auto-lock must never interrupt a sale or shift write that is in flight (settle,
 * refund, cash movement, close shift, order persist). The sales and shift repos wrap their
 * mutations with `trackRepoMutations`, and the lock awaits `whenRepoIdle()` before it runs.
 * Reads are never tracked. Nothing here touches Dexie.
 */

let inFlight = 0;
let waiters: (() => void)[] = [];

function settle(): void {
  inFlight--;
  if (inFlight > 0) return;
  inFlight = 0;
  const ready = waiters;
  waiters = [];
  for (const w of ready) w();
}

/** Runs `fn` as a tracked repo mutation (counted until its promise settles, either way). */
export async function trackRepoMutation<T>(fn: () => Promise<T>): Promise<T> {
  inFlight++;
  try {
    return await fn();
  } finally {
    settle();
  }
}

/**
 * Replaces each named async method of `repo` with a tracked wrapper (same `this`, same args).
 * Called once at module load by the repo itself.
 */
export function trackRepoMutations<R extends object, K extends keyof R>(
  repo: R,
  names: readonly K[],
): void {
  for (const name of names) {
    const original = repo[name];
    if (typeof original !== 'function') continue;
    const fn = original as unknown as (...args: unknown[]) => Promise<unknown>;
    (repo as Record<K, unknown>)[name] = function tracked(this: unknown, ...args: unknown[]) {
      return trackRepoMutation(() => fn.apply(this ?? repo, args));
    };
  }
}

/** True while at least one tracked mutation is in flight. */
export function isRepoBusy(): boolean {
  return inFlight > 0;
}

/**
 * Resolves once no tracked mutation is in flight (at once when idle). A mutation that starts
 * after the promise resolved is not awaited.
 */
export function whenRepoIdle(): Promise<void> {
  if (inFlight === 0) return Promise.resolve();
  return new Promise((resolve) => waiters.push(resolve));
}

/** Test helper. */
export function __resetRepoBusyForTests(): void {
  inFlight = 0;
  const ready = waiters;
  waiters = [];
  for (const w of ready) w();
}
