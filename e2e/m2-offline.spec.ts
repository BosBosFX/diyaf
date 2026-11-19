import { expect, test, type Page } from '@playwright/test';
import {
  API,
  CASHIER_NAME,
  CASHIER_PIN,
  adminTokenOf,
  addPlainItem,
  cashierLoginAndOpenShift,
  listInvoices,
  pendingCount,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';

/**
 * Demo acceptance step 4: network off, take 3 more orders and print receipts, network on, sync
 * exactly once. Runs in the "pwa" project (production build, service worker active).
 */

test.setTimeout(240_000);
test.use({ actionTimeout: 15_000 });

const nav = (page: Page) => page.getByRole('navigation', { name: 'أقسام نقطة البيع' });
const R = (page: Page, id = 'receipt') => page.getByTestId('receipt-preview').getByTestId(id);

/** Takes a takeaway order of `qty` waters and pays it in cash; returns once the receipt is shown. */
async function sellWater(page: Page, qty: number, tender: string): Promise<void> {
  await nav(page).getByText('البيع', { exact: true }).click();
  await expect(page.getByTestId('cart-line')).toHaveCount(0);
  for (let i = 0; i < qty; i++) await addPlainItem(page, 'مياه');
  await page.getByRole('button', { name: 'دفع', exact: true }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await typeAmount(page.locator('aside'), tender);
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
}

/** After a reload the session is gone (tokens are in memory): sign in again with the PIN, no network needed. */
async function reloginIfNeeded(page: Page) {
  const tile = page.getByRole('button', { name: CASHIER_NAME });
  await tile.or(page.getByTestId('sync-pill')).first().waitFor();
  if (await tile.isVisible()) {
    await tile.click();
    await pressPin(page, CASHIER_PIN);
  }
  await expect(page).toHaveURL(/\/pos/);
}

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
}

test('1 paid online + 3 paid offline, reload offline, back online: synced once, chain intact', async ({
  page,
  context,
  request,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  const code = await registerPosDevice(page, 'كاشير أوفلاين');
  // the service worker controls the page before we cut the network
  await expect(page.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
    .toBe(true);
  await cashierLoginAndOpenShift(page, '200');

  // ── online: order 1 ──
  await sellWater(page, 2, '10');
  await expect(R(page)).toContainText(`${code}-000001`);
  await page.getByRole('button', { name: 'طلب جديد' }).click();
  await expect.poll(() => pendingCount(page), { timeout: 30_000 }).toBe(0);

  // ── offline: orders 2, 3, 4 ──
  await context.setOffline(true);
  await expect(page.getByTestId('sync-pill')).toContainText('غير متصل');
  for (const n of [2, 3, 4]) {
    await sellWater(page, n, '100');
    await expect(R(page)).toContainText(`${code}-00000${n}`);
    await expect(R(page, 'receipt-title')).toContainText('فاتورة ضريبية مبسطة');
    await expect(R(page, 'receipt-payments')).toContainText('الباقي');
    await expect(R(page, 'receipt-qr')).toBeVisible();
    await noHorizontalOverflow(page);
    await page.getByRole('button', { name: 'طلب جديد' }).click();
    await expect(page.getByTestId('sync-pill')).toContainText('غير متصل');
  }
  await page.screenshot({ path: 'test-results/m2-offline-pos-ar.png' });
  const pending = await pendingCount(page);
  expect(pending).toBeGreaterThanOrEqual(3);
  // nothing reached the server while offline
  expect((await listInvoices(request, adminTokenOf(page), code)).map((i) => i.counter)).toEqual([
    1,
  ]);

  // ── reload while offline: the shell is served by the service worker, the outbox survives ──
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await reloginIfNeeded(page); // PIN verified locally, no network
  await expect(page.getByTestId('sync-pill')).toContainText('غير متصل');
  await expect.poll(() => pendingCount(page)).toBeGreaterThanOrEqual(pending);
  // the offline sales are still on the device
  await nav(page).getByText('المبيعات').click();
  await expect(page.getByTestId('sale-row')).toHaveCount(4);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: 'test-results/m2-offline-sales-ar.png' });

  // ── back online: the outbox drains ──
  await context.setOffline(false);
  await expect.poll(() => pendingCount(page), { timeout: 60_000 }).toBe(0);
  await expect(page.getByTestId('sync-pill')).not.toContainText('غير متصل');
  await expect(page.getByTestId('sync-pill')).not.toContainText('فشلت');

  // ── the server has exactly 4 invoices, counters 1-4, chain intact ──
  const token = adminTokenOf(page);
  const auth = { Authorization: `Bearer ${token}` };
  const invs = await listInvoices(request, token, code);
  expect(invs.map((i) => i.counter)).toEqual([1, 2, 3, 4]);
  expect(invs.map((i) => i.invoiceNumber)).toEqual([1, 2, 3, 4].map((n) => `${code}-00000${n}`));
  expect(invs.every((i) => i.chainOk)).toBe(true);
  expect(invs.every((i) => i.type === 'simplified')).toBe(true);
  expect(new Set(invs.map((i) => i.orderId)).size).toBe(4);
  invs.forEach((inv, i) => {
    if (i > 0) expect(inv.previousHash).toBe(invs[i - 1]!.hash);
  });
  // first invoice starts from the all-zero PIH sentinel and every hash is distinct
  expect(invs[0]!.previousHash).not.toBe(invs[0]!.hash);
  expect(new Set(invs.map((i) => i.hash)).size).toBe(4);
  // each invoice has exactly one payment covering its total (no duplicated payment rows)
  for (const inv of invs) {
    const d = (await (
      await request.get(`${API}/invoices/${inv.id}`, { headers: auth })
    ).json()) as {
      payments: { amount: number }[];
    };
    expect(d.payments.reduce((s, p) => s + p.amount, 0)).toBe(inv.total);
    expect(d.payments).toHaveLength(1);
  }

  // let the scheduler run a few more cycles: still exactly 4 (idempotent)
  await page.waitForTimeout(6_000);
  await page.reload();
  await reloginIfNeeded(page);
  await expect.poll(() => pendingCount(page)).toBe(0);
  expect(await listInvoices(request, token, code)).toHaveLength(4);
});
