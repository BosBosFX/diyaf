import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  CASHIER_NAME,
  OWNER,
  PASSWORD,
  addPlainItem,
  cashierLoginAndOpenShift,
  registerPosDevice,
  API,
} from './support/m2';
import { uiLogin, api, monthRange } from './support/m4';
import { overflowProblem } from './support/m9';
// UNFINISHED (M11.3 was skipped by the user on 2026-11-22). Never run; it registers a device, opens a shift
// and adds expenses. Finish and run it on its own before removing the skip: npx playwright test e2e/m11-ux.spec.ts
test.skip(true, 'M11.3 unfinished: see header');

/**
 * M11.3: phone tab bar, KPI tiles, install prompt (#142/#143), /pin banner placement, expenses order
 * and "Clear filters". Affected areas only (the full suite runs before a deploy).
 */
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000 });

type Lang = 'ar' | 'en';
const DISMISS_KEY = 'diyaf.ui.installDismissedAt';
const baseOf = () => test.info().project.use.baseURL!;
const settle = async (p: Page) => {
  await p.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
  await p.waitForTimeout(300);
};

/** Per-test environment (read on every matchMedia call, so tests can vary it without a new context). */
type Env = { coarse?: boolean; standalone?: boolean; maxTouch?: boolean };
async function envInit(ctx: BrowserContext) {
  await ctx.addInitScript(() => {
    const rd = (): Record<string, boolean> => {
      try {
        return JSON.parse(localStorage.getItem('__env') ?? '{}');
      } catch {
        return {};
      }
    };
    const orig = window.matchMedia.bind(window);
    window.matchMedia = ((q: string) => {
      const r = orig(q);
      const e = rd();
      let v: boolean | undefined;
      if (/pointer:\s*coarse/.test(q)) v = !!e.coarse;
      else if (/display-mode:\s*standalone/.test(q)) v = !!e.standalone;
      if (v === undefined) return r;
      return new Proxy(r, {
        get: (t, p) => {
          if (p === 'matches') return v;
          const x = (t as unknown as Record<string | symbol, unknown>)[p];
          return typeof x === 'function' ? (x as (...a: unknown[]) => unknown).bind(t) : x;
        },
      });
    }) as typeof window.matchMedia;
    if (rd().maxTouch) Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
  });
}
const newCtx = (browser: Browser, w: number, h: number, extra: object = {}) =>
  browser
    .newContext({
      baseURL: baseOf(),
      viewport: { width: w, height: h },
      serviceWorkers: 'block',
      ...extra,
    })
    .then(async (c) => {
      await envInit(c);
      return c;
    });

/** Loads `url` with env/lang/dismissal reset; optionally fires the native install event. */
async function open(
  p: Page,
  url: string,
  o: { env?: Env; lang?: Lang; native?: boolean; dismissedAt?: number | null } = {},
) {
  if (p.url().startsWith('about:')) await p.goto('/help');
  await p.evaluate(
    ([env, lang, key, at]) => {
      localStorage.setItem('__env', JSON.stringify(env));
      localStorage.setItem('diyaf.lang', lang as string);
      if (at === null) localStorage.removeItem(key as string);
      else localStorage.setItem(key as string, JSON.stringify({ v: 1, at }));
    },
    [o.env ?? {}, o.lang ?? 'ar', DISMISS_KEY, o.dismissedAt ?? null] as const,
  );
  await p.goto(url);
  await settle(p);
  if (o.native) await fireNative(p);
}
async function fireNative(p: Page) {
  await p.evaluate(() => {
    const w = window as unknown as { __prompted?: number };
    const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<unknown>;
    };
    ev.prompt = () => {
      w.__prompted = (w.__prompted ?? 0) + 1;
      return Promise.resolve();
    };
    ev.userChoice = new Promise(() => {});
    window.dispatchEvent(ev);
  });
  await p.waitForTimeout(200);
}
const banner = (p: Page) => p.getByTestId('install-banner');
const menuItem = (p: Page) => p.getByTestId('install-menu-item');
const prompted = (p: Page) =>
  p.evaluate(() => (window as unknown as { __prompted?: number }).__prompted ?? 0);

