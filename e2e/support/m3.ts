// Shared e2e helpers for the M3 specs (KDS device, kitchen PIN login, send-to-kitchen, API reads).
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  API,
  OWNER,
  PASSWORD,
  adminTokenOf,
  addPlainItem,
  loginSlot,
  pressPin,
  registerPosDevice,
} from './m2';

export { registerPosDevice, adminTokenOf, addPlainItem };

export const KITCHEN_NAME = 'خالد العتيبي';
export const KITCHEN_PIN = process.env.DEMO_KITCHEN_PIN ?? process.env.SEED_KITCHEN_PIN ?? '5678';

/** Admin signs in and registers this browser as a KDS device (type radio), then hands over to PIN login. */
export async function registerKdsDevice(page: Page, name: string): Promise<string> {
  await loginSlot();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(OWNER);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page).toHaveURL(/\/admin/);
  await page.goto('/device-setup');
  await page.getByLabel('اسم الجهاز').fill(name);
  await page.getByText('شاشة مطبخ', { exact: true }).click();
  await page.getByRole('button', { name: 'تسجيل الجهاز' }).click();
  const ok = page.getByText(/تم تسجيل الجهاز بالرمز/);
  await expect(ok).toBeVisible();
  const code = /بالرمز\s*(\S+)/.exec((await ok.textContent()) ?? '')?.[1]?.replace(/[.،]$/, '');
  await page.getByRole('button', { name: 'متابعة إلى شاشة الدخول' }).click();
  await expect(page).toHaveURL(/\/pin/);
  return code!;
}

/** Kitchen user PIN login; lands on /kds with the live feed connected. */
export async function kitchenLogin(page: Page) {
  await expect(page.getByRole('button', { name: KITCHEN_NAME })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: KITCHEN_NAME }).click();
  await pressPin(page, KITCHEN_PIN);
  await expect(page).toHaveURL(/\/kds/);
  await expect(page.getByTestId('kds-connection')).toHaveAttribute('data-state', 'open', {
    timeout: 20_000,
  });
}

export const dialog = (page: Page) => page.getByRole('dialog');

/** Dine-in order on table `T1`-style label with a Chicken Kabsa (portion/extra/without) + `waters` waters; sends to kitchen. Returns the order id. */
export async function sendDineInOrder(
  page: Page,
  o: { table: string; kabsa?: boolean; waters?: number; modifiers?: boolean },
): Promise<string> {
  await page.getByRole('radio', { name: 'في المطعم' }).click();
  await page.getByTestId('table-chip').click();
  await dialog(page)
    .getByRole('button', { name: new RegExp(o.table) })
    .click();
  await expect(page.getByTestId('table-chip')).toContainText(o.table);
  if (o.kabsa !== false) {
    await page.getByRole('button', { name: /^كبسة دجاج/ }).click();
    const sheet = dialog(page);
    if (o.modifiers !== false) {
      await sheet.getByRole('radio', { name: /^نص/ }).click();
      await sheet.getByRole('checkbox', { name: /^رز إضافي/ }).click();
      await sheet.getByRole('checkbox', { name: /^بدون بصل/ }).click();
    }
    await sheet.getByRole('button', { name: 'إضافة للطلب' }).click();
  }
  for (let i = 0; i < (o.waters ?? 0); i++) await addPlainItem(page, 'مياه');
  await page.getByRole('button', { name: 'إرسال للمطبخ' }).click();
  await expect(page.getByText('تم الإرسال إلى المطبخ')).toBeVisible();
  await expect(page).toHaveURL(/\/pos\/order\//);
  return /\/pos\/order\/([^/?#]+)/.exec(page.url())![1]!;
}

export async function noRawKeys(page: Page) {
  const text = await page.locator('body').innerText();
  expect(text, 'raw i18n key visible').not.toMatch(/\b(kds|shifts|pos|common)\.[a-zA-Z]+/);
}

export async function noOverflow(page: Page, shot?: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  if (shot) await page.screenshot({ path: `test-results/${shot}.png` });
}

export async function apiGet<T>(
  request: APIRequestContext,
  token: string,
  path: string,
): Promise<T> {
  const r = await request.get(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

export const ticket = (page: Page, label?: RegExp | string) => {
  const all = page.getByTestId('kds-ticket');
  return label ? all.filter({ hasText: label }) : all;
};
