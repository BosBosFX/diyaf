import { test, expect } from '@playwright/test';
import {
  KITCHEN_NAME,
  addPlainItem,
  dialog,
  kitchenLogin,
  noOverflow,
  noRawKeys,
  registerKdsDevice,
  sendDineInOrder,
  ticket,
} from './support/m3';
import { cashierLoginAndOpenShift, registerPosDevice, typeAmount } from './support/m2';

/**
 * Demo acceptance steps 2-3 (kitchen side): a POS order shows live on a KDS in the right station
 * column, bump New -> Preparing -> Ready reaches the POS live, payment clears the ticket, Recall.
 * Two browser contexts = two physical devices (POS + KDS).
 */

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 15_000 });
test.setTimeout(240_000);

test('POS order appears live on the KDS: station columns, filter, modifiers, timer; RTL then English', async ({
  browser,
  baseURL,
}) => {
  const posCtx = await browser.newContext({ baseURL: baseURL! });
  const kdsCtx = await browser.newContext({
    baseURL: baseURL!,
    viewport: { width: 1440, height: 900 },
  });
  const pos = await posCtx.newPage();
  const kds = await kdsCtx.newPage();
  try {
    await kds.addInitScript(() => {
      // Never play audio in CI; the app guards on unlock, this keeps the test silent and deterministic.
      (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
    });
    await registerKdsDevice(kds, 'مطبخ M3');
    await kitchenLogin(kds);
    await expect(kds.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(kds.getByRole('heading', { name: 'شاشة المطبخ' })).toBeVisible();

    const code = await registerPosDevice(pos, 'كاشير M3 مطبخ');
    await cashierLoginAndOpenShift(pos, '100');
    const mine = new RegExp(`${code}-\\d+`);
    await expect(ticket(kds, mine)).toHaveCount(0);

    // ── POS sends: kabsa (kitchen station) + 2 waters (bar station) = 2 tickets, no KDS reload ──
    const orderId = await sendDineInOrder(pos, { table: 'T1', waters: 2 });
    expect(orderId.length).toBeGreaterThan(10);
    await expect(ticket(kds, mine)).toHaveCount(2, { timeout: 20_000 });
    const newCol = kds.getByTestId('kds-col-new');
    await expect(newCol.getByTestId('kds-ticket').filter({ hasText: mine })).toHaveCount(2);
    await expect(
      kds.getByTestId('kds-col-preparing').getByTestId('kds-ticket').filter({ hasText: mine }),
    ).toHaveCount(0);

    const kabsa = ticket(kds, mine).filter({ hasText: 'كبسة دجاج' });
    const water = ticket(kds, mine).filter({ hasText: 'مياه' });
    await expect(kabsa).toHaveCount(1);
    await expect(water).toHaveCount(1);
    // lines are split by station: no water on the kabsa ticket and vice versa
    await expect(kabsa).not.toContainText('مياه');
    await expect(water).not.toContainText('كبسة');
    // modifiers + table + type
    await expect(kabsa).toContainText('نص');
    await expect(kabsa).toContainText('رز إضافي');
    await expect(kabsa).toContainText('بدون بصل');
    await expect(kabsa).toContainText('T1');
    await expect(kabsa).toContainText('في المطعم');
    await expect(water).toContainText('2×');
    // elapsed timer is visible, m:ss, and ticking
    const timer = kabsa.getByTestId('kds-timer');
    await expect(timer).toBeVisible();
    await expect(timer).toHaveText(/^\d+:\d{2}$/);
    const t0 = await timer.innerText();
    await kds.waitForTimeout(2500);
    expect(await timer.innerText()).not.toBe(t0);
    await expect(kabsa).toHaveAttribute('data-level', 'ok');

    // ── station filter ──
    const station = kds.getByLabel('المحطة');
    await station.selectOption({ label: 'المشروبات' });
    await expect(water).toHaveCount(1);
    await expect(kabsa).toHaveCount(0);
    await station.selectOption({ label: 'المطبخ' });
    await expect(kabsa).toHaveCount(1);
    await expect(water).toHaveCount(0);
    await station.selectOption({ label: 'كل المحطات' });
    await expect(ticket(kds, mine)).toHaveCount(2);

    // ── RTL smoke: no raw keys, no overflow, three columns in logical order (New at the right) ──
    await noRawKeys(kds);
    await noOverflow(kds, 'm3-kds-ar');
    const nb = (await newCol.boundingBox())!;
    const rb = (await kds.getByTestId('kds-col-ready').boundingBox())!;
    expect(nb.x).toBeGreaterThan(rb.x);

    // ── English once ──
    await kds.getByRole('button', { name: 'اللغة' }).click();
    await expect(kds.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(kds.getByRole('heading', { name: 'Kitchen Display' })).toBeVisible();
    await expect(kds.getByTestId('kds-col-new')).toBeVisible();
    await noRawKeys(kds);
    await noOverflow(kds, 'm3-kds-en');
    expect((await kds.getByTestId('kds-col-new').boundingBox())!.x).toBeLessThan(
      (await kds.getByTestId('kds-col-ready').boundingBox())!.x,
    );
    await expect(ticket(kds, mine).filter({ hasText: 'Chicken Kabsa' })).toHaveCount(1);
  } finally {
    await posCtx.close();
    await kdsCtx.close();
  }
});

test('bump New -> Preparing -> Ready reaches the POS live (badge + toast); payment clears the ticket; Recall brings it back', async ({
  browser,
  baseURL,
}) => {
  const posCtx = await browser.newContext({ baseURL: baseURL! });
  const kdsCtx = await browser.newContext({
    baseURL: baseURL!,
    viewport: { width: 1440, height: 900 },
  });
  const pos = await posCtx.newPage();
  const kds = await kdsCtx.newPage();
  try {
    await pos.setViewportSize({ width: 1280, height: 1800 });
    await registerKdsDevice(kds, 'مطبخ M3 ب');
    await kitchenLogin(kds);
    const code = await registerPosDevice(pos, 'كاشير M3 ب');
    await cashierLoginAndOpenShift(pos, '100');
    const mine = new RegExp(`${code}-\\d+`);

    await sendDineInOrder(pos, { table: 'T2', modifiers: false });
    const tk = ticket(kds, mine);
    await expect(tk).toHaveCount(1, { timeout: 20_000 });
    await expect(
      kds.getByTestId('kds-col-new').getByTestId('kds-ticket').filter({ hasText: mine }),
    ).toHaveCount(1);
    const label = (await tk.locator('bdi').first().innerText()).trim();
    expect(label).toMatch(mine);
    // POS shows the new state right away
    await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute('data-state', 'new');

    // New -> Preparing
    await tk.getByRole('button', { name: 'ابدأ', exact: true }).click();
    await expect(
      kds.getByTestId('kds-col-preparing').getByTestId('kds-ticket').filter({ hasText: mine }),
    ).toHaveCount(1);
    await expect(
      kds.getByTestId('kds-col-new').getByTestId('kds-ticket').filter({ hasText: mine }),
    ).toHaveCount(0);
    await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute(
      'data-state',
      'preparing',
      { timeout: 15_000 },
    );

    // Preparing -> Ready: POS badge flips and the toast shows, no reload
    await tk.getByRole('button', { name: 'جاهز', exact: true }).click();
    await expect(
      kds.getByTestId('kds-col-ready').getByTestId('kds-ticket').filter({ hasText: mine }),
    ).toHaveCount(1);
    await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute('data-state', 'ready', {
      timeout: 15_000,
    });
    await expect(pos.getByText(`${label} جاهز`)).toBeVisible();
    // ready tickets stop the timer and have no bump button
    await expect(tk.getByTestId('kds-timer')).toHaveCount(0);
    await expect(tk.getByRole('button', { name: 'جاهز', exact: true })).toHaveCount(0);

    // the Ready badge also shows on the orders list
    await pos.getByRole('navigation', { name: 'أقسام نقطة البيع' }).getByText('الطلبات').click();
    await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute('data-state', 'ready');
    await pos.getByRole('navigation', { name: 'أقسام نقطة البيع' }).getByText('الطاولات').click();
    await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute('data-state', 'ready');

    // ── pay on the POS: the ready ticket clears from the KDS (dine-in: gone when paid) ──
    await pos.getByRole('navigation', { name: 'أقسام نقطة البيع' }).getByText('الطلبات').click();
    await pos.getByRole('button', { name: 'دفع', exact: true }).first().click();
    await expect(pos).toHaveURL(/\/pos\/pay\//);
    await typeAmount(pos.locator('aside'), '100');
    await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
    await expect(pos).toHaveURL(/\/pos\/receipt\//);
    await expect(ticket(kds, mine)).toHaveCount(0, { timeout: 30_000 });

    // ── Recall (view-only): back in Ready ──
    await kds.getByRole('button', { name: 'استرجاع' }).click();
    const d = dialog(kds);
    await expect(d.getByText(label)).toBeVisible();
    await d.getByRole('button', { name: 'إعادة' }).first().click();
    await expect(
      kds.getByTestId('kds-col-ready').getByTestId('kds-ticket').filter({ hasText: mine }),
    ).toHaveCount(1);
    void addPlainItem;
    void KITCHEN_NAME;
  } finally {
    await posCtx.close();
    await kdsCtx.close();
  }
});
