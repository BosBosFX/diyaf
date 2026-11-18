import { useCallback, useEffect, useState } from 'react';

export const MAX_ATTEMPTS = 5;
export const LOCK_SECONDS = 30;

interface Persisted {
  failures: number;
  lockedUntil: number;
}

const key = (deviceKey: string) => `diyaf.pinlock.${deviceKey}`;

function read(deviceKey: string): Persisted {
  try {
    const raw = localStorage.getItem(key(deviceKey));
    if (raw) {
      const v = JSON.parse(raw) as Partial<Persisted>;
      return { failures: Number(v.failures) || 0, lockedUntil: Number(v.lockedUntil) || 0 };
    }
  } catch {
    /* fail open */
  }
  return { failures: 0, lockedUntil: 0 };
}

function write(deviceKey: string, v: Persisted): void {
  try {
    localStorage.setItem(key(deviceKey), JSON.stringify(v));
  } catch {
    /* fail open */
  }
}

/** Per-device, persisted: 5 failures lock for 30 s. Client-side convenience only. */
export function usePinLockout(deviceKey = 'default') {
  const [state, setState] = useState<Persisted>(() => read(deviceKey));
  const [now, setNow] = useState(() => Date.now());

  const remaining = Math.max(0, Math.ceil((state.lockedUntil - now) / 1000));

  useEffect(() => {
    if (remaining <= 0) return;
    const id = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(id);
  }, [remaining, now]);

  const fail = useCallback(() => {
    const cur = read(deviceKey);
    const failures = cur.failures + 1;
    const next: Persisted =
      failures >= MAX_ATTEMPTS
        ? { failures: 0, lockedUntil: Date.now() + LOCK_SECONDS * 1000 }
        : { failures, lockedUntil: 0 };
    write(deviceKey, next);
    setNow(Date.now());
    setState(next);
  }, [deviceKey]);

  const reset = useCallback(() => {
    const next = { failures: 0, lockedUntil: 0 };
    write(deviceKey, next);
    setState(next);
  }, [deviceKey]);

  return {
    locked: remaining > 0,
    remaining,
    attemptsLeft: MAX_ATTEMPTS - state.failures,
    fail,
    reset,
  };
}
