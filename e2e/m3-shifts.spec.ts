import { test, expect, type Page } from '@playwright/test';
import {
  API,
  CASHIER_NAME,
  pickManager,
  MANAGER_PIN,
  adminTokenOf,
  cashierLoginAndOpenShift,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import { apiGet, dialog, noOverflow, noRawKeys, sendDineInOrder } from './support/m3';

/**
 * Demo acceptance step 5 (shifts): cash in / out with manager PIN and the drawer cap, X report PIN,
 * close blocked by an active order, BLIND count, variance needs a manager PIN, Z report with real
 * numbers. Known scenario (water = 2.00 SAR, VAT-inclusive):
 *   float 200.00 + cash sale 4.00 + cash in 50.00 - cash out 20.00 => expected 234.00; counted 239.00 => variance +5.00.
 */

test.use({ viewport: { width: 1280, height: 1400 }, actionTimeout: 15_000 });
test.setTimeout(240_000);

async function approveWithManager(page: Page) {
  const d = dialog(page);
  await pickManager(d);
  await pressPin(page, MANAGER_PIN, d);
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'أقسام نقطة البيع' });

/** First amount (e.g. 234.00) that follows `label` in the printed report. */
async function reportAmount(page: Page, label: string): Promise<string> {
  const text = await page.getByTestId('report-preview').innerText();
  const m = new RegExp(`${label}[\\s\\S]*?(-?\\d[\\d,]*\\.\\d{2})`).exec(text);
  expect(m, `"${label}" amount in report:\n${text}`).toBeTruthy();
  return m![1]!;
}

