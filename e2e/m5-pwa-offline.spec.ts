import { readdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { CASHIER_NAME, CASHIER_PIN, pressPin, registerPosDevice } from './support/m2';
import { KITCHEN_NAME, KITCHEN_PIN, registerKdsDevice } from './support/m3';
import { uiLogin } from './support/m4';

/**
 * M5.4 PWA installability (replaces Lighthouse, whose PWA category was removed in v12):
 * CDP Page.getInstallabilityErrors is empty, manifest + icons are valid, and /pos, /kds, /admin
 * (lazy chunks, #123) boot or navigate offline from the precache.
 */
test.setTimeout(240_000);
test.use({ actionTimeout: 15_000, viewport: { width: 1280, height: 800 } });

async function armServiceWorker(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
    .toBe(true);
}

test('installable: no CDP installability errors, valid manifest and icons', async ({
  page,
  context,
  baseURL,
  request,
}) => {
  await page.goto('/pin');
  await armServiceWorker(page);
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as {
    installabilityErrors: { errorId: string }[];
  };
  expect(installabilityErrors, JSON.stringify(installabilityErrors)).toEqual([]);

  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const m = (await (await request.get(new URL(href!, baseURL!).toString())).json()) as {
    name: string;
    short_name: string;
    start_url: string;
    scope?: string;
    display: string;
    theme_color: string;
    background_color: string;
    icons: { src: string; sizes: string; type: string; purpose?: string }[];
  };
  expect(m.name).toBeTruthy();
  expect(m.short_name).toBeTruthy();
  expect(m.start_url).toBeTruthy();
  expect(['standalone', 'fullscreen']).toContain(m.display);
  expect(m.theme_color).toBe('#0B6653');
  expect(m.background_color).toBe('#F8F5EE');
  const sizes = m.icons.map((i) => `${i.sizes}|${i.purpose ?? 'any'}`);
  expect(sizes).toContain('192x192|any');
  expect(sizes).toContain('512x512|any');
  for (const i of m.icons.filter((x) => x.purpose === 'maskable')) expect(i.sizes).toBe('512x512');
  for (const i of m.icons) {
    const r = await request.get(new URL(i.src, baseURL!).toString());
    expect(r.ok(), `icon ${i.src}`).toBe(true);
    expect(r.headers()['content-type']).toContain('image/png');
    const png = await r.body();
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)]; // IHDR
    expect(`${w}x${h}`, `real size of ${i.src}`).toBe(i.sizes);
  }
});

test('every built JS chunk is precached, so /pos, /kds and /admin work offline', async ({
  browser,
  baseURL,
}) => {
  // 1) precache completeness: every file of the production build's assets/ is in the SW cache
  const built = readdirSync('apps/web/dist/assets').filter(
    // ARCHITECTURE §20.6/#163: the online-only platform console (`platform-*` chunks) is never precached
    (f) => f.endsWith('.js') && !f.startsWith('platform-'),
  );
  expect(built.length, 'code-split build has several chunks').toBeGreaterThanOrEqual(4);

  const posCtx = await browser.newContext({
    baseURL: baseURL!,
    serviceWorkers: 'allow',
    viewport: { width: 1280, height: 800 },
  });
  const pos = await posCtx.newPage();
  await registerPosDevice(pos, 'كاشير الأوفلاين');
  await expect(pos.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
  await armServiceWorker(pos);
  const missing = await pos.evaluate(async (files) => {
    const out: string[] = [];
    for (const f of files) {
      const hit = await caches.match(`/assets/${f}`, { ignoreSearch: true });
      if (!hit) out.push(f);
    }
    return out;
  }, built);
  expect(missing, 'built JS chunks missing from the precache').toEqual([]);

  // 2) /pos boots offline (reload at /pos lands on the PIN screen) and the cashier signs in
  await posCtx.setOffline(true);
  await pos.goto('/pos');
  await expect(pos.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(pos.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
  await pos.getByRole('button', { name: CASHIER_NAME }).click();
  await pressPin(pos, CASHIER_PIN);
  await expect(pos).toHaveURL(/\/pos/);
  await expect(pos.getByTestId('sync-pill')).toContainText('غير متصل');
  await posCtx.setOffline(false);

  // 3) /admin: signed in online, then offline client-side navigation loads the lazy admin chunks
  const adminCtx = await browser.newContext({
    baseURL: baseURL!,
    serviceWorkers: 'allow',
    viewport: { width: 1280, height: 800 },
  });
  const admin = await adminCtx.newPage();
  await uiLogin(admin);
  await armServiceWorker(admin);
  await expect(admin).toHaveURL(/\/admin/);
  await adminCtx.setOffline(true);
  await admin.getByRole('navigation').getByText('المصروفات', { exact: true }).click();
  await expect(admin).toHaveURL(/\/admin\/expenses/);
  await admin.getByRole('navigation').getByText('التقارير', { exact: true }).click();
  await expect(admin).toHaveURL(/\/admin\/reports/);
  await expect(admin.getByRole('heading', { name: 'التقارير' })).toBeVisible();
  // a cold offline load of /admin serves the app shell (redirects to sign-in without a session), not a browser error page
  await admin.goto('/admin');
  await expect(admin.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(admin.locator('#root')).not.toBeEmpty();
  await adminCtx.setOffline(false);
  await adminCtx.close();

  // 4) /kds: kitchen PIN login offline loads the lazy KDS chunk from the precache
  const kdsCtx = await browser.newContext({
    baseURL: baseURL!,
    serviceWorkers: 'allow',
    viewport: { width: 1280, height: 800 },
  });
  const kds = await kdsCtx.newPage();
  await registerKdsDevice(kds, 'مطبخ الأوفلاين');
  await expect(kds.getByRole('button', { name: KITCHEN_NAME })).toBeVisible({ timeout: 20_000 });
  await armServiceWorker(kds);
  await kdsCtx.setOffline(true);
  await kds.goto('/kds');
  await expect(kds.getByRole('button', { name: KITCHEN_NAME })).toBeVisible({ timeout: 20_000 });
  await kds.getByRole('button', { name: KITCHEN_NAME }).click();
  await pressPin(kds, KITCHEN_PIN);
  await expect(kds).toHaveURL(/\/kds/);
  await expect(kds.getByTestId('kds-connection')).toBeVisible({ timeout: 20_000 });
  await kdsCtx.setOffline(false);
  await kdsCtx.close();
  await posCtx.close();
});
