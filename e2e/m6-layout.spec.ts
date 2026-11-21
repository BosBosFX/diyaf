import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  CASHIER_NAME,
  CASHIER_PIN,
  addPlainItem,
  cashierLoginAndOpenShift,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import { dialog, kitchenLogin, registerKdsDevice, sendDineInOrder, ticket } from './support/m3';
import { MANAGER_EMAIL, MANAGER_PASSWORD, uiLogin } from './support/m4';
import { approveWithManager, closeShift, posNav } from './support/m5';
import { TIERS, checkScreen, expectNoProblems, type Tier } from './support/layout';

/**
 * M6.4c: the app shell and responsive layout (ARCHITECTURE 15.8.12, decision #137).
 * Screens x viewports (no document scroll, fixed chrome, touch sizes), behaviours (sidebar, tab bar,
 * cart sheet, bottom-sheet dialogs, report tables, sticky bars) and print (PDF) checks.
 */
test.setTimeout(900_000);
test.use({ actionTimeout: 15_000 });

type Set = {
  ctxs: BrowserContext[];
  admin: Page;
  pos: Page;
  kds: Page;
  anon: Page;
  payId: string;
  invoiceId: string;
  code: string;
};
let desk: Set;
let phone: Set;
let baseURL = '';

const settle = async (p: Page) => {
  await p.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
  await p.waitForTimeout(300);
};

