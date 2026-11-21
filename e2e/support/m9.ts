// Shared helpers for the M9 spec (ARCHITECTURE 17.7): overflow check, touch targets, Dexie reads.
import type { BrowserContext, Page } from '@playwright/test';

/**
 * Returns null when nothing overflows, else a message. html and #app-content (when present) must
 * satisfy scrollWidth <= clientWidth + 1; offenders = elements inside #app-content crossing its
 * inline edges that have no scrolling ancestor below it.
 */
export async function overflowProblem(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const de = document.documentElement;
    const msgs: string[] = [];
    if (de.scrollWidth > de.clientWidth + 1)
      msgs.push(`html scrollWidth ${de.scrollWidth} > clientWidth ${de.clientWidth}`);
    const c = document.getElementById('app-content');
    if (c && c.scrollWidth > c.clientWidth + 1)
      msgs.push(`#app-content scrollWidth ${c.scrollWidth} > clientWidth ${c.clientWidth}`);
    if (msgs.length && c) {
      const cr = c.getBoundingClientRect();
      const off: string[] = [];
      for (const el of Array.from(c.querySelectorAll<HTMLElement>('*'))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || (r.right <= cr.right + 1 && r.left >= cr.left - 1)) continue;
        let a: HTMLElement | null = el.parentElement;
        let scrolled = false;
        while (a && a !== c) {
          if (/(auto|scroll)/.test(getComputedStyle(a).overflowX)) scrolled = true;
          a = a.parentElement;
        }
        if (scrolled) continue;
        const tid = el.getAttribute('data-testid');
        off.push(
          `${el.tagName.toLowerCase()}${tid ? `[${tid}]` : ''}.${String(el.className).slice(0, 60)} (${Math.round(r.left)}..${Math.round(r.right)})`,
        );
        if (off.length >= 5) break;
      }
      if (off.length) msgs.push(`offenders: ${off.join(' | ')}`);
    }
    return msgs.length ? msgs.join('; ') : null;
  });
}

/** Inputs under 16 px font and tap targets under 44 px high (visible, outside prose links). */
export async function touchProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vis = (e: Element) => {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden';
    };
    for (const e of Array.from(
      document.querySelectorAll<HTMLElement>(
        'input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), select, textarea',
      ),
    ))
      if (vis(e) && parseFloat(getComputedStyle(e).fontSize) < 16)
        out.push(`font<16 ${e.tagName.toLowerCase()}#${e.id || e.getAttribute('name') || ''}`);
    const scope = Array.from(
      document.querySelectorAll<HTMLElement>(
        '#app-content button, #app-content [role=tab], #app-content input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), #app-content select, [data-testid=app-tabbar] a, [data-testid=app-tabbar] button',
      ),
    );
    for (const e of scope) {
      if (!vis(e) || e.closest('p, li')) continue;
      const h = e.getBoundingClientRect().height;
      if (h < 43.5)
        out.push(
          `h${Math.round(h)}<44 ${e.tagName.toLowerCase()} "${(e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 30)}"`,
        );
    }
    return out.slice(0, 8);
  });
}

/** Row count of a Dexie store of the app DB ('diyaf'), read with raw IndexedDB (no app imports). */
export function dexieCount(page: Page, store: string): Promise<number> {
  return page.evaluate(
    (s) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('diyaf');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const q = db.transaction(s, 'readonly').objectStore(s).count();
          q.onsuccess = () => {
            db.close();
            resolve(q.result);
          };
          q.onerror = () => reject(q.error);
        };
      }),
    store,
  );
}

/** All rows of a Dexie store. */
export function dexieAll<T = Record<string, unknown>>(page: Page, store: string): Promise<T[]> {
  return page.evaluate(
    (s) =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('diyaf');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const q = db.transaction(s, 'readonly').objectStore(s).getAll();
          q.onsuccess = () => {
            db.close();
            resolve(q.result);
          };
          q.onerror = () => reject(q.error);
        };
      }) as Promise<T[]>,
    store,
  ) as Promise<T[]>;
}

/**
 * #141: the device class reads the device SCREEN, and page.setViewportSize() also resets `screen`.
 * pinScreen overrides Screen.prototype width/height/availWidth/availHeight for every page of the
 * context, so a later setViewportSize only changes the window (innerWidth/innerHeight), like a real
 * window resize. The pinned size defaults to (width, height) and can be changed live per tab with
 * setPinnedScreen (stored in sessionStorage, read on every access: survives reloads, no reload needed).
 */
export async function pinScreen(
  context: BrowserContext,
  width: number,
  height: number,
): Promise<void> {
  await context.addInitScript(
    ([w, h]) => {
      const read = (): number[] => {
        try {
          const v = JSON.parse(sessionStorage.getItem('__pinScreen') ?? 'null');
          if (Array.isArray(v)) return v as number[];
        } catch {
          /* about:blank: no storage */
        }
        return [w!, h!];
      };
      const props: [string, number][] = [
        ['width', 0],
        ['height', 1],
        ['availWidth', 0],
        ['availHeight', 1],
      ];
      for (const [k, i] of props)
        Object.defineProperty(Screen.prototype, k, { configurable: true, get: () => read()[i] });
    },
    [width, height],
  );
}

/** Changes the pinned screen of this tab (needs an origin loaded); no reload. */
export function setPinnedScreen(page: Page, width: number, height: number): Promise<void> {
  return page.evaluate(
    ([w, h]) => sessionStorage.setItem('__pinScreen', JSON.stringify([w, h])),
    [width, height],
  );
}

export const screenSize = (page: Page): Promise<number[]> =>
  page.evaluate(() => [screen.width, screen.height]);