let phoneCtx: BrowserContext;
let deskCtx: BrowserContext;
let phone: Page; // owner, 390x844 mobile
let desk: Page; // owner, desktop context (also used at tablet sizes)
let token = '';

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  phoneCtx = await newCtx(browser, 390, 844, {
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
  });
  deskCtx = await newCtx(browser, 1280, 800);
  phone = await phoneCtx.newPage();
  desk = await deskCtx.newPage();
  await uiLogin(phone);
  token = await uiLogin(desk);
});
test.afterAll(async () => {
  await phoneCtx?.close().catch(() => {});
  await deskCtx?.close().catch(() => {});
});

// ═══════════════ a) phone tab bar ═══════════════
for (const [w, h] of [
  [360, 740],
  [390, 844],
] as const)
  for (const lang of ['ar', 'en'] as const)
    test(`tab bar at ${w}x${h} ${lang}: 5 tabs, no truncated label, 28px icons, pill clear of the top edge, targets >= 48px`, async () => {
      await phone.setViewportSize({ width: w, height: h });
      await open(phone, '/admin', { lang });
      const bar = phone.getByTestId('app-tabbar');
      await expect(bar).toBeVisible();
      const m = await bar.evaluate((nav) => {
        const nb = nav.getBoundingClientRect();
        const tabs = Array.from(nav.querySelectorAll<HTMLElement>(':scope > a, :scope > button'));
        return {
          n: tabs.length,
          vw: innerWidth,
          tabs: tabs.map((t) => {
            const r = t.getBoundingClientRect();
            const spans = t.querySelectorAll<HTMLElement>(':scope > span');
            const pill = spans[0]!.getBoundingClientRect();
            const label = spans[spans.length - 1]!;
            const ic = t.querySelector('svg')!.getBoundingClientRect();
            return {
              text: label.textContent,
              left: r.left,
              right: r.right,
              h: r.height,
              w: r.width,
              pillTop: pill.top - nb.top,
              icon: [ic.width, ic.height],
              clipped: label.scrollWidth > label.clientWidth,
            };
          }),
        };
      });
      const L = `@${w}x${h} ${lang}`;
      expect(m.n, `${L}: tab count`).toBe(5);
      for (const t of m.tabs) {
        expect(t.clipped, `${L}: label "${t.text}" truncated`).toBe(false);
        expect(t.icon, `${L}: icon of "${t.text}"`).toEqual([28, 28]);
        expect(t.pillTop, `${L}: pill top of "${t.text}"`).toBeGreaterThanOrEqual(12);
        expect(t.h, `${L}: height of "${t.text}"`).toBeGreaterThanOrEqual(48);
        expect(t.w, `${L}: width of "${t.text}"`).toBeGreaterThanOrEqual(48);
        expect(t.left, `${L}: "${t.text}" inside viewport`).toBeGreaterThanOrEqual(-1);
        expect(t.right, `${L}: "${t.text}" inside viewport`).toBeLessThanOrEqual(m.vw + 1);
      }
    });