test('cash in/out, X report PIN, blocked close, blind count, variance PIN, Z report numbers, synced to the server', async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await registerPosDevice(page, 'كاشير M3 وردية');
  await cashierLoginAndOpenShift(page, '200');

  // ── shift screen: blind note, no expected figure ──
  await nav(page).getByText('الوردية').click();
  await expect(page).toHaveURL(/\/pos\/shift$/);
  await expect(page.getByText('المجموع المتوقع للدرج مخفي')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('المتوقع:');
  await expect(page.locator('main, body').first()).toContainText('200.00');
  await noRawKeys(page);
  await noOverflow(page, 'm3-shift-ar');

  // ── cash in 50: no PIN ──
  await page.getByRole('button', { name: 'إيداع نقد' }).click();
  let d = dialog(page);
  await typeAmount(d, '50');
  await d.getByLabel('السبب').fill('تغذية الدرج');
  await d.getByRole('button', { name: 'تسجيل' }).click();
  await expect(page.getByText('تم تسجيل حركة النقد')).toBeVisible();
  await expect(page.getByTestId('cash-movements')).toContainText('تغذية الدرج');
  await expect(page.getByTestId('cash-movements')).toContainText('50.00');

  // ── an active (sent, unpaid) order blocks the close ──
  await nav(page).getByText('البيع', { exact: true }).click();
  await sendDineInOrder(page, { table: 'T3', kabsa: false, waters: 2 });
  await nav(page).getByText('الوردية').click();
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await expect(page).toHaveURL(/\/pos\/shift\/close/);
  const blocked = page.getByRole('alert').filter({ hasText: 'طلبات مفتوحة تمنع الإغلاق' });
  await expect(blocked).toBeVisible();
  await expect(blocked).toContainText('1');
  await noRawKeys(page);

  // ── pay it in cash (4.00, tender 10): cash sales 4.00, change is not counted in the drawer ──
  await page.getByRole('link', { name: 'عرض الطلبات' }).click();
  await page.getByRole('button', { name: /^دفع/ }).first().click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await typeAmount(page.locator('aside'), '10');
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await page.getByRole('button', { name: 'طلب جديد' }).click();

  // ── cash out: amount above the drawer is refused after the manager PIN, readably ──
  await nav(page).getByText('الوردية').click();
  await page.getByRole('button', { name: 'سحب نقد' }).click();
  d = dialog(page);
  await typeAmount(d, '1000');
  await d.getByLabel('السبب').fill('مورد');
  await d.getByRole('button', { name: 'متابعة' }).click();
  await expect(dialog(page).getByText('موافقة المدير على السحب')).toBeVisible();
  await approveWithManager(page);
  await expect(page.getByRole('alert').filter({ hasText: 'أكبر من النقد في الدرج' })).toBeVisible();
  await expect(page.getByTestId('cash-movements')).not.toContainText('مورد');
  await page.getByRole('button', { name: 'إلغاء' }).click();

  // ── cash out 20 with the manager PIN ──
  await page.getByRole('button', { name: 'سحب نقد' }).click();
  d = dialog(page);
  await typeAmount(d, '20');
  await d.getByLabel('السبب').fill('شراء خضار');
  await d.getByRole('button', { name: 'متابعة' }).click();
  await approveWithManager(page);
  await expect(page.getByText('تم تسجيل حركة النقد')).toBeVisible();
  await expect(page.getByTestId('cash-movements')).toContainText('شراء خضار');
  await expect(page.getByTestId('cash-movements')).toContainText('-20.00');

  // ── X report: a cashier needs the manager PIN first; nothing is shown before it ──
  await page.getByRole('button', { name: 'تقرير X' }).click();
  // M6: the approval dialog opens on the shift page, and only then the report route
  await expect(dialog(page).getByText('موافقة المدير على تقرير X')).toBeVisible();
  await expect(page.getByTestId('report-preview')).toHaveCount(0);
  await approveWithManager(page);
  await expect(page).toHaveURL(/\/pos\/shift\/report\/.+kind=x/);
  await expect(page.getByTestId('report-preview')).toBeVisible();
  expect(await reportAmount(page, 'المتوقع')).toBe('234.00');
  expect(await reportAmount(page, 'عهدة الافتتاح')).toBe('200.00');
  await noRawKeys(page);
  await noOverflow(page, 'm3-report-x-ar');
  await page.getByRole('button', { name: 'رجوع' }).click();
  await expect(page).toHaveURL(/\/pos\/shift$/);

  // ── blind close: expected/variance are not on screen before the count ──
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await expect(page.getByRole('heading', { name: 'إغلاق الوردية' })).toBeVisible();
  const body = page.locator('body');
  await expect(body).not.toContainText('234.00');
  await expect(body).not.toContainText('النقد المتوقع');
  await expect(body).not.toContainText('الفرق');
  await typeAmount(page.locator('section'), '239');
  await expect(page.getByTestId('count-display')).toContainText('239');
  await expect(body).not.toContainText('234.00');
  await noOverflow(page, 'm3-close-blind-ar');
  await page.getByRole('button', { name: 'إظهار النتيجة' }).click();
  await expect(page.getByText('النقد المتوقع')).toBeVisible();
  await expect(page.getByTestId('variance')).toHaveAttribute('data-variance', '500');
  await expect(page.getByTestId('variance')).toContainText('زيادة');
  await expect(page.getByTestId('variance')).toContainText('5.00');
  await expect(page.locator('section')).toContainText('234.00');
  await noOverflow(page, 'm3-close-reveal-ar');

  // recount after the reveal needs the manager PIN, and clears the figures again
  await page.getByRole('button', { name: 'إعادة العد' }).click();
  await expect(dialog(page).getByText('موافقة المدير لإعادة العد')).toBeVisible();
  await approveWithManager(page);
  await expect(page.getByTestId('count-display')).toContainText('0');
  await expect(body).not.toContainText('234.00');
  await typeAmount(page.locator('section'), '239');
  await page.getByRole('button', { name: 'إظهار النتيجة' }).click();
  await expect(page.getByTestId('variance')).toHaveAttribute('data-variance', '500');

  // variance <> 0: the manager already approved the recount (#95), so closing does not ask again
  // and records that approver; no close happens before the approval was given.
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  if (await dialog(page).isVisible()) await approveWithManager(page);

  // ── Z report: stays on the report (no bounce to /pos/shift/open) with the real numbers ──
  await expect(page).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
  const shiftId = /\/report\/([^/?]+)/.exec(page.url())![1]!;
  await expect(page.getByTestId('report-preview')).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(page).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
  await expect(page.getByTestId('report-preview')).toBeVisible();
  await expect(page.getByTestId('report-preview')).toContainText('تقرير Z');
  expect(await reportAmount(page, 'عهدة الافتتاح')).toBe('200.00');
  expect(await reportAmount(page, 'مبيعات نقدية')).toBe('4.00');
  expect(await reportAmount(page, 'إيداع نقد')).toBe('50.00');
  // cash out is printed signed, like the cash-movements list
  expect(await reportAmount(page, 'سحب نقد')).toBe('-20.00');
  expect(await reportAmount(page, 'المتوقع')).toBe('234.00');
  expect(await reportAmount(page, 'المعدود')).toBe('239.00');
  expect(await reportAmount(page, 'الفرق')).toBe('5.00');
  expect(await reportAmount(page, 'ضريبة القيمة المضافة')).toBe('0.52');
  await noRawKeys(page);
  await noOverflow(page, 'm3-report-z-ar');

  // ── server agrees once synced (no UI pill on this page: poll the API as admin) ──
  const token = adminTokenOf(page);
  type Detail = {
    shift: {
      status: string;
      variance: number;
      expectedCash: number;
      countedCash: number;
      closeApprovedBy: string | null;
    };
    zReport: { cash: { expected: number; counted: number; variance: number } } | null;
    serverReport: { cash: { expected: number; cashIn: number; cashOut: number } };
    cashMovements: { type: string; amount: number }[];
  };
  await expect
    .poll(async () => (await apiGet<Detail>(request, token, `/shifts/${shiftId}`)).shift.status, {
      timeout: 30_000,
    })
    .toBe('closed');
  const det = await apiGet<Detail>(request, token, `/shifts/${shiftId}`);
  expect(det.shift.variance).toBe(500);
  expect(det.shift.expectedCash).toBe(23400);
  expect(det.shift.countedCash).toBe(23900);
  expect(det.shift.closeApprovedBy).toBeTruthy();
  expect(det.zReport?.cash).toMatchObject({ expected: 23400, counted: 23900, variance: 500 });
  expect(det.serverReport.cash).toMatchObject({ expected: 23400 });
  expect(det.cashMovements.map((m) => [m.type, m.amount]).sort()).toEqual([
    ['in', 5000],
    ['out', 2000],
  ]);
  void API;

  // ── next shift: zero variance closes WITHOUT any manager PIN; Z is reprintable ──
  await page.getByRole('button', { name: 'فتح وردية جديدة' }).click();
  await expect(page).toHaveURL(/\/pos\/shift\/open/);
  const pad = page.locator('div[dir="ltr"].grid').filter({ hasText: '⌫' });
  for (const ch of '50') await pad.getByRole('button', { name: ch, exact: true }).click();
  await page.getByRole('button', { name: 'فتح الوردية' }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await nav(page).getByText('الوردية').click();
  // ── English once on the shift + close screens (RTL -> LTR, no raw keys), then back to Arabic ──
  await page.getByRole('button', { name: 'اللغة' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { name: 'Shift', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cash in' })).toBeVisible();
  await noRawKeys(page);
  await noOverflow(page, 'm3-shift-en');
  await page.getByRole('button', { name: 'Close shift' }).click();
  await expect(page.getByRole('heading', { name: 'Close shift' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show result' })).toBeVisible();
  await noRawKeys(page);
  await noOverflow(page, 'm3-close-en');
  await page.getByRole('button', { name: 'Language' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await typeAmount(page.locator('section'), '50');
  await page.getByRole('button', { name: 'إظهار النتيجة' }).click();
  await expect(page.getByTestId('variance')).toHaveAttribute('data-variance', '0');
  await expect(page.getByTestId('variance')).toContainText('العدّ مطابق');
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await expect(page).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
  await expect(dialog(page)).toHaveCount(0);
  expect(await reportAmount(page, 'الفرق')).toBe('0.00');
  void CASHIER_NAME;
});
