import { expect, test, type Page } from '@playwright/test';
import {
  CASHIER_NAME,
  CASHIER_PIN,
  addPlainItem,
  listInvoices,
  pendingCount,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import { api, uiLogin } from './support/m4';
import { overflowProblem } from './support/m9';
import {
  COMPANY_CR,
  JEDDAH,
  JEDDAH_EMAIL,
  JEDDAH_PASSWORD,
  RIYADH,
  addDaysToBusinessDate,
  pinLoginAndOpenShift,
  registerDeviceInBranch,
} from './support/m13';

/**
 * M13.4 (ARCHITECTURE 19.10): the owner switches branches, a Jeddah admin is locked to Jeddah, an item
 * marked unavailable in Riyadh disappears from a Riyadh POS after a pull, and a Jeddah receipt prints the
 * Jeddah branch with the company CR.
 */
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000, viewport: { width: 1280, height: 900 } });

const HIDDEN_ITEM = 'سلطة خضراء';
const sw = (p: Page) => p.getByTestId('branch-switcher');
const settle = (p: Page) => p.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});

type Summary = {
  branchId: string | null;
  today: { netSales: number; orders: number };
  trend: { netSales: number }[];
  byBranch?: { id: string; nameAr: string; netSales: number }[];
};
type Sales = {
  header: { branchId: string | null };
  totals: { netSales: number; invoiceCount: number };
};

async function pick(p: Page, label: string): Promise<Summary> {
  const resp = p.waitForResponse(
    (r) =>
      r.url().includes('/api/v1/dashboard/summary') && r.ok() && r.request().method() === 'GET',
  );
  await sw(p).selectOption({ label });
  return (await (await resp).json()) as Summary;
}

test('owner: Riyadh -> Jeddah -> All changes the dashboard per-branch card and the report totals', async ({
  page,
  request,
}) => {
  const token = await uiLogin(page);
  const first = page.waitForResponse(
    (r) =>
      r.url().includes('/api/v1/dashboard/summary') && r.ok() && r.request().method() === 'GET',
  );
  await page.goto('/admin');
  await expect(sw(page)).toBeVisible();
  await expect(page.getByTestId('branch-chip')).toHaveCount(0);

  // consolidated first: per-branch card with both branches
  // the owner starts on "All branches"
  const all0 = (await (await first).json()) as Summary;
  await expect(sw(page)).toHaveValue('all');
  await expect(page.getByTestId('by-branch')).toBeVisible();
  await expect(page.getByTestId('by-branch')).toContainText(RIYADH);
  await expect(page.getByTestId('by-branch')).toContainText(JEDDAH);
  expect(all0.byBranch?.map((b) => b.nameAr)).toEqual([RIYADH, JEDDAH]);
  expect(all0.byBranch!.reduce((s, b) => s + b.netSales, 0)).toBe(all0.today.netSales);

  const riyadh = await pick(page, RIYADH);
  await expect(page.getByTestId('by-branch')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.locator('#app-content')).toContainText(RIYADH);
  expect(riyadh.branchId).toBe(all0.byBranch![0]!.id);

  const jeddah = await pick(page, JEDDAH);
  await expect(page.getByTestId('by-branch')).toHaveCount(0);
  await expect(page.locator('#app-content')).toContainText(JEDDAH);
  expect(jeddah.branchId).toBe(all0.byBranch![1]!.id);
  // the 7-day trend differs per branch and the consolidated one is the sum
  const sum = (s: Summary) => s.trend.reduce((a, d) => a + d.netSales, 0);
  expect(sum(riyadh)).toBeGreaterThan(0);
  expect(sum(jeddah)).toBeGreaterThan(0);
  expect(sum(riyadh)).not.toBe(sum(jeddah));
  expect(sum(all0)).toBe(sum(riyadh) + sum(jeddah));
  await sw(page).selectOption({ label: 'كل الفروع' });
  await expect(page.getByTestId('by-branch')).toBeVisible();

  // reports: the UI scope drives the request; totals differ per branch and add up
  const to = (await api<{ businessDate: string }>(request, token, '/dashboard/summary'))
    .businessDate;
  const from = addDaysToBusinessDate(to, -25);
  const totals: Record<string, Sales> = {};
  // open the report on "All branches", then switch on the page: the UI scope drives the request
  await sw(page).selectOption({ label: 'كل الفروع' });
  await page.goto(`/admin/reports/sales-summary?from=${from}&to=${to}`);
  await settle(page);
  await expect(page.locator('#app-content')).toContainText(/\d/);
  expect(await overflowProblem(page), 'report all').toBeNull();
  for (const [key, label] of [
    ['riyadh', RIYADH],
    ['jeddah', JEDDAH],
  ] as const) {
    const resp = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/reports/sales-summary') &&
        r.ok() &&
        r.request().method() === 'GET',
    );
    await sw(page).selectOption({ label });
    totals[key] = (await (await resp).json()) as Sales;
    await settle(page);
    expect(await overflowProblem(page), `report ${key}`).toBeNull();
  }
  totals.all = await api<Sales>(request, token, `/reports/sales-summary?from=${from}&to=${to}`);
  expect(totals.riyadh!.header.branchId).toBeTruthy();
  expect(totals.jeddah!.header.branchId).toBeTruthy();
  expect(totals.all!.header.branchId).toBeNull();
  expect(totals.riyadh!.totals.netSales).not.toBe(totals.jeddah!.totals.netSales);
  expect(totals.jeddah!.totals.netSales).toBeGreaterThan(0);
  expect(totals.all!.totals.netSales).toBe(
    totals.riyadh!.totals.netSales + totals.jeddah!.totals.netSales,
  );
  expect(totals.all!.totals.invoiceCount).toBe(
    totals.riyadh!.totals.invoiceCount + totals.jeddah!.totals.invoiceCount,
  );
});