// ═══════════════ b) dashboard KPI tiles ═══════════════
for (const [w, h] of [
  [360, 740],
  [390, 844],
] as const)
  for (const lang of ['ar', 'en'] as const)
    test(`KPI tiles at ${w}x${h} ${lang}: equal widths, aligned rows, no overflow with a long amount`, async () => {
      await phone.setViewportSize({ width: w, height: h });
      await open(phone, '/admin', { lang });
      const grid = phone.locator('#app-content .grid.grid-cols-2').first();
      await expect(grid.locator(':scope > div')).toHaveCount(4);
      const L = `@${w}x${h} ${lang}`;
      const measure = () =>
        grid.evaluate((g) => {
          const kids = Array.from(g.children) as HTMLElement[];
          return kids.map((k) => {
            const r = k.getBoundingClientRect();
            const v = k.children[1] as HTMLElement;
            return {
              w: r.width,
              top: r.top,
              h: r.height,
              vOver: v.scrollWidth > v.clientWidth + 0.5,
            };
          });
        });
      let t = await measure();
      for (const k of t)
        expect(Math.abs(k.w - t[0]!.w), `${L}: equal widths`).toBeLessThanOrEqual(1);
      expect(Math.abs(t[0]!.top - t[1]!.top), `${L}: row 1 aligned`).toBeLessThanOrEqual(1);
      expect(Math.abs(t[2]!.top - t[3]!.top), `${L}: row 2 aligned`).toBeLessThanOrEqual(1);
      expect(
        t.some((k) => k.vOver),
        `${L}: a value overflows its tile`,
      ).toBe(false);
      expect(await overflowProblem(phone), `${L}: page overflow`).toBeNull();
      // long amount: swap every value's text for a 7-digit figure and measure again
      await grid.evaluate((g) => {
        for (const k of Array.from(g.children)) {
          const v = k.children[1] as HTMLElement;
          v.textContent = '9,999,999.99 ⃁';
        }
      });
      t = await measure();
      for (const k of t)
        expect(Math.abs(k.w - t[0]!.w), `${L}: widths with a long amount`).toBeLessThanOrEqual(1);
      expect(
        t.some((k) => k.vOver),
        `${L}: a long amount overflows its tile`,
      ).toBe(false);
      expect(await overflowProblem(phone), `${L}: page overflow with a long amount`).toBeNull();
    });

// ═══════════════ c) install prompt ═══════════════
test.describe('install prompt', () => {
  test('phone back office: banner shows; Install calls prompt(); the menu item is in the More sheet', async () => {
    await phone.setViewportSize({ width: 390, height: 844 });
    await open(phone, '/admin', { env: { coarse: true }, native: true });
    await expect(banner(phone)).toBeVisible();
    await phone.getByTestId('app-tabbar').getByRole('button').last().click();
    await expect(menuItem(phone)).toBeVisible();
    await phone.keyboard.press('Escape');
    await expect(phone.getByRole('dialog')).toHaveCount(0);
    await banner(phone).getByTestId('install-banner-action').click();
    expect(await prompted(phone), 'prompt() called once').toBe(1);
  });

  test('tablet back office (800x1280 and 1280x800, coarse): banner shows', async () => {
    for (const [w, h] of [
      [800, 1280],
      [1280, 800],
    ] as const) {
      await desk.setViewportSize({ width: w, height: h });
      await open(desk, '/admin', { env: { coarse: true }, native: true });
      await expect(banner(desk), `banner @${w}x${h}`).toBeVisible();
    }
    await desk.setViewportSize({ width: 1280, height: 800 });
  });

  test('desktop (fine pointer): menu item only, no banner, even with a native event', async () => {
    await desk.setViewportSize({ width: 1280, height: 800 });
    await open(desk, '/admin', { env: { coarse: false }, native: true });
    await expect(banner(desk)).toHaveCount(0);
    await expect(menuItem(desk)).toBeVisible();
  });

  test('dismiss: x hides the banner, it stays hidden after a reload within 14 days, and returns after 14 days', async () => {
    await phone.setViewportSize({ width: 390, height: 844 });
    await open(phone, '/admin', { env: { coarse: true }, native: true });
    await expect(banner(phone)).toBeVisible();
    await banner(phone).getByTestId('install-banner-dismiss').click();
    await expect(banner(phone)).toHaveCount(0);
    const stored = await phone.evaluate((k) => localStorage.getItem(k), DISMISS_KEY);
    expect(JSON.parse(stored!)).toMatchObject({ v: 1 });
    await phone.reload();
    await settle(phone);
    await fireNative(phone);
    await expect(banner(phone), 'hidden after reload').toHaveCount(0);
    const day = 24 * 60 * 60 * 1000;
    await open(phone, '/admin', {
      env: { coarse: true },
      native: true,
      dismissedAt: Date.now() - 13 * day,
    });
    await expect(banner(phone), '13 days: still hidden').toHaveCount(0);
    await open(phone, '/admin', {
      env: { coarse: true },
      native: true,
      dismissedAt: Date.now() - 15 * day,
    });
    await expect(banner(phone), '15 days: expired, shows again').toBeVisible();
  });

  test('standalone (display-mode override): no banner and no menu item', async () => {
    await phone.setViewportSize({ width: 390, height: 844 });
    await open(phone, '/admin', { env: { coarse: true, standalone: true }, native: true });
    await expect(banner(phone)).toHaveCount(0);
    await phone.getByTestId('app-tabbar').getByRole('button').last().click();
    await expect(phone.getByRole('dialog')).toBeVisible();
    await expect(menuItem(phone)).toHaveCount(0);
    await phone.keyboard.press('Escape');
    await desk.setViewportSize({ width: 1280, height: 800 });
    await open(desk, '/admin', { env: { standalone: true }, native: true });
    await expect(menuItem(desk)).toHaveCount(0);
  });

  test('/login: banner on a phone and a tablet (anonymous); not on a desktop', async ({
    browser,
  }) => {
    for (const [w, h, env, expectBanner] of [
      [390, 844, { coarse: true }, true],
      [800, 1280, { coarse: true }, true],
      [1280, 800, { coarse: false }, false],
    ] as const) {
      const c = await newCtx(browser, w, h, w < 600 ? { isMobile: true, hasTouch: true } : {});
      const p = await c.newPage();
      await open(p, '/login', { env, native: true });
      if (expectBanner) await expect(banner(p), `/login @${w}x${h}`).toBeVisible();
      else await expect(banner(p), `/login @${w}x${h}`).toHaveCount(0);
      await c.close();
    }
  });

  test('iOS user agent (iPhone, and iPad in desktop mode): Install opens the how-to dialog, no native prompt needed', async ({
    browser,
  }) => {
    const cases = [
      {
        w: 390,
        h: 844,
        ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
        env: { coarse: true },
        extra: { isMobile: true, hasTouch: true },
      },
      {
        w: 800,
        h: 1280,
        ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
        env: { coarse: true, maxTouch: true },
        extra: {},
      },
    ];
    for (const k of cases) {
      const c = await newCtx(browser, k.w, k.h, { userAgent: k.ua, ...k.extra });
      const p = await c.newPage();
      await open(p, '/login', { env: k.env });
      await expect(banner(p), `iOS banner @${k.w}`).toBeVisible();
      await banner(p).getByTestId('install-banner-action').click();
      await expect(p.getByTestId('install-howto')).toBeVisible();
      await expect(p.getByTestId('install-howto')).toHaveAttribute('data-method', 'ios');
      expect(await prompted(p)).toBe(0);
      await p.getByTestId('install-howto-done').click();
      await expect(p.getByTestId('install-howto')).toHaveCount(0);
      await c.close();
    }
  });
});