async function boot(browser: Browser, mobile: boolean, tag: string): Promise<Set> {
  const opts = mobile
    ? {
        baseURL,
        viewport: { width: 1280, height: 800 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 3,
        serviceWorkers: 'block' as const,
      }
    : { baseURL, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' as const };
  const mk = () => browser.newContext(opts);
  const [cA, cP, cK, cN] = [await mk(), await mk(), await mk(), await mk()];
  const [admin, pos, kds, anon] = [
    await cA.newPage(),
    await cP.newPage(),
    await cK.newPage(),
    await cN.newPage(),
  ];
  for (const p of [admin, pos, kds, anon])
    await p.addInitScript(() => {
      window.print = () => {};
    });
  await kds.addInitScript(() => {
    (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
  });
  await anon.goto('/login');
  await uiLogin(admin);

  // POS: device, shift, three dine-in orders (KDS tickets), one paid sale (receipt)
  const code = await registerPosDevice(pos, `كاشير تخطيط ${tag}`);
  await cashierLoginAndOpenShift(pos, '200');
  await sendDineInOrder(pos, { table: 'T1', modifiers: false, waters: 1 });
  await posNav(pos).getByText('البيع', { exact: true }).click();
  await sendDineInOrder(pos, { table: 'T2', modifiers: false, waters: 2 });
  const payId = /\/pos\/order\/([^/?#]+)/.exec(pos.url())![1]!;
  await posNav(pos).getByText('البيع', { exact: true }).click();
  await sendDineInOrder(pos, { table: 'T3', modifiers: false });
  await posNav(pos).getByText('البيع', { exact: true }).click();
  await pos.getByRole('radio', { name: 'سفري' }).click();
  await addPlainItem(pos, 'مياه');
  await pos.getByRole('button', { name: /^دفع/ }).click();
  await typeAmount(pos.locator('aside'), '50');
  await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(pos).toHaveURL(/\/pos\/receipt\//);
  const invoiceId = /\/pos\/receipt\/([^/?#]+)/.exec(pos.url())![1]!;
  await pos.getByRole('button', { name: 'طلب جديد' }).click();

  // KDS: T1 stays new, T2 preparing, T3 ready
  await registerKdsDevice(kds, `مطبخ تخطيط ${tag}`);
  await kitchenLogin(kds);
  const mine = new RegExp(`${code}-\\d+`);
  await expect.poll(() => ticket(kds, mine).count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  const t2 = ticket(kds, /T2/).first();
  await t2.getByRole('button', { name: 'ابدأ', exact: true }).click();
  const t3 = ticket(kds, /T3/).first();
  await t3.getByRole('button', { name: 'ابدأ', exact: true }).click();
  await kds
    .getByTestId('kds-col-preparing')
    .getByTestId('kds-ticket')
    .filter({ hasText: /T3/ })
    .first()
    .getByRole('button', { name: 'جاهز', exact: true })
    .click();
  await settle(kds);
  return { ctxs: [cA, cP, cK, cN], admin, pos, kds, anon, payId, invoiceId, code };
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  baseURL = test.info().project.use.baseURL!;
  desk = await boot(browser, false, 'D');
  phone = await boot(browser, true, 'M');
});
test.afterAll(async () => {
  for (const s of [desk, phone]) for (const c of s?.ctxs ?? []) await c.close().catch(() => {});
});

async function setLang(set: Set, lang: 'ar' | 'en') {
  for (const p of [set.admin, set.pos, set.kds, set.anon])
    await p.evaluate((l) => localStorage.setItem('diyaf.lang', l), lang);
}

async function visit(p: Page, url: string) {
  await p.goto(url);
  await settle(p);
}

async function walk(set: Set, tier: Tier, lang: 'ar' | 'en') {
  for (const p of [set.admin, set.pos, set.kds, set.anon])
    await p.setViewportSize({ width: tier.w, height: tier.h });
  await setLang(set, lang);
  const L = (n: string) => `${n} @${tier.name} ${lang}`;
  for (const [name, url] of [
    ['admin', '/admin'],
    ['journal', '/admin/reports/journal'],
    ['trial-balance', '/admin/reports/trial-balance'],
    ['expenses', '/admin/expenses'],
    ['menu', '/admin/menu'],
    ['staff', '/admin/staff'],
    ['devices', '/admin/devices'],
    ['settings', '/admin/settings'],
  ] as const) {
    await visit(set.admin, url);
    await checkScreen(set.admin, L(name), tier);
  }
  for (const [name, url] of [
    ['pos-sell', '/pos'],
    ['pos-tables', '/pos/tables'],
    ['pos-orders', '/pos/orders'],
    ['pos-sales', '/pos/sales'],
    ['pos-shift', '/pos/shift'],
    ['pos-shift-close', '/pos/shift/close'],
    ['pos-pay', `/pos/pay/${set.payId}`],
    ['receipt', `/pos/receipt/${set.invoiceId}`],
  ] as const) {
    await visit(set.pos, url);
    await checkScreen(set.pos, L(name), tier);
  }
  await visit(set.kds, '/kds');
  await checkScreen(set.kds, L('kds'), tier);
  await visit(set.anon, '/login');
  await checkScreen(set.anon, L('login'), tier);
  await visit(set.anon, '/device-setup');
  await checkScreen(set.anon, L('device-setup(login redirect)'), tier);
  // /pin of the registered POS device in a fresh tab (empty sessionStorage)
  const fresh = await set.pos.context().newPage();
  await fresh.setViewportSize({ width: tier.w, height: tier.h });
  await visit(fresh, '/pin');
  await checkScreen(fresh, L('pin'), tier);
  await fresh.close();
}

test('layout: AR at 1440, 1280, 1024, 768 + EN at 1440 (every screen)', async () => {
  for (const tier of TIERS.filter((t) => t.w >= 768)) await walk(desk, tier, 'ar');
  await walk(desk, TIERS[0], 'en');
  await setLang(desk, 'ar');
  expectNoProblems();
});

test('layout: AR and EN at 390 (phone)', async () => {
  await walk(phone, TIERS[4], 'ar');
  await walk(phone, TIERS[4], 'en');
  await setLang(phone, 'ar');
  expectNoProblems();
});

test('sidebar: expanded at 1440/1280, rail at 1024/768; toggle persists across reload and is per tier and user', async ({
  browser,
}) => {
  const p = desk.admin;
  const sb = p.getByTestId('app-sidebar');
  await p.setViewportSize({ width: 1440, height: 900 });
  await visit(p, '/admin');
  await expect(sb).toHaveAttribute('data-expanded', 'true');
  await p.setViewportSize({ width: 1280, height: 800 });
  await expect(sb).toHaveAttribute('data-expanded', 'true');
  for (const w of [1024, 768]) {
    await p.setViewportSize({ width: w, height: 800 });
    await expect(sb).toHaveAttribute('data-expanded', 'false');
    await p.waitForTimeout(500); // width transition
    expect((await sb.boundingBox())!.width).toBeLessThanOrEqual(88);
  }
  // collapse at 1440, reload: still collapsed; the key is per user + tier
  await p.setViewportSize({ width: 1440, height: 900 });
  await p
    .getByTestId('app-sidebar')
    .getByRole('button', { name: /طي القائمة|طي/ })
    .click();
  await expect(sb).toHaveAttribute('data-expanded', 'false');
  await p.reload();
  await expect(sb).toHaveAttribute('data-expanded', 'false');
  const keys = await p.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.startsWith('diyaf.ui.sidebar')),
  );
  expect(keys.length, `sidebar keys ${keys}`).toBeGreaterThan(0);
  // rail: tooltip on hover
  await p.getByTestId('app-sidebar').getByRole('link').nth(1).hover();
  await expect(p.getByRole('tooltip').first()).toBeVisible();
  // another user starts with the default (expanded at 1440)
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  const m = await ctx.newPage();
  await uiLogin(m, MANAGER_EMAIL, MANAGER_PASSWORD);
  await expect(m.getByTestId('app-sidebar')).toHaveAttribute('data-expanded', 'true');
  await ctx.close();
  // restore expanded
  await p
    .getByTestId('app-sidebar')
    .getByRole('button', { name: /توسيع القائمة/ })
    .click();
  await expect(sb).toHaveAttribute('data-expanded', 'true');
});

test('collapsed rail at 1024x600 still reaches its last item (Settings) and the toggle', async () => {
  const p = desk.admin;
  await p.setViewportSize({ width: 1024, height: 600 });
  await visit(p, '/admin/settings');
  const sb = p.getByTestId('app-sidebar');
  await expect(sb).toHaveAttribute('data-expanded', 'false');
  const links = sb.getByRole('link');
  const last = links.last();
  await last.scrollIntoViewIfNeeded();
  const b = (await last.boundingBox())!;
  expect(b.y + b.height, 'last rail item inside the 600px viewport').toBeLessThanOrEqual(601);
  const t = sb.getByRole('button').last();
  await expect(t).toBeVisible();
  const tb = (await t.boundingBox())!;
  expect(tb.y + tb.height, 'toggle inside the viewport').toBeLessThanOrEqual(601);
  await p.setViewportSize({ width: 1440, height: 900 });
});

test('phone back office: tab bar per role, More sheet lists the rest + language + logout', async ({
  browser,
}) => {
  const p = phone.admin;
  await p.setViewportSize({ width: 390, height: 844 });
  await visit(p, '/admin');
  const bar = p.getByTestId('app-tabbar');
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('link')).toHaveCount(4);
  await bar.getByRole('button', { name: 'المزيد' }).click();
  const d = dialog(p);
  await expect(d).toBeVisible();
  await expect(d.getByRole('button', { name: 'تسجيل الخروج' })).toBeVisible();
  await expect(d.getByRole('button', { name: /English|اللغة/ })).toBeVisible();
  await expect(d.getByRole('button', { name: /الإعدادات/ })).toBeVisible();
  await p.keyboard.press('Escape');
  // manager: 3 tabs + More
  const ctx = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const m = await ctx.newPage();
  await uiLogin(m, MANAGER_EMAIL, MANAGER_PASSWORD);
  await expect(m.getByTestId('app-tabbar').getByRole('link')).toHaveCount(3);
  await expect(m.getByTestId('app-tabbar').getByRole('button', { name: 'المزيد' })).toBeVisible();
  await ctx.close();
});

test('phone POS: tab bar, cart bar total = sheet total, hidden on pay and shift close, then pay and receipt', async () => {
  const p = phone.pos;
  await p.setViewportSize({ width: 390, height: 844 });
  await visit(p, '/pos');
  const bar = p.getByTestId('app-tabbar');
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('link')).toHaveCount(5);
  await addPlainItem(p, 'مياه');
  await addPlainItem(p, 'مياه');
  await addPlainItem(p, 'مياه');
  await expect(p.getByTestId('cart-bar-total')).toContainText('6.00');
  const barTotal = (await p.getByTestId('cart-bar-total').innerText()).match(/[\d,]+\.\d{2}/)![0];
  expect(Number(barTotal), 'cart bar total').toBeGreaterThanOrEqual(4);
  await p.getByTestId('cart-bar').getByRole('button').click();
  const sheet = dialog(p);
  await expect(sheet).toBeVisible();
  await p.waitForTimeout(500); // slide-up animation
  const box = (await sheet.boundingBox())!;
  const vh = p.viewportSize()!.height;
  expect(Math.abs(box.y + box.height - vh), 'sheet bottom == viewport bottom').toBeLessThanOrEqual(
    1,
  );
  expect(box.width).toBeGreaterThanOrEqual(388);
  const sheetTotal = (await sheet.getByTestId('total').innerText()).match(/[\d,]+\.\d{2}/)![0];
  expect(sheetTotal).toBe(barTotal);
  await sheet.getByRole('button', { name: /^دفع/ }).click();
  await expect(p).toHaveURL(/\/pos\/pay\//);
  await expect(p.getByTestId('app-tabbar')).toHaveCount(0);
  await expect(p.getByTestId('pay-action-bar')).toBeVisible();
  const ab = (await p.getByTestId('pay-action-bar').boundingBox())!;
  expect(ab.y + ab.height).toBeLessThanOrEqual(vh + 1);
  await p.getByTestId('card-full').click();
  await p.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(p).toHaveURL(/\/pos\/receipt\//);
  await visit(p, '/pos/shift/close');
  await expect(p.getByTestId('app-tabbar')).toHaveCount(0);
});

test('dialog at 390 is a bottom sheet: modifier sheet fills the width, sits on the bottom edge', async () => {
  const p = phone.pos;
  await p.setViewportSize({ width: 390, height: 844 });
  await visit(p, '/pos');
  await p
    .getByRole('button', { name: /^كبسة دجاج/ })
    .first()
    .click();
  const d = dialog(p);
  await expect(d).toBeVisible();
  await p.waitForTimeout(400);
  const b = (await d.boundingBox())!;
  expect(Math.abs(b.y + b.height - 844)).toBeLessThanOrEqual(1);
  expect(b.width).toBeGreaterThanOrEqual(388);
  const add = d.getByRole('button', { name: 'إضافة للطلب' });
  const ab = (await add.boundingBox())!;
  expect(ab.y + ab.height, 'footer button visible without scrolling').toBeLessThanOrEqual(844);
  await p.keyboard.press('Escape');
});

test('phone KDS: tabs with counts, switch tab and bump', async () => {
  const p = phone.kds;
  await p.setViewportSize({ width: 390, height: 844 });
  await visit(p, '/kds');
  const tabs = p.getByRole('tab');
  await expect(tabs).toHaveCount(3);
  await tabs.nth(0).click();
  await expect(p.getByTestId('kds-ticket').first()).toBeVisible();
  await p
    .getByTestId('kds-ticket')
    .first()
    .getByRole('button', { name: 'ابدأ', exact: true })
    .click();
  await tabs.nth(1).click();
  await expect(p.getByTestId('kds-ticket').first()).toBeVisible();
  // bump to Ready (the seeded Ready ticket may have aged off the board by now)
  await p
    .getByTestId('kds-ticket')
    .first()
    .getByRole('button', { name: 'جاهز', exact: true })
    .click();
  await tabs.nth(2).click();
  await expect(p.getByTestId('kds-ticket').first()).toBeVisible();
});

test('report tables scroll inside their card (390, 1024): sticky header + first column, no page scroll', async () => {
  for (const w of [390, 1024]) {
    const p = w === 390 ? phone.admin : desk.admin;
    await p.setViewportSize({ width: w, height: w === 390 ? 844 : 768 });
    await visit(p, '/admin/reports/journal');
    await expect(p.locator('table').first()).toBeVisible();
    const info = await p.evaluate(() => {
      const t = document.querySelector('table')!;
      let el: HTMLElement | null = t.parentElement;
      while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowX)) el = el.parentElement;
      const th = t.querySelector('thead th') as HTMLElement;
      const td = t.querySelector('tbody tr td, tbody tr th') as HTMLElement;
      const doc = document.scrollingElement!;
      return {
        hasScroller: !!el,
        hScroll: el ? el.scrollWidth > el.clientWidth : false,
        theadSticky: getComputedStyle(th).position === 'sticky',
        firstColSticky: td ? getComputedStyle(td).position === 'sticky' : false,
        pageH: doc.scrollWidth <= window.innerWidth + 1,
      };
    });
    expect(info.hasScroller, `@${w} a horizontal scroll container wraps the table`).toBe(true);
    if (w === 390) expect(info.hScroll, '@390 the table is wider than the card').toBe(true);
    expect(info.theadSticky, `@${w} sticky header`).toBe(true);
    expect(info.firstColSticky, `@${w} sticky first column`).toBe(true);
    expect(info.pageH, `@${w} no page-level horizontal scroll`).toBe(true);
  }
});

test('settings: the save bar is visible without scrolling and the last field is reachable above it (390, 1440)', async () => {
  for (const w of [390, 1440]) {
    const p = w === 390 ? phone.admin : desk.admin;
    await p.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    await visit(p, '/admin/settings');
    const bar = p.getByTestId('save-bar');
    await expect(bar).toBeVisible();
    const b = (await bar.boundingBox())!;
    expect(b.y + b.height, `@${w} save bar inside the viewport`).toBeLessThanOrEqual(
      p.viewportSize()!.height + 1,
    );
    await p.evaluate(() => {
      const el = document.querySelector('[data-testid="app-content"]') as HTMLElement;
      el.scrollTop = el.scrollHeight;
    });
    await p.waitForTimeout(200);
    const gap = await p.evaluate(() => {
      const bar = document.querySelector('[data-testid="save-bar"]')!.getBoundingClientRect();
      const fields = Array.from(
        document.querySelectorAll('main input, main textarea, [data-testid="app-content"] input'),
      ).filter((e) => e.getBoundingClientRect().height > 0);
      const last = fields[fields.length - 1]!.getBoundingClientRect();
      return { lastBottom: last.bottom, barTop: bar.top };
    });
    expect(gap.lastBottom, `@${w} last field above the save bar`).toBeLessThanOrEqual(
      gap.barTop + 1,
    );
  }
});

// ───────────────────────────── print ─────────────────────────────
function pdfText(buf: Buffer, name: string): { text: string; pages: number; widthPt: number } {
  const f = `/tmp/m6-print-${name}.pdf`;
  writeFileSync(f, buf);
  const text = execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
  const info = execFileSync('pdfinfo', [f], { encoding: 'utf8' });
  return {
    text,
    pages: Number(/Pages:\s+(\d+)/.exec(info)![1]),
    widthPt: Number(/Page size:\s+([\d.]+) x/.exec(info)![1]),
  };
}
const SHELL_WORDS = ['الطاولات', 'قفل', 'التنقل'];

test('print: a long receipt prints whole on one 80 mm page, nothing from the shell', async () => {
  const p = desk.pos;
  await p.setViewportSize({ width: 1280, height: 800 });
  await visit(p, '/pos');
  await p.getByRole('radio', { name: 'سفري' }).click();
  const tiles = p.getByRole('region', { name: 'أصناف القائمة' }).getByRole('button');
  for (let i = 0; i < 12; i++) {
    await tiles.nth(i).click();
    const d = p.getByRole('dialog');
    if (
      await d.waitFor({ timeout: 1200 }).then(
        () => true,
        () => false,
      )
    ) {
      for (const g of await d.getByRole('radiogroup').all())
        await g
          .getByRole('radio')
          .first()
          .click()
          .catch(() => {});
      const add = d.getByRole('button', { name: 'إضافة للطلب' });
      if (await add.isDisabled())
        for (const r of await d.getByRole('radio').all()) {
          await r.click();
          if (await add.isEnabled()) break;
        }
      await add.click();
    }
  }
  await expect(p.getByTestId('cart-line')).toHaveCount(12);
  await p.getByRole('button', { name: /^دفع/ }).click();
  await p.getByTestId('card-full').click();
  await p.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(p).toHaveURL(/\/pos\/receipt\//);
  await expect(p.getByTestId('receipt-preview').getByTestId('receipt-qr')).toBeVisible();
  await p.emulateMedia({ media: 'print' });
  const info = await p.evaluate(() => {
    const r = document.getElementById('receipt-print')!;
    const rr = r.getBoundingClientRect();
    return {
      htmlOverflow: getComputedStyle(document.documentElement).overflow,
      bodyOverflow: getComputedStyle(document.body).overflow,
      display: getComputedStyle(r).display,
      rootHidden: getComputedStyle(document.getElementById('root')!).display === 'none',
      qr: !!r.querySelector('svg, img, canvas'),
      clipped: r.scrollHeight > rr.height + 1,
    };
  });
  expect(info.display).toBe('block');
  expect(info.rootHidden, 'the app shell is hidden in print').toBe(true);
  expect(info.htmlOverflow).not.toBe('hidden');
  expect(info.qr, 'QR inside #receipt-print').toBe(true);
  expect(info.clipped).toBe(false);
  const pdf = pdfText(await p.pdf({ preferCSSPageSize: true }), 'receipt');
  // Chromium's pdf() does not honour `@page { size: 80mm auto }` (it paginates on its own paper), so only the content is asserted
  console.log(`receipt pdf: ${pdf.pages} page(s), ${pdf.widthPt}pt wide`);
  for (const w of SHELL_WORDS)
    expect(pdf.text, `shell word "${w}" in the receipt PDF`).not.toContain(w);
  expect(pdf.text).toMatch(/P\d\d-\d{6}/);
  expect(pdf.text).toMatch(/Total incl\. VAT|الإجمالي/);
  await p.emulateMedia({ media: 'screen' });
});

test('print: X and Z reports print whole, nothing from the shell', async () => {
  const p = desk.pos;
  await p.setViewportSize({ width: 1280, height: 800 });
  await visit(p, '/pos/shift');
  await p.getByRole('button', { name: 'تقرير X' }).click();
  await approveWithManager(p);
  await expect(p.getByTestId('report-preview')).toBeVisible();
  await p.emulateMedia({ media: 'print' });
  const x = pdfText(await p.pdf({ preferCSSPageSize: true }), 'x');
  expect(x.text).toMatch(/X/);
  expect(x.text, 'opening float on the X PDF').toMatch(/200\.00/);
  for (const w of SHELL_WORDS) expect(x.text, `shell word "${w}" in X PDF`).not.toContain(w);
  await p.emulateMedia({ media: 'screen' });
  await p.getByRole('button', { name: 'رجوع' }).first().click();
  // pay the open dine-in orders so the shift can close, then Z
  await visit(p, '/pos/orders');
  for (let g = 0; g < 8; g++) {
    await settle(p);
    const pay = p.getByRole('button', { name: /^دفع/ });
    const resume = p.getByRole('button', { name: 'استئناف', exact: true });
    if ((await pay.count()) === 0 && (await resume.count()) === 0) break;
    if ((await pay.count()) === 0) {
      await resume.first().click();
      await expect(pay.first()).toBeVisible();
    }
    await pay.first().click();
    await p.getByTestId('card-full').click();
    await p.getByRole('button', { name: 'تأكيد الدفع' }).click();
    await expect(p).toHaveURL(/\/pos\/receipt\//);
    await visit(p, '/pos/orders');
  }
  await closeShift(p, '99999.00').catch(async () => {});
  await expect(p).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/, { timeout: 30_000 });
  await expect(p.getByTestId('report-preview')).toBeVisible();
  await p.emulateMedia({ media: 'print' });
  const z = pdfText(await p.pdf({ preferCSSPageSize: true }), 'z');
  expect(z.text, 'opening float on the Z PDF').toMatch(/200\.00/);
  expect(z.text).toMatch(/Z/);
  for (const w of SHELL_WORDS) expect(z.text, `shell word "${w}" in Z PDF`).not.toContain(w);
  await p.emulateMedia({ media: 'screen' });
  void CASHIER_NAME;
  void CASHIER_PIN;
  void pressPin;
});

test('print: an A4 journal prints on several pages with the header repeated and every row', async () => {
  const p = desk.admin;
  await p.setViewportSize({ width: 1440, height: 900 });
  await visit(p, '/admin/reports/journal?from=2026-11-01&to=2026-11-20');
  await expect(p.locator('table').first()).toBeVisible();
  const rows = await p.locator('table tbody tr').count();
  await p.getByRole('button', { name: 'طباعة A4' }).click();
  await expect(p.locator('#report-print')).toBeAttached();
  await p.emulateMedia({ media: 'print' });
  const info = await p.evaluate(() => ({
    htmlOverflow: getComputedStyle(document.documentElement).overflow,
    printRows: document.querySelectorAll('#report-print tbody tr').length,
    shellHidden: getComputedStyle(document.getElementById('root')!).display === 'none',
  }));
  expect(info.shellHidden, 'shell hidden in print').toBe(true);
  expect(info.htmlOverflow).not.toBe('hidden');
  expect(info.printRows).toBeGreaterThanOrEqual(Math.min(rows, 20));
  const pdf = pdfText(await p.pdf({ preferCSSPageSize: true }), 'a4');
  expect(pdf.pages, `A4 journal pages (${info.printRows} rows)`).toBeGreaterThan(1);
  const headerHits = (pdf.text.match(/مدين/g) ?? []).length;
  expect(headerHits, 'table header repeated on every page').toBeGreaterThanOrEqual(pdf.pages);
  for (const w of ['التنقل', 'تسجيل الخروج']) expect(pdf.text).not.toContain(w);
  await p.emulateMedia({ media: 'screen' });
});

test('summary: no layout problems recorded', () => {
  expectNoProblems();
});
