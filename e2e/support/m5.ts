// Helpers for the M5 demo spec: gap collection (keep going, report all), screenshots, manager approval.
import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import {
  MANAGER_NAME,
  MANAGER_PIN,
  cashierLoginAndOpenShift,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './m2';

export const SHOTS = 'test-results/m5-demo';
let n = 0;
export async function shot(page: Page, name: string) {
  n++;
  await page.screenshot({
    path: `${SHOTS}/${String(n).padStart(2, '0')}-${name}.png`,
    fullPage: true,
  });
}

export const gaps: { step: string; error: string }[] = [];
export const results: Record<string, 'pass' | 'FAIL'> = {};

/** Runs a demo step; on failure records a GAP (with the first error line) and carries on. */
export async function step(name: string, page: Page | null, fn: () => Promise<void>) {
  await test.step(name, async () => {
    try {
      await fn();
      results[name] = 'pass';
    } catch (e) {
      results[name] = 'FAIL';
      const msg = String((e as Error).message ?? e)
        .split('\n')
        .slice(0, 6)
        .join(' | ');
      gaps.push({ step: name, error: msg });
      console.log(`GAP [${name}]: ${msg}`);
      if (page && !page.isClosed())
        await shot(page, `GAP-${name.replace(/\W+/g, '-')}`).catch(() => {});
    }
  });
}

export async function approveWithManager(page: Page) {
  const d = page.getByRole('dialog');
  await expect(d.getByRole('button', { name: new RegExp(MANAGER_NAME) })).toBeVisible();
  await d.getByRole('button', { name: new RegExp(MANAGER_NAME) }).click();
  await pressPin(page, MANAGER_PIN, d);
}

export const posNav = (page: Page) => page.getByRole('navigation', { name: 'أقسام نقطة البيع' });
export const R = (page: Page, id = 'receipt') =>
  page.getByTestId('receipt-preview').getByTestId(id);

/** Like m3's sendDineInOrder but tolerant of the sent-banner AND toast both being visible (offline shows two). */
export async function sendOrder(
  page: Page,
  o: { table: string; kabsa: boolean; waters: number },
): Promise<void> {
  const dlg = page.getByRole('dialog');
  await page.getByRole('radio', { name: 'في المطعم' }).click();
  await page.getByTestId('table-chip').click();
  await dlg.getByRole('button', { name: new RegExp(o.table) }).click();
  if (o.kabsa) {
    await page.getByRole('button', { name: /^كبسة دجاج/ }).click();
    await dlg.getByRole('button', { name: 'إضافة للطلب' }).click();
  }
  for (let i = 0; i < o.waters; i++)
    await page.getByRole('button', { name: /^مياه/ }).first().click();
  await page.getByRole('button', { name: 'إرسال للمطبخ' }).click();
  await expect(page.getByText('تم الإرسال إلى المطبخ').first()).toBeVisible();
  await expect(page).toHaveURL(/\/pos\/order\//);
}

// ───────────────────────── M5.4 helpers ─────────────────────────

export const POLISH = 'test-results/m5-polish';
export function polishShot(page: Page, name: string) {
  mkdirSync(POLISH, { recursive: true });
  return page.screenshot({ path: `${POLISH}/${name}.png` });
}

/** Registers this browser as a POS device, signs in the cashier and opens a shift with `float`. */
export async function posReady(page: Page, name: string, float = '200'): Promise<string> {
  const code = await registerPosDevice(page, name);
  await cashierLoginAndOpenShift(page, float);
  return code;
}

/** Takeaway order with `qty` waters, paid in cash with a 100 note; ends on the receipt then a fresh sell screen. Returns the due text (e.g. "2.00"). */
export async function payWaters(page: Page, qty: number): Promise<string> {
  for (let i = 0; i < qty; i++) await page.getByRole('button', { name: /^مياه/ }).first().click();
  await page.getByRole('button', { name: 'دفع', exact: true }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  const due = (await page.getByTestId('pay-due').innerText()).match(/\d+\.\d{2}/)![0];
  await typeAmount(page.locator('aside'), '100');
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await page.getByRole('button', { name: 'طلب جديد' }).click();
  return due;
}

/** Closes the open shift counting `counted` (e.g. '202.00'), approving with the manager PIN if asked. */
export async function closeShift(page: Page, counted: string) {
  await posNav(page).getByText('الوردية').click();
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await typeAmount(page.locator('section'), counted);
  await page.getByRole('button', { name: 'إظهار النتيجة' }).click();
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  if (
    await page
      .getByRole('dialog')
      .isVisible()
      .catch(() => false)
  )
    await approveWithManager(page);
  await expect(page).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
}
