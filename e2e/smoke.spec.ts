import { expect, test } from '@playwright/test';
import { loginSlot } from './support/m2';

const OWNER = process.env.SEED_OWNER_EMAIL ?? 'owner@diyaf.demo';
const PASSWORD = process.env.SEED_OWNER_PASSWORD ?? 'Diyaf@2026';

// loginSlot() may wait up to ~60 s for a free login slot.
test.setTimeout(120_000);

test('owner signs in to the Arabic RTL back office, then toggles to English', async ({ page }) => {
  await loginSlot();
  await page.goto('/login');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('dir', 'rtl');
  await expect(html).toHaveAttribute('lang', 'ar');

  await page.getByLabel('البريد الإلكتروني').fill(OWNER);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'دخول' }).click();

  await expect(page).toHaveURL(/\/admin/);
  await expect(html).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('navigation').getByText('لوحة التحكم')).toBeVisible();

  // RTL layout: the sidebar sits at the inline-start, i.e. the right edge in Arabic.
  const vw = page.viewportSize()!.width;
  const nav = await page.getByRole('navigation').boundingBox();
  expect(nav!.x + nav!.width).toBeGreaterThan(vw / 2);
  // no horizontal overflow
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: 'test-results/admin-ar.png' });

  await page.getByTestId('user-menu-trigger').click();
  await page.getByTestId('user-menu').getByRole('menuitem').first().click();
  await expect(html).toHaveAttribute('dir', 'ltr');
  await expect(html).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('navigation').getByText('Dashboard')).toBeVisible();
  const navEn = await page.getByRole('navigation').boundingBox();
  expect(navEn!.x).toBeLessThan(vw / 2);
  await page.screenshot({ path: 'test-results/admin-en.png' });
});

test('wrong password shows an error and stays on the login page', async ({ page }) => {
  await loginSlot();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(OWNER);
  await page.getByLabel('كلمة المرور').fill('Wrong-password-1');
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('alert')).toBeVisible();
});
