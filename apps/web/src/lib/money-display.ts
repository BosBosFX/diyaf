import { useSyncExternalStore } from 'react';
import { SAUDI_RIYAL_SIGN, type MoneyDisplay } from '@diyaf/shared';

export type { MoneyDisplay } from '@diyaf/shared';

/** Kill switch: true makes every amount use the text label (`25.00 ر.س`), i.e. turns X3 off. */
export const FORCE_TEXT_CURRENCY = false;

const LOAD_TIMEOUT_MS = 3000;

function fontsApi(): FontFaceSet | undefined {
  const f = typeof document !== 'undefined' ? document.fonts : undefined;
  return f && typeof f.load === 'function' && typeof f.check === 'function' ? f : undefined;
}

/**
 * Starts 'sign' (font-display: block hides the glyph, never a box) and flips to 'text' on failure.
 * Without the FontFaceSet API (jsdom) there is nothing to wait for: 'text' from the start, so
 * tests are deterministic (`25.00 ر.س` / `25.00 SAR`).
 */
let current: MoneyDisplay = FORCE_TEXT_CURRENCY || !fontsApi() ? 'text' : 'sign';
const listeners = new Set<() => void>();

function set(next: MoneyDisplay) {
  if (next === current) return;
  current = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getMoneyDisplay(): MoneyDisplay {
  return FORCE_TEXT_CURRENCY ? 'text' : current;
}

export function useMoneyDisplay(): MoneyDisplay {
  return useSyncExternalStore(subscribe, getMoneyDisplay, getMoneyDisplay);
}

/** Test/diagnostic hook: force a display. Not used by the app. */
export function setMoneyDisplayForTests(next: MoneyDisplay) {
  set(next);
}

/**
 * Called once from main.tsx at startup (non-blocking). Resolves to 'text' when `document.fonts`
 * is missing (jsdom), or when the regular and bold riyal faces do not both load within 3 s and
 * pass `document.fonts.check` afterwards. Never throws.
 */
export async function initMoneyDisplay(): Promise<MoneyDisplay> {
  try {
    if (FORCE_TEXT_CURRENCY) {
      set('text');
      return 'text';
    }
    const fonts = fontsApi();
    if (!fonts) {
      set('text');
      return 'text';
    }
    const faces = ['400 1em "Riyal Sign"', '700 1em "Riyal Sign"'];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), LOAD_TIMEOUT_MS);
    });
    const loaded = Promise.all(faces.map((f) => fonts.load(f, SAUDI_RIYAL_SIGN))).then((r) =>
      r.every((x) => x.length > 0),
    );
    const ok = await Promise.race([loaded, timeout]);
    if (timer) clearTimeout(timer);
    const next: MoneyDisplay =
      ok === true && faces.every((f) => fonts.check(f, SAUDI_RIYAL_SIGN)) ? 'sign' : 'text';
    set(next);
    return next;
  } catch {
    set('text');
    return 'text';
  }
}
