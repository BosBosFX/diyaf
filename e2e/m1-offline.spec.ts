import { expect, test, type Page } from '@playwright/test';
import { loginSlot } from './support/m2';

/**
 * Demo step 6 groundwork. Runs in the "pwa" project against `vite preview` of a production build,
 * because the Vite dev server does not register the service worker (vite-plugin-pwa devOptions off).
 */

const OWNER = process.env.SEED_OWNER_EMAIL ?? 'owner@diyaf.demo';
const PASSWORD = process.env.SEED_OWNER_PASSWORD ?? 'Diyaf@2026';

async function pressPin(page: Page, pin: string) {
  const pad = page.locator('div[dir="ltr"]').filter({ has: page.getByTestId('pin-dot').first() });
  for (const d of pin) await pad.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'دخول', exact: true }).last().click();
}

// loginSlot() may wait up to ~60 s for a free login slot.
test.setTimeout(120_000);

test('register a POS device, pull data, then work fully offline', async ({ page, context }) => {
  // 1. admin signs in and registers this device through the UI
  await loginSlot();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(OWNER);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page).toHaveURL(/\/admin/);
  await page.goto('/device-setup');
  await page.getByLabel('اسم الجهاز').fill('كاشير الاختبار');
  await page.getByRole('button', { name: 'تسجيل الجهاز' }).click();
  await expect(page.getByText(/تم تسجيل الجهاز بالرمز/)).toBeVisible();
  await page.getByRole('button', { name: 'متابعة إلى شاشة الدخول' }).click();

  // 2. the first pull fills Dexie and the PIN tiles show the seeded staff
  await expect(page).toHaveURL(/\/pin/);
  for (const name of ['أحمد الحربي', 'سارة القحطاني', 'خالد العتيبي', 'فهد الشمري'])
    await expect(page.getByRole('button', { name })).toBeVisible({ timeout: 20_000 });

  // 3. service worker controls the page and the image cache was warmed after the pull
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
    .toBe(true);
  const imageUrl = await page.evaluate(async () => {
    const start = Date.now();
    while (Date.now() - start < 20_000) {
      const keys =
        (await caches.has('diyaf-images')) && (await (await caches.open('diyaf-images')).keys());
      if (keys && keys.length > 5) return new URL(keys[0]!.url).pathname;
      await new Promise((r) => setTimeout(r, 250));
    }
    return null;
  });
  expect(imageUrl, 'images warmed into diyaf-images').toMatch(/^\/uploads\//);

  // 4. offline: reload still serves the shell from the service worker
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByText('من يعمل الآن؟')).toBeVisible();
  // staff tiles come from Dexie
  await expect(page.getByRole('button', { name: 'أحمد الحربي' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'خالد العتيبي' })).toBeVisible();
  await page.screenshot({ path: 'test-results/pin-offline-ar.png' });

  // a cached menu image is served with no network
  const status = await page.evaluate(async (u) => (await fetch(u!)).status, imageUrl);
  expect(status).toBe(200);
  const decoded = await page.evaluate(
    (u) =>
      new Promise<number>((resolve) => {
        const i = new Image();
        i.onload = () => resolve(i.naturalWidth);
        i.onerror = () => resolve(0);
        i.src = u!;
      }),
    imageUrl,
  );
  expect(decoded).toBeGreaterThan(0);

  // 5. cashier signs in with PIN 1234 while offline
  await page.getByRole('button', { name: 'أحمد الحربي' }).click();
  // a wrong PIN is rejected locally (no network round trip) and keeps us on the PIN screen
  await pressPin(page, '9999');
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page).toHaveURL(/\/pin/);
  await pressPin(page, '1234');
  await expect(page).toHaveURL(/\/pos/);
  await context.setOffline(false);
});
