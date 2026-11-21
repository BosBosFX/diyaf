import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  CASHIER_NAME,
  adminTokenOf,
  addPlainItem,
  cashierLoginAndOpenShift,
  listInvoices,
  pendingCount,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import {
  api,
  fmt,
  monthRange,
  noOverflow,
  noRawKeys,
  uiLogin,
  type Dash,
  type Pnl,
  type TrialBalance,
  type VatReturn,
} from './support/m4';

/**
 * Demo acceptance steps 4-5 end to end, in the production build with the service worker:
 * 1 order online + 2 orders offline (waters at 2.00 SAR VAT-inclusive, cash), back online they sync
 * exactly once and post exactly one journal entry each; the shift closes with a Z report; then the
 * owner sees the same numbers on the dashboard, the VAT return, the trial balance (balanced) and P&L.
 */

test.setTimeout(300_000);
test.use({ actionTimeout: 15_000 });

const nav = (page: Page) => page.getByRole('navigation', { name: 'أقسام نقطة البيع' });

async function sellWater(page: Page, qty: number, tender: string): Promise<void> {
  await nav(page).getByText('البيع', { exact: true }).click();
  await expect(page.getByTestId('cart-line')).toHaveCount(0);
  for (let i = 0; i < qty; i++) await addPlainItem(page, 'مياه');
  await page.getByRole('button', { name: /^دفع/ }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await typeAmount(page.locator('aside'), tender);
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await page.getByRole('button', { name: 'طلب جديد' }).click();
}

type Entry = {
  id: string;
  sourceType: string;
  sourceId: string;
  sourceRef: string | null;
  total: number;
  lines: { accountCode: string; debit: number; credit: number }[];
};

async function journalOf(
  request: APIRequestContext,
  token: string,
  range: string,
  sourceType: string,
): Promise<Entry[]> {
  const out: Entry[] = [];
  let cursor: string | null = null;
  do {
    const r: { items: Entry[]; nextCursor: string | null } = await api(
      request,
      token,
      `/reports/journal?${range}&limit=100&sourceType=${sourceType}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    out.push(...r.items);
    cursor = r.nextCursor;
  } while (cursor);
  return out;
}

test('1 online + 2 offline cash orders sync once, post once, close the shift; owner sees the same numbers', async ({
  page,
  context,
  browser,
  baseURL,
  request,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  const code = await registerPosDevice(page, 'كاشير M4 محاسبة');
  const token = adminTokenOf(page);
  const { from, to } = await monthRange(request, token);
  const range = `from=${from}&to=${to}`;
  const dashBefore = await api<Dash>(request, token, '/dashboard/summary');
  const vatBefore = await api<VatReturn>(request, token, `/reports/vat-return?${range}`);

  await expect(page.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
    .toBe(true);
  await cashierLoginAndOpenShift(page, '100');

  // ── order 1 online (2.00) ──
  await sellWater(page, 1, '10');
  await expect.poll(() => pendingCount(page), { timeout: 30_000 }).toBe(0);
  const jOnline = (await journalOf(request, token, range, 'sale')).filter((e) =>
    e.sourceRef?.startsWith(`${code}-`),
  );
  expect(jOnline).toHaveLength(1);

  // ── orders 2 and 3 offline (2 and... 2 waters = 4.00, 1 water = 2.00) ──
  await context.setOffline(true);
  await expect(page.getByTestId('sync-pill')).toContainText('غير متصل');
  await sellWater(page, 2, '10');
  await sellWater(page, 1, '10');
  expect(await pendingCount(page)).toBeGreaterThanOrEqual(2);
  // the server (and the books) know nothing of them yet
  expect(await listInvoices(request, token, code)).toHaveLength(1);
  const dashMid = await api<Dash>(request, token, '/dashboard/summary');
  expect(dashMid.today.netSales - dashBefore.today.netSales).toBe(200);

  // ── back online: exactly once ──
  await context.setOffline(false);
  await expect.poll(() => pendingCount(page), { timeout: 60_000 }).toBe(0);
  await page.waitForTimeout(6_000); // more sync cycles: must stay at three
  const invs = await listInvoices(request, token, code);
  expect(invs.map((i) => i.counter)).toEqual([1, 2, 3]);
  expect(invs.every((i) => i.chainOk)).toBe(true);
  expect(invs.reduce((s, i) => s + i.total, 0)).toBe(200 + 400 + 200);

  // ── close the shift: float 100 + 8.00 cash = 108.00, exact count ──
  await nav(page).getByText('الوردية').click();
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await typeAmount(page.locator('section'), '108');
  await page.getByRole('button', { name: 'إظهار النتيجة' }).click();
  await expect(page.getByTestId('variance')).toHaveAttribute('data-variance', '0');
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await expect(page).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
  const shiftId = /\/report\/([^/?]+)/.exec(page.url())![1]!;
  await expect
    .poll(
      async () =>
        (await api<{ shift: { status: string } }>(request, token, `/shifts/${shiftId}`)).shift
          .status,
      { timeout: 60_000 },
    )
    .toBe('closed');

  // ── the books: one sale entry per invoice, shift open + close, drawer nets to zero ──
  await expect
    .poll(
      async () =>
        (await journalOf(request, token, range, 'sale')).filter((e) =>
          e.sourceRef?.startsWith(`${code}-`),
        ).length,
      { timeout: 30_000 },
    )
    .toBe(3);
  const sales = (await journalOf(request, token, range, 'sale')).filter((e) =>
    e.sourceRef?.startsWith(`${code}-`),
  );
  expect(new Set(sales.map((e) => e.sourceId)).size).toBe(3);
  expect(sales.map((e) => e.sourceId).sort()).toEqual(invs.map((i) => i.id).sort());
  expect(sales.reduce((s, e) => s + e.total, 0)).toBe(800);
  const opens = (await journalOf(request, token, range, 'shift_open')).filter(
    (e) => e.sourceId === shiftId,
  );
  const closes = (await journalOf(request, token, range, 'shift_close')).filter(
    (e) => e.sourceId === shiftId,
  );
  expect(opens).toHaveLength(1);
  expect(closes).toHaveLength(1);
  expect(await journalOf(request, token, range, 'shift_variance')).not.toContainEqual(
    expect.objectContaining({ sourceId: shiftId }),
  );
  const drawer = [...sales, ...opens, ...closes]
    .flatMap((e) => e.lines)
    .filter((l) => l.accountCode === '1101')
    .reduce((s, l) => s + l.debit - l.credit, 0);
  expect(drawer).toBe(0);
  const tb = await api<TrialBalance>(request, token, `/reports/trial-balance?${range}`);
  expect(tb.balanced).toBe(true);

  // ── numbers the owner will read ──
  const dash = await api<Dash>(request, token, '/dashboard/summary');
  expect(dash.today.netSales - dashBefore.today.netSales).toBe(800);
  expect(dash.today.orders - dashBefore.today.orders).toBe(3);
  const vat = await api<VatReturn>(request, token, `/reports/vat-return?${range}`);
  expect(vat.sales.count - vatBefore.sales.count).toBe(3);
  // per-line half-up VAT: 2.00 -> 0.26, 4.00 -> 0.52, 2.00 -> 0.26
  expect(vat.sales.vat - vatBefore.sales.vat).toBe(26 + 52 + 26);
  const pl = await api<Pnl>(request, token, `/reports/profit-loss?${range}`);

  // ── the owner (another browser context, same production build) ──
  const ownerCtx = await browser.newContext({
    baseURL: baseURL!,
    viewport: { width: 1280, height: 1000 },
  });
  const owner = await ownerCtx.newPage();
  try {
    await uiLogin(owner);
    await expect(owner.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(owner.getByText('صافي مبيعات اليوم').locator('..')).toContainText(
      fmt(dash.today.netSales),
    );
    await noOverflow(owner, 'm4-offline-owner-dashboard-ar');
    await owner.getByRole('navigation').getByText('التقارير', { exact: true }).click();
    await owner.getByRole('link', { name: /إقرار ضريبة القيمة المضافة/ }).click();
    await expect(owner.getByRole('row').filter({ hasText: 'صافي ضريبة المخرجات' })).toContainText(
      fmt(vat.outputVat.vat),
    );
    await expect(owner.getByRole('row').filter({ hasText: 'صافي الضريبة المستحقة' })).toContainText(
      fmt(vat.netVatDue),
    );
    await owner.getByRole('navigation').getByText('التقارير', { exact: true }).click();
    await owner.getByRole('link', { name: /ميزان المراجعة/ }).click();
    await expect(owner.locator('#root').getByTestId('balance-banner')).toContainText('متوازن');
    await expect(owner.locator('#root').getByTestId('balance-banner')).not.toContainText(
      'غير متوازن',
    );
    await expect(owner.getByRole('row').filter({ hasText: 'الإجمالي' })).toContainText(
      fmt(tb.totals.debit),
    );
    await noRawKeys(owner);
    await noOverflow(owner, 'm4-offline-owner-trial-balance-ar');
    await owner.getByRole('navigation').getByText('التقارير', { exact: true }).click();
    await owner.getByRole('link', { name: /الأرباح والخسائر/ }).click();
    await expect(owner.getByRole('row').filter({ hasText: 'صافي الإيرادات' })).toContainText(
      fmt(pl.netRevenue),
    );
    await noOverflow(owner, 'm4-offline-owner-profit-loss-ar');
  } finally {
    await ownerCtx.close();
  }
});