// ═══════════════ d) /pin banner placement + no page scroll on the tablet budget ═══════════════
test.describe('/pin with the banner', () => {
  let posCtx: BrowserContext;
  let pos: Page;
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(150_000);
    posCtx = await newCtx(browser, 1280, 720);
    pos = await posCtx.newPage();
    await registerPosDevice(pos, 'كاشير م11');
  });
  test.afterAll(async () => {
    await posCtx?.close().catch(() => {});
  });

  const overlaps = (p: Page) =>
    p.evaluate(() => {
      const b = document.querySelector('[data-testid=install-banner]');
      if (!b) return ['banner missing'];
      const br = b.getBoundingClientRect();
      const out: string[] = [];
      const hit = (r: DOMRect) =>
        r.width > 0 &&
        r.height > 0 &&
        br.left < r.right &&
        br.right > r.left &&
        br.top < r.bottom &&
        br.bottom > r.top;
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('button'))) {
        if (b.contains(el)) continue;
        const r = el.getBoundingClientRect();
        // the language toggle / Help link live in the opposite corner; they are reported too if they collide
        if (hit(r))
          out.push(
            `button "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 20)}" ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`,
          );
      }
      return out;
    });

  for (const [w, h] of [
    [1280, 720],
    [1280, 800],
    [800, 1280],
  ] as const)
    test(`banner clear of the staff grid and the PIN pad at ${w}x${h}`, async () => {
      const p = await posCtx.newPage();
      await p.setViewportSize({ width: w, height: h });
      await open(p, '/pin', { env: { coarse: true }, native: true });
      await expect(banner(p)).toBeVisible();
      await expect(p.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
      expect(await overlaps(p), `staff grid @${w}x${h}`).toEqual([]);
      if (w === 1280 && h === 720) {
        const d = await p.evaluate(() => ({
          sh: document.documentElement.scrollHeight,
          ih: innerHeight,
        }));
        expect(d.sh, '/pin page scroll @1280x720').toBeLessThanOrEqual(d.ih);
      }
      await p.getByRole('button', { name: CASHIER_NAME }).click();
      await expect(p.getByRole('button', { name: '5', exact: true })).toBeVisible();
      expect(await overlaps(p), `PIN pad @${w}x${h}`).toEqual([]);
      if (w === 1280 && h === 720) {
        const d = await p.evaluate(() => ({
          sh: document.documentElement.scrollHeight,
          ih: innerHeight,
        }));
        expect(d.sh, '/pin (pad) page scroll @1280x720').toBeLessThanOrEqual(d.ih);
      }
      await p.close();
    });

  test('/pos and /pos/pay have no page scroll at 1280x720', async () => {
    await pos.setViewportSize({ width: 1280, height: 720 });
    await open(pos, '/pin', { env: { coarse: true }, native: true });
    await cashierLoginAndOpenShift(pos, '200');
    await expect(pos).toHaveURL(/\/pos/);
    await settle(pos);
    const noScroll = async (label: string) => {
      const d = await pos.evaluate(() => ({
        sh: document.documentElement.scrollHeight,
        ih: innerHeight,
        sw: document.documentElement.scrollWidth,
        iw: innerWidth,
      }));
      expect(d.sh, `${label}: scrollHeight`).toBeLessThanOrEqual(d.ih);
      expect(d.sw, `${label}: scrollWidth`).toBeLessThanOrEqual(d.iw);
    };
    await noScroll('/pos');
    await addPlainItem(pos, 'مياه');
    await pos.getByRole('button', { name: /^دفع/ }).click();
    await expect(pos).toHaveURL(/\/pos\/pay\//);
    await settle(pos);
    await noScroll('/pos/pay');
  });
});

