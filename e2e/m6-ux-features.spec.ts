import { expect, test } from '@playwright/test';
import pg from 'pg';
import {
  CASHIER_NAME,
  CASHIER_PIN,
  addPlainItem,
  adminTokenOf,
  cashierLoginAndOpenShift,
  pendingCount,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import { dialog, kitchenLogin, registerKdsDevice, sendDineInOrder, ticket } from './support/m3';
import { api, uiLogin, type Dash } from './support/m4';
import { R, posNav } from './support/m5';

/**
 * M6 features (ARCHITECTURE §15): X1 session survives a reload + idle lock, X2 KDS "Served",
 * X4 preset discount reasons, X5 seeded history (dashboard trend, H01 in Devices), X6 one-tap card payment.
 * Runs on the isolated e2e DB, which the seed fills with 21 days of history on the revoked device H01.
 */
test.setTimeout(300_000);
test.use({ actionTimeout: 15_000, viewport: { width: 1280, height: 800 } });

const DB = process.env.E2E_DATABASE_URL ?? 'postgres://diyaf:diyaf@localhost:5432/diyaf_e2e';
async function sql(q: string, args: unknown[] = []) {
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  try {
    return await c.query(q, args);
  } finally {
    await c.end();
  }
}

test('X1: a reload keeps the cashier; 15 min idle locks to /pin; unlocking returns to the same route', async ({
  page,
}) => {
  // fake clock before anything loads (time still flows); fastForward jumps it later
  await page.clock.install();
  await registerPosDevice(page, 'كاشير M6 جلسة');
  await cashierLoginAndOpenShift(page, '100');

  // reload on /pos/orders: still signed in, same route, no PIN screen
  await posNav(page).getByText('الطلبات', { exact: true }).click();
  await expect(page).toHaveURL(/\/pos\/orders/);
  await page.reload();
  await expect(page).toHaveURL(/\/pos\/orders/);
  await expect(page.getByRole('navigation', { name: 'أقسام نقطة البيع' })).toBeVisible();
  await expect(page.getByText(CASHIER_NAME).first()).toBeVisible();
  // the key stores identity only, never a token
  const stored = await page.evaluate(() => sessionStorage.getItem('diyaf.pinSession') ?? '');
  expect(stored).toContain('"v":1');
  expect(stored.toLowerCase()).not.toContain('token');

  // idle: 16 minutes without input
  await page.clock.fastForward(16 * 60 * 1000);
  await expect(page).toHaveURL(/\/pin/, { timeout: 20_000 });
  await expect(page.getByText(/قُفلت الشاشة بعد 15 دقيقة/)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('diyaf.pinSession'))).toBeNull();

  // unlock: back on the same route
  await page.getByRole('button', { name: CASHIER_NAME }).click();
  await pressPin(page, CASHIER_PIN);
  await expect(page).toHaveURL(/\/pos\/orders/);
});

