import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { REPORT_KINDS } from '@diyaf/shared';
import {
  MANAGER_NAME,
  MANAGER_PIN,
  CASHIER_NAME,
  CASHIER_PIN,
  addPlainItem,
  cashierLoginAndOpenShift,
  pendingCount,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import { kitchenLogin, registerKdsDevice } from './support/m3';
import { MANAGER_EMAIL, MANAGER_PASSWORD, uiLogin } from './support/m4';
import { checkScreen, expectNoProblems } from './support/layout';
import {
  dexieAll,
  dexieCount,
  overflowProblem,
  pinScreen,
  screenSize,
  setPinnedScreen,
  touchProblems,
} from './support/m9';

/**
 * M9.3 (ARCHITECTURE 17.7, decisions #139/#140): phone back office without sideways scroll, the
 * device gate matrix, live resize with state kept, tablet regression.
 */
// 4 minutes: the slowest tests (A walks ~40 s, gate walks ~30 s, resize ~30 s) have 4x headroom; setup hooks set their own.
test.setTimeout(240_000);
test.use({ actionTimeout: 15_000 });

type Lang = 'ar' | 'en';
const HELP_SLUGS = [
  'introduction',
  'cashier',
  'kitchen-display',
  'shifts-cash-drawer',
  'back-office',
  'reports-dashboard',
  'accounting',
  'zatca-e-invoicing',
  'glossary',
  'faq-troubleshooting',
];
const OWNER_ROUTES = [
  '/admin',
  '/admin/reports',
  ...REPORT_KINDS.map((k) => `/admin/reports/${k}`),
  '/admin/expenses',
  '/admin/menu',
  '/admin/modifiers',
  '/admin/stations',
  '/admin/tables',
  '/admin/staff',
  '/admin/devices',
  '/admin/settings',
  '/help',
  `/help/${HELP_SLUGS[0]}`,
];
const MANAGER_ROUTES = ['/admin', '/admin/reports', '/admin/expenses'];

const settle = async (p: Page) => {
  await p.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
  await p.waitForTimeout(300);
};
const setLang = (p: Page, l: Lang) => p.evaluate((x) => localStorage.setItem('diyaf.lang', x), l);
const baseOf = () => test.info().project.use.baseURL!;
const mobileCtx = (browser: Browser, w: number, h: number) =>
  browser.newContext({
    baseURL: baseOf(),
    viewport: { width: w, height: h },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    serviceWorkers: 'block',
  });

// ═════════════════════════ A. back office: no horizontal overflow ═════════════════════════
const touchIssues: string[] = [];
let boOwner: Page;
let boManager: Page;
let boAnon: Page;
let boCtxs: BrowserContext[] = [];

test.describe('A. back office on phones', () => {
  test.describe.configure({ mode: 'default' });
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(150_000);
    const mk = async () => {
      const c = await mobileCtx(browser, 390, 844);
      boCtxs.push(c);
      return c.newPage();
    };
    [boOwner, boManager, boAnon] = [await mk(), await mk(), await mk()];
    await uiLogin(boOwner);
    await uiLogin(boManager, MANAGER_EMAIL, MANAGER_PASSWORD);
    await boAnon.goto('/login');
  });
  test.afterAll(async () => {
    for (const c of boCtxs) await c.close().catch(() => {});
    boCtxs = [];
  });

  for (const [w, h] of [
    [360, 740],
    [390, 844],
  ] as const)
    for (const lang of ['ar', 'en'] as const)
      test(`no horizontal overflow at ${w}x${h} ${lang}`, async () => {
        const fails: string[] = [];
        const visit = async (p: Page, role: string, route: string) => {
          await p.setViewportSize({ width: w, height: h });
          await setLang(p, lang);
          await p.goto(route);
          await settle(p);
          const label = `${role} ${route} @${w}x${h} ${lang}`;
          const o = await overflowProblem(p);
          if (o) fails.push(`${label}: ${o}`);
          if (w === 360 && !route.startsWith('/help'))
            for (const t of await touchProblems(p)) touchIssues.push(`${label}: ${t}`);
        };
        for (const r of OWNER_ROUTES) await visit(boOwner, 'owner', r);
        for (const r of MANAGER_ROUTES) await visit(boManager, 'manager', r);
        await visit(boAnon, 'anonymous', '/login');
        expect(fails, `overflow:\n${fails.join('\n')}`).toEqual([]);
      });

  for (const lang of ['ar', 'en'] as const)
    test(`open dialogs at 360 ${lang}: More sheet and New expense fit; expense summary inside viewport`, async () => {
      const p = boOwner;
      const fails: string[] = [];
      await p.setViewportSize({ width: 360, height: 740 });
      await setLang(p, lang);
      await p.goto('/admin/expenses');
      await settle(p);
      const tiles = await p.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid=expense-summary] > *')).map((e) => {
          const r = e.getBoundingClientRect();
          return { l: r.left, r: r.right };
        }),
      );
      if (tiles.length === 0) fails.push('expense-summary has no tiles');
      for (const [i, t] of tiles.entries())
        if (t.l < -1 || t.r > 361)
          fails.push(`summary tile ${i} outside viewport (${t.l}..${t.r})`);
      const check = async (what: string) => {
        const d = p.getByRole('dialog').last();
        await expect(d).toBeVisible();
        await p.waitForTimeout(500);
        const m = await d.evaluate((el) => ({
          sw: el.scrollWidth,
          cw: el.clientWidth,
          bw: (el.firstElementChild as HTMLElement | null)?.scrollWidth ?? 0,
        }));
        if (m.sw > m.cw + 1) fails.push(`${what} dialog scrollWidth ${m.sw} > ${m.cw}`);
        const o = await overflowProblem(p);
        if (o) fails.push(`${what} open: ${o}`);
        await p.keyboard.press('Escape');
        await expect(p.getByRole('dialog')).toHaveCount(0);
      };
      await p.getByRole('button', { name: lang === 'ar' ? 'مصروف جديد' : /New expense/i }).click();
      await check('New expense');
      await p.getByTestId('app-tabbar').getByRole('button').last().click();
      await check('More sheet');
      expect(fails, `${lang}:\n${fails.join('\n')}`).toEqual([]);
    });

  // M13: the header branch switcher (owner: button + bottom sheet; Jeddah admin: read-only chip)
  for (const [w, h] of [
    [360, 740],
    [390, 844],
  ] as const)
    for (const lang of ['ar', 'en'] as const)
      test(`M13 header branch switcher at ${w}x${h} ${lang}: fits the header, sheet fits, no sideways scroll`, async ({
        browser,
      }) => {
        const fails: string[] = [];
        const inHeader = async (p: Page, id: string, what: string) => {
          const el = p.getByTestId(id);
          await expect(el, `${what}: ${id}`).toBeVisible();
          const r = await el.evaluate((e) => {
            const b = e.getBoundingClientRect();
            return { l: b.left, r: b.right, h: b.height, vw: innerWidth };
          });
          if (r.l < -1 || r.r > r.vw + 1)
            fails.push(`${what}: ${id} outside viewport (${r.l}..${r.r})`);
          // only the owner's switcher is a tap target; the Jeddah chip is a read-only label
          if (id === 'branch-switcher' && r.h < 44) fails.push(`${what}: ${id} only ${r.h}px high`);
        };
        // owner: switcher button
        const o = boOwner;
        await o.setViewportSize({ width: w, height: h });
        await setLang(o, lang);
        for (const route of ['/admin', '/admin/reports', '/admin/menu']) {
          await o.goto(route);
          await settle(o);
          await inHeader(o, 'branch-switcher', `owner ${route}`);
          const ov = await overflowProblem(o);
          if (ov) fails.push(`owner ${route}: ${ov}`);
        }
        await o.getByTestId('branch-switcher').click();
        const d = o.getByRole('dialog').last();
        await expect(d).toBeVisible();
        await o.waitForTimeout(400);
        const m = await d.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
        if (m.sw > m.cw + 1) fails.push(`switcher sheet scrollWidth ${m.sw} > ${m.cw}`);
        await expect(d.getByRole('radio')).toHaveCount(3); // all + Riyadh + Jeddah
        await o.keyboard.press('Escape');
        await expect(o.getByRole('dialog')).toHaveCount(0);

        // Jeddah admin: chip instead of the switcher
        const c = await mobileCtx(browser, w, h);
        try {
          const j = await c.newPage();
          await uiLogin(j, 'jeddah@diyaf.demo', MANAGER_PASSWORD);
          await setLang(j, lang);
          for (const route of ['/admin', '/admin/staff', '/admin/menu']) {
            await j.goto(route);
            await settle(j);
            await inHeader(j, 'branch-chip', `jeddah ${route}`);
            await expect(j.getByTestId('branch-switcher')).toHaveCount(0);
            const jv = await overflowProblem(j);
            if (jv) fails.push(`jeddah ${route}: ${jv}`);
          }
        } finally {
          await c.close();
        }
        expect(fails, `${w}x${h} ${lang}:\n${fails.join('\n')}`).toEqual([]);
      });

  test('touch targets (>=44px) and input font (>=16px) at 360, AR and EN', () => {
    expect(touchIssues, `touch/font issues:\n${touchIssues.join('\n')}`).toEqual([]);
  });
});

