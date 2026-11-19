import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  CASHIER_NAME,
  CASHIER_PIN,
  MANAGER_NAME,
  MANAGER_PIN,
  adminTokenOf,
  cashierLoginAndOpenShift,
  pendingCount,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import {
  apiGet,
  dialog,
  kitchenLogin,
  registerKdsDevice,
  sendDineInOrder,
  ticket,
} from './support/m3';

/**
 * Demo acceptance step 4 + M3 offline rules (production build, service worker, "pwa" project):
 * - offline POS sends to the kitchen: the KDS sees nothing until the push; then exactly one ticket
 * - a KDS that loses the network gets a fresh snapshot on reconnect (it missed an order)
 * - a shift closed offline syncs later with the same variance
 */

test.setTimeout(240_000);
test.use({ actionTimeout: 15_000 });

const nav = (page: Page) => page.getByRole('navigation', { name: 'أقسام نقطة البيع' });

async function armServiceWorker(page: Page) {
  await expect(page.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
    .toBe(true);
}

type OrderRow = { id: string; deviceCode: string };
async function serverOrders(request: APIRequestContext, token: string, code: string) {
  const r = await apiGet<{ items: OrderRow[] }>(request, token, '/orders?limit=100');
  return r.items.filter((o) => o.deviceCode === code);
}

test('offline POS order reaches the KDS only after sync, exactly once; KDS reconnect gets a fresh snapshot', async ({
  browser,
  baseURL,
  request,
}) => {
  const posCtx = await browser.newContext({ baseURL: baseURL!, serviceWorkers: 'allow' });
  const kdsCtx = await browser.newContext({
    baseURL: baseURL!,
    viewport: { width: 1440, height: 900 },
  });
  const pos = await posCtx.newPage();
  const kds = await kdsCtx.newPage();
  try {
    await pos.addInitScript(() => {
      window.print = () => {};
    });
    await registerKdsDevice(kds, 'مطبخ أوفلاين');
    await kitchenLogin(kds);
    const code = await registerPosDevice(pos, 'كاشير أوفلاين M3');
    await armServiceWorker(pos);
    await cashierLoginAndOpenShift(pos, '100');
    const mine = new RegExp(`${code}-\\d+`);
    const token = adminTokenOf(pos);

    // ── POS offline: take an order and send it to the kitchen (local outbox) ──
    await posCtx.setOffline(true);
    await expect(pos.getByTestId('sync-pill')).toContainText('غير متصل');
    await sendDineInOrder(pos, { table: 'T4', modifiers: false });
    expect(await pendingCount(pos)).toBeGreaterThanOrEqual(1);
    await pos.waitForTimeout(4000);
    await expect(ticket(kds, mine)).toHaveCount(0);
    expect(await serverOrders(request, token, code)).toHaveLength(0);

    // ── back online: push, then the KDS shows it live, once ──
    await posCtx.setOffline(false);
    await expect.poll(() => pendingCount(pos), { timeout: 60_000 }).toBe(0);
    await expect(ticket(kds, mine)).toHaveCount(1, { timeout: 20_000 });
    await expect(ticket(kds, mine)).toContainText('كبسة دجاج');
    await pos.waitForTimeout(6000); // a few more sync cycles: still exactly one
    await expect(ticket(kds, mine)).toHaveCount(1);
    expect(await serverOrders(request, token, code)).toHaveLength(1);

    // ── KDS offline: it misses an order sent meanwhile, and recovers it from the snapshot ──
    await kdsCtx.setOffline(true);
    await expect(kds.getByTestId('kds-connection')).not.toHaveAttribute('data-state', 'open', {
      timeout: 60_000,
    });
    await expect(kds.getByRole('alert')).toBeVisible(); // reconnecting banner, board kept (greyed)
    await expect(ticket(kds, mine)).toHaveCount(1);
    await pos
      .getByRole('navigation', { name: 'أقسام نقطة البيع' })
      .getByText('البيع', { exact: true })
      .click();
    await sendDineInOrder(pos, { table: 'T5', modifiers: false });
    await expect.poll(() => pendingCount(pos), { timeout: 30_000 }).toBe(0);
    await pos.waitForTimeout(1500);
    await expect(ticket(kds, mine)).toHaveCount(1);
    await kdsCtx.setOffline(false);
    await expect(kds.getByTestId('kds-connection')).toHaveAttribute('data-state', 'open', {
      timeout: 60_000,
    });
    await expect(ticket(kds, mine)).toHaveCount(2, { timeout: 20_000 });
    await expect(kds.getByRole('alert')).toHaveCount(0);
    expect(await serverOrders(request, token, code)).toHaveLength(2);
  } finally {
    await posCtx.close();
    await kdsCtx.close();
  }
});

test('shift closed offline (manager PIN verified locally) syncs later: server shows closed with the same variance', async ({
  page,
  context,
  request,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  const code = await registerPosDevice(page, 'كاشير إغلاق أوفلاين');
  await armServiceWorker(page);
  await cashierLoginAndOpenShift(page, '100');
  const token = adminTokenOf(page);
  await expect.poll(() => pendingCount(page), { timeout: 30_000 }).toBe(0);

  await context.setOffline(true);
  await expect(page.getByTestId('sync-pill')).toContainText('غير متصل');
  // cash in 25 offline, then close with a SHORT count (125 expected, counted 120 -> variance -5.00)
  await nav(page).getByText('الوردية').click();
  await page.getByRole('button', { name: 'إيداع نقد' }).click();
  const d = dialog(page);
  await typeAmount(d, '25');
  await d.getByLabel('السبب').fill('إيداع أوفلاين');
  await d.getByRole('button', { name: 'تسجيل' }).click();
  await expect(page.getByTestId('cash-movements')).toContainText('25.00');
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await typeAmount(page.locator('section'), '120');
  await page.getByRole('button', { name: 'إظهار النتيجة' }).click();
  await expect(page.getByTestId('variance')).toHaveAttribute('data-variance', '-500');
  await expect(page.getByTestId('variance')).toContainText('عجز');
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await dialog(page)
    .getByRole('button', { name: new RegExp(MANAGER_NAME) })
    .click();
  await pressPin(page, MANAGER_PIN, dialog(page));
  await expect(page).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
  const shiftId = /\/report\/([^/?]+)/.exec(page.url())![1]!;
  await expect(page.getByTestId('report-preview')).toContainText('تقرير Z');
  await page.waitForTimeout(2000);
  await expect(page).toHaveURL(/kind=z/);
  // nothing on the server yet
  type Detail = {
    shift: {
      status: string;
      variance: number | null;
      expectedCash: number | null;
      countedCash: number | null;
    };
    cashMovements: { id: string }[];
  };
  expect((await apiGet<Detail>(request, token, `/shifts/${shiftId}`)).shift.status).not.toBe(
    'closed',
  );

  // back online: the outbox drains (the Z page has no sync pill, so poll the API)
  await context.setOffline(false);
  await expect
    .poll(async () => (await apiGet<Detail>(request, token, `/shifts/${shiftId}`)).shift.status, {
      timeout: 60_000,
    })
    .toBe('closed');
  const det = await apiGet<Detail>(request, token, `/shifts/${shiftId}`);
  expect(det.shift.variance).toBe(-500);
  expect(det.shift.expectedCash).toBe(12500);
  expect(det.shift.countedCash).toBe(12000);
  expect(det.cashMovements).toHaveLength(1); // the cash-in landed once
  // the Z stays on screen and reprintable from the shift panel after "new shift"
  await page.getByRole('button', { name: 'فتح وردية جديدة' }).click();
  await expect(page).toHaveURL(/\/pos\/shift\/open/);
  await page.waitForTimeout(4000); // more sync cycles: still one movement
  expect((await apiGet<Detail>(request, token, `/shifts/${shiftId}`)).cashMovements).toHaveLength(
    1,
  );
  void CASHIER_PIN;
  void code;
});
