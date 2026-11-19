// Shared e2e helpers for the M4 specs (owner/manager UI login, API reads, money formatting).
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { API, OWNER, PASSWORD, loginSlot } from './m2';

export const MANAGER_EMAIL = 'manager@diyaf.demo';
export const MANAGER_PASSWORD = 'Manager@2026';

/** UI sign-in on /login (rate-limit aware); returns the access token from the login response. */
export async function uiLogin(page: Page, email = OWNER, password = PASSWORD): Promise<string> {
  await loginSlot();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(email);
  await page.getByLabel('كلمة المرور').fill(password);
  const login = page.waitForResponse((r) => r.url().endsWith('/auth/login') && r.ok());
  await page.getByRole('button', { name: 'دخول' }).click();
  const token = ((await (await login).json()) as { accessToken: string }).accessToken;
  await expect(page).toHaveURL(/\/admin/);
  return token;
}

/** 123456 -> "1,234.56" (what Amount renders, without the currency). Sign is dropped on purpose. */
export function fmt(halalas: number): string {
  const a = Math.abs(halalas);
  const whole = Math.floor(a / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${whole}.${String(a % 100).padStart(2, '0')}`;
}

export async function api<T>(request: APIRequestContext, token: string, path: string): Promise<T> {
  const r = await request.get(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(r.ok(), `${path}: ${r.status()} ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

export type VatReturn = {
  header: { from: string; to: string };
  sales: { count: number; amount: number; vat: number };
  creditNotes: { count: number; amount: number; vat: number };
  outputVat: { amount: number; vat: number };
  purchases: { count: number; amount: number; vat: number };
  netVatDue: number;
};
export type TrialBalance = {
  balanced: boolean;
  totals: { debit: number; credit: number; closingDebit: number; closingCredit: number };
  rows: { code: string; debit: number; credit: number; closingBalance: number }[];
};
export type Pnl = { netRevenue: number; netProfit: number };
export type Dash = {
  businessDate: string;
  today: { netSales: number; orders: number };
  trend: unknown[];
  openShifts: number;
};

/** Business-date window the report pages default to: first of `today`'s month .. today. */
export async function monthRange(
  request: APIRequestContext,
  token: string,
): Promise<{ from: string; to: string }> {
  const meta = await api<{ today: string }>(request, token, '/reports/meta');
  return { from: `${meta.today.slice(0, 8)}01`, to: meta.today };
}

export async function noOverflow(page: Page, shot?: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  if (shot) await page.screenshot({ path: `test-results/${shot}.png`, fullPage: true });
}

/** No untranslated i18n key leaks (dashboard.x, reports.x, expenses.x, nav.x, common.x). */
export async function noRawKeys(page: Page) {
  const text = await page.locator('body').innerText();
  expect(text, 'raw i18n key visible').not.toMatch(
    /\b(dashboard|reports|expenses|nav|common|validation)\.[a-zA-Z]+/,
  );
}