// ═════════════════════════ B/C/D. device gate (#141: the device SCREEN decides) ═════════════════════════
const TITLE = {
  pos: { ar: 'نقطة البيع تحتاج جهازًا لوحيًا أو حاسوبًا', en: 'The POS needs a tablet or a computer' },
  kds: {
    ar: 'شاشة المطبخ تحتاج جهازًا لوحيًا أو حاسوبًا',
    en: 'The kitchen display needs a tablet or a computer',
  },
};
const NARROW = {
  ar: { title: 'هذه الشاشة تحتاج عرضًا أكبر', body: 'أدر الجهاز إلى الوضع الأفقي أو وسّع النافذة' },
  en: {
    title: 'This screen needs more width',
    body: 'Turn the device to landscape or make the window wider',
  },
};
type Env = {
  ctxs: BrowserContext[];
  pos: Page;
  kds: Page;
  owner: Page;
  invoiceId: string;
  shiftId: string;
};
let env: Env;
/** Window resize only (the pinned screen stays). */
const vp = (p: Page, w: number, h: number) => p.setViewportSize({ width: w, height: h });
const blockOf = (p: Page) => p.getByTestId('device-block');
const narrowOf = (p: Page) => p.getByTestId('device-narrow');

/** Device = pinned screen (default: the viewport), window = viewport; then loads `url`. */
async function go(
  p: Page,
  url: string,
  w: number,
  h: number,
  lang: Lang = 'ar',
  scr: [number, number] = [w, h],
) {
  await vp(p, w, h);
  if (p.url().startsWith('about:')) await p.goto('/help'); // storage needs an origin
  await setPinnedScreen(p, scr[0], scr[1]);
  await setLang(p, lang);
  await p.goto(url);
  await settle(p);
  expect(await screenSize(p), `pinned screen after load of ${url}`).toEqual(scr);
}
async function expectBlocked(p: Page, surface: 'pos' | 'kds', label: string, lang: Lang = 'ar') {
  const b = blockOf(p);
  await expect(b, `${label}: device-block`).toBeVisible();
  await expect(b).toHaveAttribute('data-surface', surface);
  await expect(p.getByTestId('device-gate-content'), `${label}: content hidden`).toBeHidden();
  await expect(p.getByTestId('app-header')).toBeHidden();
  await expect(b).toContainText(TITLE[surface][lang]);
  const d = await p.evaluate(() => ({
    sh: document.documentElement.scrollHeight,
    ih: innerHeight,
    sw: document.documentElement.scrollWidth,
    iw: innerWidth,
  }));
  expect(d.sh, `${label}: doc scrollHeight`).toBeLessThanOrEqual(d.ih);
  expect(d.sw, `${label}: doc scrollWidth`).toBeLessThanOrEqual(d.iw);
}
async function expectNarrow(p: Page, surface: 'pos' | 'kds', label: string, lang: Lang = 'ar') {
  const n = narrowOf(p);
  await expect(n, `${label}: device-narrow`).toBeVisible();
  await expect(n).toHaveAttribute('data-surface', surface);
  await expect(blockOf(p), `${label}: not a block`).toHaveCount(0);
  await expect(p.getByTestId('device-gate-content')).toBeHidden();
  await expect(n).toContainText(NARROW[lang].title);
  await expect(n).toContainText(NARROW[lang].body);
  // the AuthShell LangToggle is a button too: the card itself has no action testids
  expect(
    await n.locator('[data-testid^="device-block"]').count(),
    `${label}: no action buttons in the card`,
  ).toBe(0);
}
async function expectNoGate(p: Page, label: string) {
  await expect(blockOf(p), `${label}: no block`).toHaveCount(0);
  await expect(narrowOf(p), `${label}: no narrow`).toHaveCount(0);
}
async function pinLogin(p: Page, name: string, pin: string) {
  await expect(p.getByRole('button', { name })).toBeVisible({ timeout: 20_000 });
  await p.getByRole('button', { name }).click();
  await pressPin(p, pin);
}
async function cashierBackIn(p: Page) {
  await go(p, '/pin', 1280, 800, 'ar', [1920, 1080]);
  const tile = p.getByRole('button', { name: CASHIER_NAME });
  // /pin bounces a live PIN session straight to /pos; otherwise sign in
  if (
    await tile.waitFor({ timeout: 4_000 }).then(
      () => true,
      () => false,
    )
  ) {
    await tile.click();
    await pressPin(p, CASHIER_PIN);
  }
  await expect(p).toHaveURL(/\/pos/);
}
async function posLock(p: Page) {
  await p.getByRole('button', { name: /^قفل/ }).first().click();
  await expect(p).toHaveURL(/\/pin/);
}
const openShiftIds = async (p: Page) =>
  (await dexieAll<{ id: string; status: string }>(p, 'shifts'))
    .filter((s) => s.status === 'open')
    .map((s) => s.id);