test('jeddah@diyaf.demo sees only Jeddah: chip, own staff and devices, read-only menu, no Settings/Modifiers/Stations', async ({
  page,
}) => {
  await uiLogin(page, JEDDAH_EMAIL, JEDDAH_PASSWORD);
  await page.goto('/admin');
  await expect(page.getByTestId('branch-chip')).toHaveText(JEDDAH);
  await expect(sw(page)).toHaveCount(0);
  await expect(page.getByTestId('by-branch')).toHaveCount(0);

  const nav = page.getByRole('navigation').first();
  for (const gone of ['إعدادات المنشأة', 'الإضافات', 'محطات المطبخ'])
    await expect(page.getByRole('link', { name: gone, exact: true }), gone).toHaveCount(0);
  await expect(nav).toBeVisible();

  await page.goto('/admin/staff');
  const main = page.locator('#app-content');
  await expect(main).toContainText('نورة الزهراني');
  await expect(main).toContainText('ماجد الغامدي');
  await expect(main).not.toContainText(CASHIER_NAME);
  await expect(main).not.toContainText('فهد الشمري');

  await page.goto('/admin/devices');
  await expect(main).toContainText('H02');
  await expect(main).not.toContainText('H01');

  await page.goto('/admin/menu');
  await expect(page.getByText('قائمة الطعام مشتركة بين كل الفروع').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'صنف جديد' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'فئة جديدة' })).toHaveCount(0);
  // availability toggles of its own branch are allowed
  await expect(page.getByRole('switch', { name: /متوفر في فرع جدة/ }).first()).toBeVisible();

  // tenant-level screens are not reachable
  for (const path of ['/admin/settings', '/admin/modifiers', '/admin/stations']) {
    await page.goto(path);
    await expect(page, path).not.toHaveURL(new RegExp(`${path}$`));
  }
});

