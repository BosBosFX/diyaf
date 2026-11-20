import { expect, test } from '@playwright/test';
import {
  CASHIER_NAME,
  adminTokenOf,
  cashierLoginAndOpenShift,
  listInvoices,
  pendingCount,
  registerPosDevice,
} from './support/m2';
import { payWaters, posNav } from './support/m5';

/**
 * M5.1c (ARCHITECTURE §14.11, decision #128): "server unreachable = offline" while navigator.onLine stays true
 * (Wi-Fi up, internet down). Production build + service worker (pwa project).
 */
test.setTimeout(240_000);
test.use({ actionTimeout: 15_000, viewport: { width: 1280, height: 800 } });

test('server unreachable (aborted, then 503 without envelope): offline badge, sales queue, recovery syncs once', async ({
  page,
  context,
  request,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  const code = await registerPosDevice(page, 'كاشير الشبكة');
  const token = adminTokenOf(page);
  await expect(page.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
    .toBe(true);
  await cashierLoginAndOpenShift(page, '200');
  await expect(page.getByTestId('sync-pill')).not.toContainText('غير متصل');
  const pill = page.getByTestId('sync-pill');

  const run = async (mode: 'abort' | '503', orders: number) => {
    let hits = 0;
    await context.route('**/api/**', (r) => {
      hits++;
      return mode === 'abort'
        ? r.abort('connectionfailed')
        : r.fulfill({ status: 503, contentType: 'text/plain', body: 'upstream unavailable' });
    });
    // the OS still says we are online: only our server is unreachable
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    for (let i = 0; i < orders; i++) {
      await posNav(page).getByText('البيع', { exact: true }).click();
      await payWaters(page, 1); // the sale itself must still work
    }
    await expect(pill).toContainText('غير متصل', { timeout: 30_000 });
    await expect.poll(() => pendingCount(page)).toBeGreaterThanOrEqual(orders);
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    expect(hits, 'requests were attempted and failed').toBeGreaterThan(0);
    return async () => {
      await context.unroute('**/api/**');
    };
  };

  // phase 1: connection refused/aborted
  let recover = await run('abort', 2);
  const before = (await listInvoices(request, token, code)).length;
  expect(before).toBe(0);
  await recover();
  // probe backoff is 2/4/8/16/30 s: recovery within ~35 s without any user action
  await expect(pill).not.toContainText('غير متصل', { timeout: 60_000 });
  await expect.poll(() => pendingCount(page), { timeout: 60_000 }).toBe(0);
  let invs = await listInvoices(request, token, code);
  expect(invs.map((i) => i.counter)).toEqual([1, 2]);

  // phase 2: the edge answers 503 with no JSON envelope (Caddy/Railway upstream down)
  recover = await run('503', 1);
  await recover();
  await expect(pill).not.toContainText('غير متصل', { timeout: 60_000 });
  await expect.poll(() => pendingCount(page), { timeout: 60_000 }).toBe(0);
  await page.waitForTimeout(4_000); // no late duplicate pushes
  invs = await listInvoices(request, token, code);
  expect(invs.map((i) => i.counter)).toEqual([1, 2, 3]);
  expect(invs.every((i) => i.chainOk)).toBe(true);
  expect(new Set(invs.map((i) => i.orderId)).size).toBe(3); // each order synced exactly once
});
