import { expect, test, type Page } from '@playwright/test';
import { loginSlot } from './support/m2';

/** Demo acceptance step 1: branded Arabic back office, edit a menu item, switch to English. */

const OWNER = process.env.SEED_OWNER_EMAIL ?? 'owner@diyaf.demo';
const PASSWORD = process.env.SEED_OWNER_PASSWORD ?? 'Diyaf@2026';

async function login(page: Page) {
  await loginSlot();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(OWNER);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page).toHaveURL(/\/admin/);
}

const nav = (page: Page, name: string) =>
  page.getByRole('navigation').getByText(name, { exact: true });

/** M15: the language switch lives in the user menu (avatar button in the header). */
async function toggleLang(page: Page) {
  await page.getByTestId('user-menu-trigger').click();
  await page.getByTestId('user-menu').getByRole('menuitem').first().click();
}

// loginSlot() may wait up to ~60 s for a free login slot.
test.setTimeout(120_000);

test('edit Chicken Kabsa price, persists after reload, switch to English, images load', async ({
  page,
}) => {
  await login(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('dir', 'rtl');
  await expect(html).toHaveAttribute('lang', 'ar');
  // brand font actually applied
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain(
    'Tajawal',
  );

  await nav(page, 'قائمة الطعام').click();
  await expect(page).toHaveURL(/\/admin\/menu/);
  await expect(page.getByRole('heading', { name: 'قائمة الطعام' })).toBeVisible();

  // Chicken Kabsa (كبسة دجاج) is seeded at 35.00
  const edit = page.getByRole('button', { name: 'تعديل: كبسة دجاج' });
  await expect(edit).toBeVisible();
  await expect(page.getByText('35.00').first()).toBeVisible();

  // an image renders: naturalWidth > 0 (a broken /uploads URL gives 0)
  const img = page.locator('img[src^="/uploads/"]').first();
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), {
      message: 'menu image decoded',
    })
    .toBeGreaterThan(0);

  await edit.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const price = dialog.getByLabel('السعر');
  await expect(price).toHaveValue('35.00');
  await price.fill('36.50');
  await dialog.getByRole('button', { name: 'حفظ' }).click();
  await expect(page.getByText('تم حفظ الصنف')).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('36.50').first()).toBeVisible();

  // persisted server-side, not just cached in the client
  await page.reload();
  await expect(page.getByRole('button', { name: 'تعديل: كبسة دجاج' })).toBeVisible();
  await expect(page.getByText('36.50').first()).toBeVisible();
  await expect(page.getByText('35.00', { exact: true })).toHaveCount(0);

  // RTL layout sane: no horizontal overflow, sidebar on the right
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  const box = await page.getByRole('navigation').boundingBox();
  expect(box!.x + box!.width).toBeGreaterThan(page.viewportSize()!.width / 2);
  await page.screenshot({ path: 'test-results/menu-ar.png', fullPage: true });

  // switch to English
  await toggleLang(page);
  await expect(html).toHaveAttribute('dir', 'ltr');
  await expect(html).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Menu' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit: Chicken Kabsa' })).toBeVisible();
  await expect(page.getByText('36.50').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  const navEn = await page.getByRole('navigation').boundingBox();
  expect(navEn!.x).toBeLessThan(page.viewportSize()!.width / 2);
  await page.screenshot({ path: 'test-results/menu-en.png', fullPage: true });
});

test('invalid VAT number shows the inline error and is not saved', async ({ page }) => {
  await login(page);
  await nav(page, 'إعدادات المنشأة').click();
  const vat = page.getByLabel('الرقم الضريبي');
  await expect(vat).toHaveValue('300000000000003');
  await vat.fill('123');
  await vat.blur();
  await expect(page.getByText('الرقم الضريبي 15 رقماً، يبدأ وينتهي بالرقم 3')).toBeVisible();
  await expect(vat).toHaveAttribute('aria-invalid', 'true');
  await page.screenshot({ path: 'test-results/settings-vat-error-ar.png' });

  // English message too
  await toggleLang(page);
  await expect(
    page.getByText('VAT number must be 15 digits, starting and ending with 3'),
  ).toBeVisible();

  // the bad value never reaches the server
  await page.reload();
  await expect(page.getByLabel('VAT number')).toHaveValue('300000000000003');
});

test('deleting a category that still has items shows the conflict message', async ({ page }) => {
  await login(page);
  await nav(page, 'قائمة الطعام').click();
  await page.getByRole('tab', { name: 'الأقسام' }).click();
  await page.getByRole('button', { name: 'حذف: الأطباق الرئيسية' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'حذف', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('لا يمكن الحذف لأنه مرتبط بـ');
  await expect(dialog.getByRole('alert')).toContainText('صنف');
  await dialog.getByRole('button', { name: 'إلغاء' }).click();
  // category still there
  await expect(page.getByText('الأطباق الرئيسية').first()).toBeVisible();
});
