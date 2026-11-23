import type { GatewayErrorInfo } from './types';

/** Retry-After values above this are not honoured: the call is not retried (§21.1.4). */
export const MAX_RETRY_AFTER_MS = 5_000;

/** 500 ms × 2^(n−1), ±20 % jitter. `attempt` = the number of attempts already made (1 = first failed). */
export function backoffMs(attempt: number, random: () => number): number {
  const base = 500 * 2 ** Math.max(0, attempt - 1);
  const jitter = 1 + (random() * 2 - 1) * 0.2;
  return Math.round(base * jitter);
}

/** The delay before the next attempt, or null when the provider asked for longer than we wait. */
export function retryDelayMs(
  info: Pick<GatewayErrorInfo, 'retryAfterMs'>,
  attempt: number,
  random: () => number,
): number | null {
  if (info.retryAfterMs !== null)
    return info.retryAfterMs <= MAX_RETRY_AFTER_MS ? info.retryAfterMs : null;
  return backoffMs(attempt, random);
}

/** Abortable sleep. Resolves early (never rejects) when the signal aborts. */
export function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}
