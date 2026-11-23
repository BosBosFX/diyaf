// Shared e2e helpers for the M13 (multi-branch) spec.
import { expect, type Page } from '@playwright/test';
import { addDaysToBusinessDate } from '@diyaf/shared';
import { API, loginSlot, OWNER, PASSWORD, pressPin } from './m2';

export const JEDDAH_EMAIL = 'jeddah@diyaf.demo';
export const JEDDAH_PASSWORD =
  process.env.DEMO_MANAGER_PASSWORD ?? process.env.SEED_MANAGER_PASSWORD ?? 'Manager@2026';
export const RIYADH = 'فرع الرياض';
export const JEDDAH = 'فرع جدة';
export const COMPANY_CR = '1010000000';

export { addDaysToBusinessDate };

/** Owner signs in on /login and registers this browser as a POS device of the named branch. */
export async function registerDeviceInBranch(
  page: Page,
  name: string,
  branchLabel: string,
): Promise<{ code: string; token: string }> {
  await loginSlot();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(OWNER);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  const login = page.waitForResponse((r) => r.url().endsWith('/auth/login') && r.ok());
  await page.getByRole('button', { name: 'دخول' }).click();
  const token = ((await (await login).json()) as { accessToken: string }).accessToken;
  await expect(page).toHaveURL(/\/admin/);
  await page.goto('/device-setup');
  await page.getByLabel('اسم الجهاز').fill(name);
  await page.locator('#device-branch').selectOption({ label: branchLabel });
  await page.getByRole('button', { name: 'تسجيل الجهاز' }).click();
  const ok = page.getByTestId('device-done');
  await expect(ok).toBeVisible();
  const code = ((await ok.getByTestId('device-code').textContent()) ?? '').trim();
  expect(code).toBeTruthy();
  await page.getByRole('button', { name: 'متابعة إلى شاشة الدخول' }).click();
  await expect(page).toHaveURL(/\/pin/);
  return { code, token };
}

/** PIN login of `staffName` on a registered device and opens a shift with `float`. */
export async function pinLoginAndOpenShift(
  page: Page,
  staffName: string,
  pin: string,
  float: string,
) {
  await expect(page.getByRole('button', { name: staffName })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: staffName }).click();
  await pressPin(page, pin);
  await expect(page).toHaveURL(/\/pos\/shift\/open/);
  const pad = page.locator('div[dir="ltr"].grid').filter({ hasText: '⌫' });
  for (const ch of float) await pad.getByRole('button', { name: ch, exact: true }).click();
  await page.getByRole('button', { name: 'فتح الوردية' }).click();
  await expect(page).toHaveURL(/\/pos$/);
}

export async function getJson<T>(page: Page, token: string, path: string): Promise<T> {
  const r = await page.request.get(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(r.ok(), `${path}: ${r.status()}`).toBe(true);
  return (await r.json()) as T;
}

/** Picks a branch in the header switcher: the brand listbox (tablet/desktop) or the radio sheet (phone). */
export async function pickBranch(page: Page, label: string): Promise<void> {
  await page.getByTestId('branch-switcher').click();
  const box = page.getByTestId('branch-listbox');
  const radios = page.getByRole('radio');
  // web-first wait for whichever surface opens (listbox on desktop/tablet, radio sheet on phones)
  await expect(box.or(radios.first())).toBeVisible();
  if ((await box.count()) > 0) {
    await box.getByRole('option').filter({ hasText: label }).first().click();
    await expect(box).toHaveCount(0);
  } else {
    await radios.filter({ hasText: label }).first().click();
  }
}
