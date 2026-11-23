import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  MANAGER_EMAIL,
  MANAGER_PASSWORD,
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
 * Demo acceptance step 5 (owner side) and the M4 access rules, in Arabic (the default UI):
 * dashboard matches the API, VAT return = documents, trial balance balanced on screen, P&L,
 * an expense with the VAT toggle lands in the VAT return input (and reverses on delete), CSV has
 * a BOM and the right file name, the manager sees only Dashboard / Reports / Expenses.
 */

test.use({ viewport: { width: 1280, height: 1000 }, actionTimeout: 15_000 });
test.setTimeout(180_000);

const navItem = (page: Page, name: string) =>
  page.getByRole('navigation').getByText(name, { exact: true });

const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text }).first();

test('owner: dashboard, VAT return, trial balance (balanced), P&L, expense with VAT, CSV, English', async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __prints: number };
    w.__prints = 0;
    window.print = () => {
      w.__prints++;
    };
  });
  const token = await uiLogin(page);
  const { from, to } = await monthRange(request, token);
  const range = `from=${from}&to=${to}`;
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  // ── nav: the owner sees the accounting entries ──
  for (const n of ['لوحة التحكم', 'التقارير', 'المصروفات', 'قائمة الطعام']) {
    await expect(navItem(page, n)).toBeVisible();
  }

  // ── dashboard = API ──
  const dash = await api<Dash>(request, token, '/dashboard/summary');
  await expect(page.getByRole('heading', { name: 'لوحة التحكم' })).toBeVisible();
  const kpi = page.getByText('صافي مبيعات اليوم').locator('..');
  await expect(kpi).toContainText(fmt(dash.today.netSales));
  await expect(page.getByText('الطلبات', { exact: true }).locator('..')).toContainText(
    String(dash.today.orders),
  );
  await expect(page.getByTestId('trend').getByRole('img')).toHaveCount(7);
  // M15.6: the business date shows as a localised long date ("الاثنين 23 نوفمبر 2026")
  const [by, , bd] = dash.businessDate.split('-').map(Number);
  await expect(page.locator('body')).toContainText(new RegExp(`${bd}\\s+\\S+\\s+${by}`));
  await noRawKeys(page);
  await noOverflow(page, 'm4-dashboard-ar');

  // ── reports list: the owner sees all eight ──
  await navItem(page, 'التقارير').click();
  await expect(page).toHaveURL(/\/admin\/reports$/);
  for (const t of [
    'ملخص المبيعات',
    'المبيعات حسب الصنف',
    'المبيعات حسب الفئة',
    'طرق الدفع',
    'إقرار ضريبة القيمة المضافة',
    'دفتر اليومية',
    'ميزان المراجعة',
    'الأرباح والخسائر',
  ]) {
    await expect(page.getByRole('link', { name: new RegExp(t) })).toBeVisible();
  }
  await noOverflow(page, 'm4-reports-list-ar');

  // ── VAT return on screen = documents (API) ──
  const vatBefore = await api<VatReturn>(request, token, `/reports/vat-return?${range}`);
  await page.getByRole('link', { name: /إقرار ضريبة القيمة المضافة/ }).click();
  // M6: the range is a preset row (default: this month); the date inputs appear under "custom"
  await expect(page.getByRole('button', { name: 'هذا الشهر' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'تاريخ مخصص' }).click();
  await expect(page.getByLabel('من')).toHaveValue(from);
  await expect(page.getByLabel('إلى')).toHaveValue(to);
  await expect(row(page, 'صافي ضريبة المخرجات')).toContainText(fmt(vatBefore.outputVat.vat));
  await expect(row(page, 'مشتريات بضريبة')).toContainText(fmt(vatBefore.purchases.vat));
  await expect(row(page, 'صافي الضريبة المستحقة')).toContainText(fmt(vatBefore.netVatDue));
  // internal consistency of the API figures the screen shows
  expect(vatBefore.outputVat.vat).toBe(vatBefore.sales.vat - vatBefore.creditNotes.vat);
  expect(vatBefore.netVatDue).toBe(vatBefore.outputVat.vat - vatBefore.purchases.vat);
  await noRawKeys(page);
  await noOverflow(page, 'm4-vat-return-ar');

  // ── CSV: BOM, CRLF, file name ──
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'تصدير CSV' }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe(`diyaf-vat-return-${from}_${to}.csv`);
  const bytes = readFileSync(await file.path());
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csv = bytes.toString('utf8');
  expect(csv).toContain('\r\n');
  expect(csv.split('\r\n')[0]).toContain('القسم');
  expect(csv).toContain((vatBefore.outputVat.vat / 100).toFixed(2));
  expect(csv).not.toMatch(/\d,\d{3}\.\d{2}/); // no thousands grouping in CSV amounts

  // ── A4 print: the portal renders and the system print is invoked ──
  await page.getByRole('button', { name: 'طباعة A4' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __prints: number }).__prints))
    .toBe(1);
  await expect(page.getByTestId('a4-report')).toBeAttached();

  // ── expense with the VAT toggle: 1,150.00 incl. VAT => net 1,000.00, VAT 150.00 ──
  await navItem(page, 'المصروفات').click();
  await expect(page).toHaveURL(/\/admin\/expenses/);
  await page.getByRole('button', { name: 'مصروف جديد' }).click();
  const dlg = page.getByRole('dialog');
  const desc = `e2e M4 اتصالات ${Date.now()}`;
  const cats = await api<{ items: { id: string; systemKey: string }[] }>(
    request,
    token,
    '/accounts?expenseCategory=true',
  );
  const telecom = cats.items.find((a) => a.systemKey === 'exp_telecom')!;
  await dlg.locator('#exp-category').selectOption(telecom.id);
  await dlg.locator('#exp-description').fill(desc);
  await dlg.locator('#exp-total').fill('1150');
  const preview = dlg.getByTestId('vat-preview');
  await expect(preview).toContainText('1,000.00');
  await expect(preview).toContainText('150.00');
  await expect(preview).toContainText('1,150.00');
  await dlg.getByRole('switch', { name: /شامل ضريبة القيمة المضافة/ }).click();
  await expect(preview).toContainText(/الضريبة\D*0\.00/);
  await expect(preview).toContainText('1,150.00');
  await dlg.getByRole('switch', { name: /شامل ضريبة القيمة المضافة/ }).click();
  await expect(preview).toContainText('150.00');
  await dlg.getByRole('radio', { name: 'البنك' }).click();
  await dlg.getByRole('button', { name: 'حفظ' }).click();
  await expect(page.getByText('تم تسجيل المصروف')).toBeVisible();
  const created = page.getByRole('row').filter({ hasText: desc });
  await expect(created).toBeVisible();
  await expect(created).toContainText('150.00');
  await expect(created).toContainText('1,150.00');
  await expect(created).toContainText('البنك');
  await noRawKeys(page);
  await noOverflow(page, 'm4-expenses-ar');

  // server: VAT split and journal entry
  const vatAfter = await api<VatReturn>(request, token, `/reports/vat-return?${range}`);
  expect(vatAfter.purchases.vat).toBe(vatBefore.purchases.vat + 15_000);
  expect(vatAfter.purchases.amount).toBe(vatBefore.purchases.amount + 100_000);
  expect(vatAfter.purchases.count).toBe(vatBefore.purchases.count + 1);
  expect(vatAfter.netVatDue).toBe(vatBefore.netVatDue - 15_000);

  // it shows in the VAT return input (dashboard poll/invalidation does not matter: fresh page)
  await navItem(page, 'التقارير').click();
  await page.getByRole('link', { name: /إقرار ضريبة القيمة المضافة/ }).click();
  await expect(row(page, 'مشتريات بضريبة')).toContainText(fmt(vatAfter.purchases.vat));
  await expect(row(page, 'مشتريات بضريبة')).toContainText(String(vatAfter.purchases.count));
  await expect(row(page, 'صافي الضريبة المستحقة')).toContainText(fmt(vatAfter.netVatDue));

  // ── trial balance: balanced, shown on screen, totals match the API ──
  const tb = await api<TrialBalance>(request, token, `/reports/trial-balance?${range}`);
  expect(tb.balanced).toBe(true);
  expect(tb.totals.debit).toBe(tb.totals.credit);
  await navItem(page, 'التقارير').click();
  await page.getByRole('link', { name: /ميزان المراجعة/ }).click();
  await expect(page.locator('#root').getByTestId('balance-banner')).toContainText('متوازن');
  await expect(page.locator('#root').getByTestId('balance-banner')).not.toContainText('غير متوازن');
  const total = row(page, 'الإجمالي');
  await expect(total).toContainText(fmt(tb.totals.debit));
  await expect(total).toContainText(fmt(tb.totals.closingDebit));
  // every account row links to its journal (owner only)
  await expect(page.getByRole('link', { name: '1104' }).first()).toBeVisible();
  await noRawKeys(page);
  await noOverflow(page, 'm4-trial-balance-ar');

  // ── P&L ──
  const pl = await api<Pnl>(request, token, `/reports/profit-loss?${range}`);
  await navItem(page, 'التقارير').click();
  await page.getByRole('link', { name: /الأرباح والخسائر/ }).click();
  await expect(row(page, 'صافي الإيرادات')).toContainText(fmt(pl.netRevenue));
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: /^صافي الربح/ })
      .last(),
  ).toContainText(fmt(pl.netProfit));
  await noOverflow(page, 'm4-profit-loss-ar');

  // ── delete the expense: reversal keeps the books and the VAT return correct ──
  await navItem(page, 'المصروفات').click();
  await page.getByRole('button', { name: `حذف: ${desc}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'حذف' }).click();
  await expect(page.getByText('تم حذف المصروف')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: desc })).toHaveCount(0);
  const vatEnd = await api<VatReturn>(request, token, `/reports/vat-return?${range}`);
  expect(vatEnd.purchases).toEqual(vatBefore.purchases);
  const tbEnd = await api<TrialBalance>(request, token, `/reports/trial-balance?${range}`);
  expect(tbEnd.balanced).toBe(true);

  // ── M13: consolidated books include Jeddah; the branch pick lives only in the header switcher ──
  const bAll = await api<TrialBalance>(request, token, `/reports/trial-balance?${range}`);
  const bRy = await api<{ items: { id: string; code: string }[] }>(request, token, '/branches');
  expect(bRy.items.map((b) => b.code)).toEqual(['B01', 'B02']);
  const perBranch = await Promise.all(
    bRy.items.map((b) =>
      api<TrialBalance>(request, token, `/reports/trial-balance?${range}&branchId=${b.id}`),
    ),
  );
  expect(perBranch.every((t) => t.balanced)).toBe(true);
  expect(bAll.totals.debit).toBe(perBranch.reduce((s, t) => s + t.totals.debit, 0));
  await page.goto(`/admin/reports/trial-balance?${range}`);
  // the header switcher is the only branch control (a listbox button since M15); the report has no own select
  await expect(page.getByTestId('branch-switcher')).toHaveCount(1);
  await expect(page.getByRole('combobox', { name: 'الفرع' })).toHaveCount(0);

  // ── English: LTR, no raw keys, no overflow on the trial balance ──
  await page.getByTestId('user-menu-trigger').click();
  await page.getByTestId('user-menu').getByRole('menuitem').first().click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { name: 'Trial balance' })).toBeVisible();
  await expect(page.locator('#root').getByTestId('balance-banner')).toContainText(/balanced/i);
  await noRawKeys(page);
  await noOverflow(page, 'm4-trial-balance-en');
  await page.getByTestId('user-menu-trigger').click();
  await page.getByTestId('user-menu').getByRole('menuitem').first().click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('manager: only Dashboard / Reports / Expenses; journal, trial balance, P&L and the rest of the back office redirect', async ({
  page,
  request,
}) => {
  const token = await uiLogin(page, MANAGER_EMAIL, MANAGER_PASSWORD);
  await expect(page).toHaveURL(/\/admin$/);
  const nav = page.getByRole('navigation');
  for (const n of ['لوحة التحكم', 'التقارير', 'المصروفات']) {
    await expect(nav.getByText(n, { exact: true })).toBeVisible();
  }
  for (const n of [
    'قائمة الطعام',
    'الإضافات',
    'الطاولات',
    'الموظفون',
    'الأجهزة',
    'إعدادات المنشأة',
  ]) {
    await expect(nav.getByText(n, { exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: 'لوحة التحكم' })).toBeVisible();
  await noOverflow(page, 'm4-manager-dashboard-ar');

  // reports list: only the five non-accounting kinds
  await nav.getByText('التقارير', { exact: true }).click();
  for (const t of [
    'ملخص المبيعات',
    'المبيعات حسب الصنف',
    'المبيعات حسب الفئة',
    'طرق الدفع',
    'إقرار ضريبة القيمة المضافة',
  ]) {
    await expect(page.getByRole('link', { name: new RegExp(t) })).toBeVisible();
  }
  for (const t of ['دفتر اليومية', 'ميزان المراجعة', 'الأرباح والخسائر']) {
    await expect(page.getByRole('link', { name: new RegExp(t) })).toHaveCount(0);
  }

  // direct URLs to forbidden reports bounce back to the list; other admin pages to the dashboard
  for (const kind of ['journal', 'trial-balance', 'profit-loss', 'no-such-report']) {
    await page.goto(`/admin/reports/${kind}`);
    await expect(page).toHaveURL(/\/admin\/reports$/);
    await expect(page.getByRole('heading', { name: 'التقارير' })).toBeVisible();
  }
  for (const p of ['menu', 'staff', 'settings', 'devices']) {
    await page.goto(`/admin/${p}`);
    await expect(page).toHaveURL(/\/admin$/);
  }
  await page.goto('/device-setup');
  await expect(page).not.toHaveURL(/device-setup/);

  // an allowed one works and shows data
  await page.goto('/admin/reports/vat-return');
  await expect(page.getByRole('heading', { name: 'إقرار ضريبة القيمة المضافة' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'تصدير CSV' })).toBeVisible();
  await page.goto('/admin/expenses');
  await expect(page.getByRole('button', { name: 'مصروف جديد' })).toBeVisible();

  // the API agrees with the UI gating
  const { from, to } = await monthRange(request, token);
  for (const kind of ['journal', 'trial-balance', 'profit-loss']) {
    const r = await request.get(
      `http://localhost:3100/api/v1/reports/${kind}?from=${from}&to=${to}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(r.status(), kind).toBe(403);
  }
  const ok = await request.get(
    `http://localhost:3100/api/v1/reports/vat-return?from=${from}&to=${to}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(ok.status()).toBe(200);
});