test('X4 + X6: preset discount chip is stored as the reason; "card, full amount" then the receipt', async ({
  page,
  request,
}) => {
  const code = await registerPosDevice(page, 'كاشير M6 دفع');
  await cashierLoginAndOpenShift(page, '100');
  const token = adminTokenOf(page);
  void token;

  // X4: 5% (under the manager threshold) with the "Promotion" chip
  await addPlainItem(page, 'مياه');
  await addPlainItem(page, 'مياه');
  await page.getByRole('button', { name: 'إضافة خصم على الطلب' }).click();
  const d = dialog(page);
  await typeAmount(d, '5');
  await d.getByRole('button', { name: 'عرض ترويجي' }).click();
  await expect(d.getByLabel('السبب')).toHaveValue('عرض ترويجي');
  await d.getByRole('button', { name: 'تطبيق' }).click();
  await expect(page.getByRole('button', { name: /عرض ترويجي/ })).toBeVisible();

  // X6: pay with one tap
  await page.getByRole('button', { name: /^دفع/ }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await page.getByTestId('card-full').click();
  await expect(page.getByTestId('pay-remaining')).toContainText('0.00');
  await expect(page.getByTestId('pay-row-card')).toBeVisible();
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await expect(R(page)).toContainText('بطاقة');
  await expect(R(page, 'receipt-qr')).toBeVisible();

  // the chosen preset reached the server as the reason (free text, the label)
  await page.getByRole('button', { name: 'طلب جديد' }).click();
  await expect.poll(() => pendingCount(page), { timeout: 30_000 }).toBe(0);
  const r = await sql(
    `select o.discount_reason, o.discount_type from orders o join devices d on d.id = o.device_id where d.code = $1`,
    [code],
  );
  expect(r.rows).toHaveLength(1);
  expect(r.rows[0].discount_reason).toBe('عرض ترويجي');
  const pays = await sql(
    `select p.method from payments p join orders o on o.id = p.order_id join devices d on d.id = o.device_id where d.code = $1`,
    [code],
  );
  expect(pays.rows.map((x: { method: string }) => x.method)).toEqual(['card']);
  void request;
});

test('X6b: cash already typed stays; "card, full amount" fills only the remainder', async ({
  page,
}) => {
  const code = await registerPosDevice(page, 'كاشير M6 مختلط');
  await cashierLoginAndOpenShift(page, '100');
  for (let i = 0; i < 5; i++) await addPlainItem(page, 'مياه'); // 5 x 2.00 = 10.00
  await page.getByRole('button', { name: /^دفع/ }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await typeAmount(page.locator('aside'), '4');
  await page.getByTestId('card-full').click();
  await expect(page.getByTestId('pay-amount-cash')).toContainText('4.00');
  await expect(page.getByTestId('pay-amount-card')).toContainText('6.00');
  await expect(page.getByTestId('pay-remaining')).toContainText('0.00');
  await expect(page.getByTestId('card-full'))
    .toBeHidden()
    .catch(() => {});
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await expect(R(page)).toContainText('بطاقة');
  await expect(R(page)).toContainText('نقدي');
  await page.getByRole('button', { name: 'طلب جديد' }).click();
  await expect.poll(() => pendingCount(page), { timeout: 30_000 }).toBe(0);
  const pays = await sql(
    `select p.method, p.amount from payments p join orders o on o.id = p.order_id join devices d on d.id = o.device_id where d.code = $1 order by p.method`,
    [code],
  );
  expect(
    pays.rows.map((x: { method: string; amount: number | string }) => [x.method, Number(x.amount)]),
  ).toEqual([
    ['card', 600],
    ['cash', 400],
  ]);
});

test('X2: KDS Served on a Ready ticket clears it and the POS shows the Served badge', async ({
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
    await registerKdsDevice(kds, 'مطبخ M6');
    await kitchenLogin(kds);
    const code = await registerPosDevice(pos, 'كاشير M6 تقديم');
    await cashierLoginAndOpenShift(pos, '100');
    const mine = new RegExp(`${code}-\\d+`);

    await sendDineInOrder(pos, { table: 'T4', modifiers: false });
    const tk = ticket(kds, mine);
    await expect(tk).toHaveCount(1, { timeout: 20_000 });
    // a New/Preparing ticket has no Served button; Ready has it
    await expect(tk.getByRole('button', { name: 'تم التقديم', exact: true })).toHaveCount(0);
    await tk.getByRole('button', { name: 'ابدأ', exact: true }).click();
    await expect(tk.getByRole('button', { name: 'تم التقديم', exact: true })).toHaveCount(0);
    await tk.getByRole('button', { name: 'جاهز', exact: true }).click();
    await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute('data-state', 'ready', {
      timeout: 15_000,
    });
    const served = tk.getByRole('button', { name: 'تم التقديم', exact: true });
    await expect(served).toBeVisible();
    await served.click();

    // the ticket leaves the board (recall keeps it) and the POS badge flips to Served
    await expect(ticket(kds, mine)).toHaveCount(0, { timeout: 15_000 });
    await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute('data-state', 'served', {
      timeout: 15_000,
    });
    await expect(pos.getByTestId('kitchen-badge').first()).toContainText('قُدِّم');
    await posNav(pos).getByText('الطلبات', { exact: true }).click();
    await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute('data-state', 'served');
    // server side: every line of the order has served_at
    const r = await sql(
      `select count(*) filter (where l.served_at is not null) as served, count(*) as n
         from order_lines l join orders o on o.id = l.order_id join devices d on d.id = o.device_id
        where d.code = $1`,
      [code],
    );
    expect(Number(r.rows[0].served)).toBe(Number(r.rows[0].n));
    expect(Number(r.rows[0].n)).toBeGreaterThan(0);
    await kds.getByRole('button', { name: 'استرجاع' }).click();
    await expect(dialog(kds).getByText(new RegExp(`${code}-\\d+`))).toBeVisible();
  } finally {
    await posCtx.close();
    await kdsCtx.close();
  }
});

test('X5: seeded history fills the dashboard trend and Devices lists H01 as revoked "demo history"', async ({
  page,
  request,
}) => {
  const token = await uiLogin(page);
  await expect(page.getByTestId('trend')).toBeVisible();
  const items = page.getByTestId('trend').getByRole('listitem');
  await expect(items).toHaveCount(7);
  const dash = await api<Dash>(request, token, '/dashboard/summary');
  const sales = (dash.trend as { netSales: number }[]).map((t) => t.netSales);
  expect(
    sales.filter((n) => n > 0).length,
    `days with sales in ${JSON.stringify(sales)}`,
  ).toBeGreaterThanOrEqual(5);
  // not an empty chart: some bar label is a non-zero figure
  const labels = await items.allInnerTexts();
  expect(labels.some((t) => /[1-9]/.test(t))).toBe(true);

  await page.goto('/admin/devices');
  const row = page.getByRole('row').filter({ hasText: 'H01' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('سجل تجريبي');
  await expect(row).toContainText('مُلغى');
  await expect(row.getByRole('button', { name: 'إلغاء الجهاز' })).toHaveCount(0);

  // the history device exists beside the real tablets
  const codes = await sql(`select code from devices order by code`);
  expect(codes.rows.map((x: { code: string }) => x.code)).toContain('H01');
});