const openShifts = async (p: Page) => (await openShiftIds(p)).length;
/** One cash sale while offline, then "New order" and a fresh takeaway draft with three waters. */
async function offlineSaleAndDraft(p: Page) {
  await p.getByRole('radio', { name: 'سفري' }).click();
  await addPlainItem(p, 'مياه');
  await p.getByRole('button', { name: /^دفع/ }).click();
  await typeAmount(p.locator('aside'), '50');
  await p.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(p).toHaveURL(/\/pos\/receipt\//);
  await p.getByRole('button', { name: 'طلب جديد' }).click();
  await p.getByRole('radio', { name: 'سفري' }).click();
  for (let i = 0; i < 3; i++) await addPlainItem(p, 'مياه');
  await expect(p.getByTestId('cart-line').first()).toBeVisible();
  await p.waitForTimeout(500);
}
const dataSnap = async (p: Page) => ({
  outbox: await dexieCount(p, 'outbox'),
  orders: await dexieCount(p, 'orders'),
  shifts: await openShiftIds(p),
});

test.describe('B/C/D. device gate', () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const mk = async () => {
      const c = await browser.newContext({
        baseURL: baseOf(),
        viewport: { width: 1280, height: 800 },
        serviceWorkers: 'block',
      });
      await pinScreen(c, 1920, 1080); // a desktop: the window is what the tests resize
      const pg = await c.newPage();
      await pg.addInitScript(() => {
        window.print = () => {};
        (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
      });
      return { c, pg };
    };
    const [a, b, o] = [await mk(), await mk(), await mk()];
    await registerPosDevice(a.pg, 'كاشير م9');
    await cashierLoginAndOpenShift(a.pg, '200');
    await a.pg.getByRole('radio', { name: 'سفري' }).click();
    await addPlainItem(a.pg, 'مياه');
    await a.pg.getByRole('button', { name: /^دفع/ }).click();
    await typeAmount(a.pg.locator('aside'), '50');
    await a.pg.getByRole('button', { name: 'تأكيد الدفع' }).click();
    await expect(a.pg).toHaveURL(/\/pos\/receipt\//);
    const invoiceId = /\/pos\/receipt\/([^/?#]+)/.exec(a.pg.url())![1]!;
    await a.pg.getByRole('button', { name: 'طلب جديد' }).click();
    const shiftId = (await openShiftIds(a.pg))[0]!;
    await registerKdsDevice(b.pg, 'مطبخ م9');
    await kitchenLogin(b.pg);
    await uiLogin(o.pg);
    env = { ctxs: [a.c, b.c, o.c], pos: a.pg, kds: b.pg, owner: o.pg, invoiceId, shiftId };
  });
  test.afterAll(async () => {
    for (const c of env?.ctxs ?? []) await c.close().catch(() => {});
  });

  // ---------- handsets (device screen short side < 600) ----------
  for (const [w, h] of [
    [390, 844],
    [844, 390],
  ] as const)
    for (const lang of ['ar', 'en'] as const)
      test(`phone ${w}x${h} ${lang}: /pos, receipt, shift report, /kds, /pin and /device-setup are blocked`, async () => {
        const L = (s: string) => `${s} @${w}x${h} ${lang}`;
        for (const url of [
          '/pos',
          `/pos/receipt/${env.invoiceId}`,
          `/pos/shift/report/${env.shiftId}`,
        ]) {
          await go(env.pos, url, w, h, lang);
          await expectBlocked(env.pos, 'pos', L(url), lang);
        }
        await go(env.kds, '/kds', w, h, lang);
        await expectBlocked(env.kds, 'kds', L('/kds'), lang);
        const fresh = await env.pos.context().newPage();
        await go(fresh, '/pin', w, h, lang);
        await expectBlocked(fresh, 'pos', L('/pin'), lang);
        await fresh.close();
        await go(env.owner, '/device-setup', w, h, lang);
        await expectBlocked(env.owner, 'pos', L('/device-setup'), lang);
        await expect(env.owner.getByLabel(/اسم الجهاز|Device name/)).toBeHidden();
        await go(env.owner, '/admin', 1280, 800, 'ar', [1920, 1080]);
        await setLang(env.pos, 'ar');
        await setLang(env.kds, 'ar');
      });

  test('phone flip (pinned screen 390x844): window 390x844 -> 844x390 stays blocked', async () => {
    await go(env.pos, '/pos', 390, 844);
    await expectBlocked(env.pos, 'pos', 'pre-flip');
    await vp(env.pos, 844, 390);
    expect(await screenSize(env.pos)).toEqual([390, 844]);
    await expectBlocked(env.pos, 'pos', '844x390 window, 390x844 screen');
  });

  // ---------- small tablet: narrow ----------
  for (const lang of ['ar', 'en'] as const)
    test(`small tablet 700x1000 ${lang}: /pos, receipt, shift report and /kds show device-narrow; /pin and /device-setup render normally`, async () => {
      for (const url of [
        '/pos',
        `/pos/receipt/${env.invoiceId}`,
        `/pos/shift/report/${env.shiftId}`,
      ]) {
        await go(env.pos, url, 700, 1000, lang);
        await expectNarrow(env.pos, 'pos', `${url} @700x1000 ${lang}`, lang);
      }
      await go(env.kds, '/kds', 700, 1000, lang);
      await expectNarrow(env.kds, 'kds', `/kds @700x1000 ${lang}`, lang);
      const fresh = await env.pos.context().newPage();
      await go(fresh, '/pin', 700, 1000, lang);
      await expectNoGate(fresh, '/pin @700x1000');
      // user tiles show the Arabic name in AR and the English name in EN: assert the keypad instead
      expect(await fresh.getByRole('button').count(), '/pin renders its tiles').toBeGreaterThan(3);
      await fresh.close();
      await go(env.owner, '/device-setup', 700, 1000, lang);
      await expectNoGate(env.owner, '/device-setup @700x1000');
      await expect(env.owner.getByLabel(/اسم الجهاز|Device name/)).toBeVisible();
      await go(env.owner, '/admin', 1280, 800, 'ar', [1920, 1080]);
      await setLang(env.pos, 'ar');
      await setLang(env.kds, 'ar');
    });

  test('small tablet rotated (pinned screen 700x1000 -> 1000x700): narrow, then ok', async () => {
    await go(env.pos, '/pos', 700, 1000);
    await expectNarrow(env.pos, 'pos', '700x1000');
    await setPinnedScreen(env.pos, 1000, 700);
    await vp(env.pos, 1000, 700);
    await expectNoGate(env.pos, '1000x700 after rotation');
    await expect(env.pos.getByTestId('app-header')).toBeVisible();
  });

  // ---------- tablets and laptops: ok, works ----------
  for (const [sw, sh, w, h, what] of [
    [800, 1280, 800, 1280, 'tablet portrait'],
    [1280, 720, 1280, 590, 'laptop maximised (review regression: was blocked)'],
    [1280, 800, 1280, 560, '8" tablet landscape with bars (review regression)'],
  ] as const)
    test(`${what}: screen ${sw}x${sh}, window ${w}x${h}: no gate, POS add-to-cart and KDS columns work`, async () => {
      await go(env.pos, '/pos', w, h, 'ar', [sw, sh]);
      await expectNoGate(env.pos, `/pos ${what}`);
      await expect(env.pos.getByTestId('app-header')).toBeVisible();
      await addPlainItem(env.pos, 'مياه');
      await expect(env.pos.getByTestId('cart-line').first()).toBeVisible();
      await go(env.kds, '/kds', w, h, 'ar', [sw, sh]);
      await expectNoGate(env.kds, `/kds ${what}`);
      await expect(env.kds.getByTestId('kds-col-preparing')).toBeVisible();
      const fresh = await env.pos.context().newPage();
      await go(fresh, '/pin', w, h, 'ar', [sw, sh]);
      await expectNoGate(fresh, `/pin ${what}`);
      await fresh.close();
      await go(env.owner, '/device-setup', w, h, 'ar', [sw, sh]);
      await expectNoGate(env.owner, `/device-setup ${what}`);
      await go(env.owner, '/admin', 1280, 800, 'ar', [1920, 1080]);
    });

  // ---------- role-aware buttons (phone) ----------
  test('anonymous (registered device, fresh tab): sign-in only, lands on /login', async () => {
    const fresh = await env.pos.context().newPage();
    await go(fresh, '/pin', 390, 844);
    await expect(fresh.getByTestId('device-block-signin')).toBeVisible();
    await expect(fresh.getByTestId('device-block-backoffice')).toHaveCount(0);
    await fresh.getByTestId('device-block-signin').click();
    await expect(fresh).toHaveURL(/\/login/);
    await fresh.close();
  });

  test('owner password: "open back office" lands on /admin', async () => {
    await go(env.owner, '/device-setup', 390, 844);
    await expect(env.owner.getByTestId('device-block-backoffice')).toBeVisible();
    await expect(env.owner.getByTestId('device-block-lock')).toHaveCount(0);
    await env.owner.getByTestId('device-block-backoffice').click();
    await expect(env.owner).toHaveURL(/\/admin/);
    await expect(blockOf(env.owner)).toHaveCount(0);
    await setPinnedScreen(env.owner, 1920, 1080);
    await vp(env.owner, 1280, 800);
  });

  test('cashier PIN: Lock only, lands on /pin (still blocked), shift stays open', async () => {
    await cashierBackIn(env.pos);
    const before = await openShifts(env.pos);
    expect(before).toBeGreaterThanOrEqual(1);
    await go(env.pos, '/pos', 390, 844);
    await expect(env.pos.getByTestId('device-block-lock')).toBeVisible();
    await expect(env.pos.getByTestId('device-block-backoffice')).toHaveCount(0);
    await env.pos.getByTestId('device-block-lock').click();
    await expect(env.pos).toHaveURL(/\/pin/);
    await expectBlocked(env.pos, 'pos', 'after Lock');
    await expect(env.pos.getByTestId('device-block-signin')).toBeVisible();
    expect(await openShifts(env.pos), 'shift still open after Lock').toBe(before);
    await cashierBackIn(env.pos);
  });

  test('kitchen PIN: Lock only, lands on /pin', async () => {
    await go(env.kds, '/kds', 390, 844);
    await expectBlocked(env.kds, 'kds', 'kds');
    await expect(env.kds.getByTestId('device-block-backoffice')).toHaveCount(0);
    await env.kds.getByTestId('device-block-lock').click();
    await expect(env.kds).toHaveURL(/\/pin/);
    await expectBlocked(env.kds, 'pos', '/pin after Lock (the /pin gate is always surface pos)');
    await setPinnedScreen(env.kds, 1920, 1080);
    await vp(env.kds, 1280, 800);
  });

  test('manager PIN: "open back office" lands on /login with the shift still open', async () => {
    await go(env.pos, '/pos', 1280, 800, 'ar', [1920, 1080]);
    await posLock(env.pos);
    await pinLogin(env.pos, MANAGER_NAME, MANAGER_PIN);
    await expect(env.pos).toHaveURL(/\/pos/);
    const before = await openShifts(env.pos);
    await setPinnedScreen(env.pos, 390, 844);
    await vp(env.pos, 390, 844);
    await expect(blockOf(env.pos)).toBeVisible();
    await expect(env.pos.getByTestId('device-block-lock')).toBeVisible();
    await env.pos.getByTestId('device-block-backoffice').click();
    await expect(env.pos).toHaveURL(/\/login/);
    expect(await openShifts(env.pos), 'shift still open').toBe(before);
    await cashierBackIn(env.pos);
    void MANAGER_EMAIL;
    void MANAGER_PASSWORD;
  });

  // ---------- C: in-page window changes with the device pinned ----------
  test('desktop 1920x1080: window 1280 -> 500 -> 1280 keeps cart, shift and pending outbox; no reload', async () => {
    const p = env.pos;
    await go(p, '/pos', 1280, 800, 'ar', [1920, 1080]);
    const ctx = p.context();
    await ctx.setOffline(true);
    try {
      await offlineSaleAndDraft(p);
      const ui = async () => ({
        url: p.url(),
        lines: await p.getByTestId('cart-line').allInnerTexts(),
        total: await p.getByTestId('total').first().innerText(),
        pill: await pendingCount(p),
      });
      const beforeUi = await ui();
      const beforeData = await dataSnap(p);
      expect(beforeUi.pill, 'pending ops exist while offline').toBeGreaterThan(0);
      expect(beforeData.outbox).toBeGreaterThan(0);
      expect(beforeUi.lines.length).toBeGreaterThan(0);
      await p.evaluate(() => ((window as unknown as { __m9: number }).__m9 = 1));

      await vp(p, 500, 800);
      expect(await screenSize(p), 'screen unchanged by the resize').toEqual([1920, 1080]);
      await expectNarrow(p, 'pos', '500x800 on a 1920x1080 screen');
      await p.waitForTimeout(500);
      expect(await dataSnap(p), 'outbox, orders, open shift unchanged while gated').toEqual(
        beforeData,
      );
      expect(await p.evaluate(() => (window as unknown as { __m9?: number }).__m9)).toBe(1);

      await vp(p, 1280, 800);
      await expectNoGate(p, 'back at 1280x800');
      expect(
        await p.evaluate(() => (window as unknown as { __m9?: number }).__m9),
        'no reload',
      ).toBe(1);
      expect(await ui(), 'same url, cart lines, total, pending count').toEqual(beforeUi);
      expect(await dataSnap(p), 'same outbox, orders, shift').toEqual(beforeData);
      expect(p.url()).not.toMatch(/shift\/open/);
    } finally {
      await ctx.setOffline(false);
    }
    await expect.poll(() => pendingCount(p), { timeout: 60_000 }).toBe(0);
  });

  for (const [gate, w, h, scr] of [
    ['narrow', 500, 800, [1920, 1080]],
    ['block', 390, 844, [390, 844]],
  ] as const)
    test(`sync keeps running while the gate shows (${gate}): going online drains the outbox`, async () => {
      const p = env.pos;
      await go(p, '/pos', 1280, 800, 'ar', [1920, 1080]);
      const ctx = p.context();
      await ctx.setOffline(true);
      try {
        await offlineSaleAndDraft(p);
        expect(await dexieCount(p, 'outbox'), 'ops queued offline').toBeGreaterThan(0);
        await setPinnedScreen(p, scr[0], scr[1]);
        await vp(p, w, h);
        if (gate === 'narrow') await expectNarrow(p, 'pos', 'gated offline');
        else await expectBlocked(p, 'pos', 'gated offline');
      } finally {
        await ctx.setOffline(false);
      }
      // the gate is still showing; the sync scheduler runs from main.tsx, so the queue must drain
      await expect.poll(() => dexieCount(p, 'outbox'), { timeout: 60_000 }).toBe(0);
      if (gate === 'narrow') await expect(narrowOf(p)).toBeVisible();
      else await expect(blockOf(p)).toBeVisible();
      await setPinnedScreen(p, 1920, 1080);
      await vp(p, 1280, 800);
      await expectNoGate(p, 'restored');
      await expect(p.getByTestId('cart-line').first()).toBeVisible();
    });

  test('tablet split screen (pinned 1280x800): window 1280 -> 640 -> 1280 is ok, narrow, ok', async () => {
    const p = env.pos;
    await go(p, '/pos', 1280, 800);
    await expectNoGate(p, '1280');
    await vp(p, 640, 800);
    expect(await screenSize(p)).toEqual([1280, 800]);
    await expectNarrow(p, 'pos', '640x800 split');
    await vp(p, 1280, 800);
    await expectNoGate(p, 'restored');
  });

  test('soft keyboard (pinned 1280x800): window height 800 -> 400 -> 800 never gates', async () => {
    const p = env.pos;
    await go(p, '/pos', 1280, 800);
    for (const h of [400, 300, 800]) {
      await vp(p, 1280, h);
      await p.waitForTimeout(300);
      expect(await screenSize(p)).toEqual([1280, 800]);
      await expectNoGate(p, `1280x${h}`);
    }
    await go(p, '/pos', 1280, 800, 'ar', [1920, 1080]);
  });

  // ---------- D: tablet regression ----------
  test('tablet regression: POS and KDS fit the page at 1280x720, 1280x800 and 800x1280', async () => {
    for (const [w, h] of [
      [1280, 720],
      [1280, 800],
      [800, 1280],
    ] as const) {
      const tier = { name: `${w}x${h}`, w, h } as never;
      for (const [p, url] of [
        [env.pos, '/pos'],
        [env.pos, '/pos/orders'],
        [env.kds, '/kds'],
      ] as const) {
        await go(p, url, w, h);
        await checkScreen(p, `${url} @${w}x${h}`, tier);
      }
    }
    expectNoProblems();
  });
});