test('owner marks an item unavailable in Riyadh: a Riyadh POS drops it after a pull', async ({
  browser,
  page,
}) => {
  test.setTimeout(240_000);
  const posCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pos = await posCtx.newPage();
  const { code } = await registerPosDevice(pos, 'كاشير الرياض م13').then((c) => ({ code: c }));
  expect(code).toBeTruthy();
  await pinLoginAndOpenShift(pos, CASHIER_NAME, CASHIER_PIN, '100');
  const item = pos.getByRole('button', { name: new RegExp(`^${HIDDEN_ITEM}`) });
  await expect(item.first()).toBeVisible({ timeout: 20_000 });

  await uiLogin(page);
  await page.goto('/admin/menu');
  await sw(page).selectOption({ label: RIYADH });
  const row = page.locator('tr, li').filter({ hasText: HIDDEN_ITEM });
  const toggle = row.getByRole('switch', { name: /متوفر في فرع الرياض/ }).first();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  try {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    // the POS picks it up on its next pull
    await pos.reload();
    await expect(pos.getByRole('button', { name: /^مياه/ }).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(item).toHaveCount(0, { timeout: 20_000 });
  } finally {
    // restore: other specs expect the full demo menu
    const t = row.getByRole('switch', { name: /متوفر في فرع الرياض/ }).first();
    if ((await t.getAttribute('aria-checked')) === 'false') await t.click();
    await expect(t).toHaveAttribute('aria-checked', 'true');
  }
  await pos.reload();
  await expect(item.first()).toBeVisible({ timeout: 20_000 });
  await posCtx.close();
});

test('a Jeddah device receipt prints the Jeddah branch, its address and phone, and the company CR', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1800 } });
  const pos = await ctx.newPage();
  await registerDeviceInBranch(pos, 'كاشير جدة م13', JEDDAH);
  // only the Jeddah staff are on this device
  await expect(pos.getByRole('button', { name: 'نورة الزهراني' })).toBeVisible({ timeout: 20_000 });
  await expect(pos.getByRole('button', { name: CASHIER_NAME })).toHaveCount(0);
  await pinLoginAndOpenShift(pos, 'نورة الزهراني', CASHIER_PIN, '100');
  // Jeddah does not sell Family Meals / Lamb Chops
  await expect(pos.getByRole('button', { name: /^وجبة كبسة عائلية/ })).toHaveCount(0);
  await addPlainItem(pos, 'مياه');
  await pos.getByRole('button', { name: /^دفع/ }).click();
  await expect(pos).toHaveURL(/\/pos\/pay\//);
  await typeAmount(pos.locator('aside'), '100');
  await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(pos).toHaveURL(/\/pos\/receipt\//);
  const receipt = pos.getByTestId('receipt-preview').getByTestId('receipt');
  await expect(receipt).toContainText(JEDDAH);
  await expect(receipt).toContainText('0122000000');
  await expect(receipt).toContainText('جدة');
  await expect(receipt).toContainText('7421');
  await expect(receipt).toContainText(COMPANY_CR);
  await expect(receipt).not.toContainText(RIYADH);
  expect(await pos.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await ctx.close();
});

test('a Jeddah device sells offline; going online syncs the invoice exactly once, into Jeddah', async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1800 } });
  const pos = await ctx.newPage();
  const { code, token } = await registerDeviceInBranch(pos, 'كاشير جدة بدون شبكة', JEDDAH);
  await pinLoginAndOpenShift(pos, 'نورة الزهراني', CASHIER_PIN, '100');
  await expect(pos.getByRole('button', { name: /^مياه/ }).first()).toBeVisible();
  await expect.poll(() => pendingCount(pos), { timeout: 30_000 }).toBe(0);

  await ctx.setOffline(true);
  try {
    await addPlainItem(pos, 'مياه');
    await addPlainItem(pos, 'مياه');
    await pos.getByRole('button', { name: /^دفع/ }).click();
    await expect(pos).toHaveURL(/\/pos\/pay\//);
    await typeAmount(pos.locator('aside'), '100');
    await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
    await expect(pos).toHaveURL(/\/pos\/receipt\//);
    const receipt = pos.getByTestId('receipt-preview').getByTestId('receipt');
    await expect(receipt).toContainText(`${code}-000001`);
    await expect(receipt).toContainText(JEDDAH);
    await expect(receipt).toContainText(COMPANY_CR);
  } finally {
    await ctx.setOffline(false);
  }
  await pos.getByRole('button', { name: 'طلب جديد' }).click();
  await expect.poll(() => pendingCount(pos), { timeout: 45_000 }).toBe(0);

  const invs = await listInvoices(request, token, code);
  expect(invs.map((i) => i.invoiceNumber)).toEqual([`${code}-000001`]);
  expect(invs[0]!.chainOk).toBe(true);
  const detail = await api<{ invoice: { branchId: string } }>(
    request,
    token,
    `/invoices/${invs[0]!.id}`,
  );
  const branches = await api<{ items: { id: string; nameAr: string }[] }>(
    request,
    token,
    '/branches',
  );
  expect(branches.items.find((b) => b.id === detail.invoice.branchId)?.nameAr).toBe(JEDDAH);
  await ctx.close();
});