// ═══════════════ e) expenses ═══════════════
test.describe('expenses', () => {
  test('same-date rows follow created-at desc (newest first); an older date comes after; Clear filters resets', async ({
    request,
  }) => {
    const accounts = await api<{ items: { id: string; systemKey: string }[] }>(
      request,
      token,
      '/accounts?expenseCategory=true',
    );
    const acct = accounts.items[0]!.id;
    const { to: today, from: monthStart } = await monthRange(request, token);
    const tag = `m11-${Date.now()}`;
    const make = async (description: string, expenseDate: string) => {
      const r = await request.post(`${API}/expenses`, {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          expenseDate,
          accountId: acct,
          description,
          total: 1150,
          vatIncluded: true,
          paidFrom: 'cash',
        },
      });
      expect(r.ok(), await r.text()).toBe(true);
    };
    await make(`${tag}-A first`, today);
    await make(`${tag}-B second`, today);
    if (monthStart !== today) await make(`${tag}-C older`, monthStart);

    await desk.setViewportSize({ width: 1280, height: 800 });
    await open(desk, '/admin/expenses', { lang: 'en' });
    const rows = desk.getByRole('row').filter({ hasText: tag });
    await expect(rows.first()).toBeVisible();
    const texts = await rows.allInnerTexts();
    const idx = (s: string) => texts.findIndex((t) => t.includes(`${tag}-${s}`));
    expect(idx('B'), 'newest same-date expense first').toBeLessThan(idx('A'));
    if (monthStart !== today) expect(idx('C'), 'older date last').toBeGreaterThan(idx('A'));

    // Clear filters: an empty filtered range offers the button; it drops the filter and brings the rows back
    await desk.goto('/admin/expenses?from=2001-01-01&to=2001-01-31');
    await settle(desk);
    const clear = desk.getByRole('button', { name: 'Clear filters' });
    await expect(clear).toBeVisible();
    await clear.click();
    await expect(desk).not.toHaveURL(/2001/);
    await expect(desk.getByRole('row').filter({ hasText: tag }).first()).toBeVisible();
    void OWNER;
    void PASSWORD;
  });
});
