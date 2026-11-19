import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  API,
  CASHIER_NAME,
  MANAGER_NAME,
  MANAGER_PIN,
  SELLER_VAT,
  adminTokenOf,
  addPlainItem,
  cashierLoginAndOpenShift,
  decodeQrFromPng,
  listInvoices,
  parseTlv,
  pendingCount,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';

/**
 * Demo acceptance steps 2-3: cashier shift, dine-in order with modifiers and a discount over the
 * threshold (manager PIN), split payment, receipt with a scannable ZATCA QR, cash change, refund.
 */

test.use({ viewport: { width: 1280, height: 1800 }, actionTimeout: 15_000 });
test.setTimeout(180_000);

/** The first amount after a label inside a receipt block, e.g. 'الإجمالي شامل الضريبة'. */
async function receiptAmount(page: Page, label: string): Promise<string> {
  const text = await R(page).innerText();
  const m = new RegExp(`${label}[\\s\\S]*?(-?\\d+\\.\\d{2})`).exec(text);
  expect(m, `"${label}" amount in receipt:\n${text}`).toBeTruthy();
  return m![1]!;
}

/** The on-screen receipt (the 80 mm print portal renders a second hidden copy with the same ids). */
const R = (page: Page, id = 'receipt') => page.getByTestId('receipt-preview').getByTestId(id);

const dialog = (page: Page) => page.getByRole('dialog');

async function approveWithManager(page: Page) {
  const d = dialog(page);
  await expect(d.getByRole('button', { name: new RegExp(MANAGER_NAME) })).toBeVisible();
  await d.getByRole('button', { name: new RegExp(MANAGER_NAME) }).click();
  await pressPin(page, MANAGER_PIN, d);
}

async function itemPrice(
  request: APIRequestContext,
  token: string,
  nameAr: string,
): Promise<number> {
  const r = await request.get(`${API}/items`, { headers: { Authorization: `Bearer ${token}` } });
  const body = (await r.json()) as unknown;
  const list = (Array.isArray(body) ? body : (body as { items: unknown[] }).items) as {
    nameAr: string;
    price: number;
  }[];
  const it = list.find((i) => i.nameAr === nameAr);
  expect(it, `item ${nameAr} in GET /items`).toBeTruthy();
  return it!.price;
}

async function noOverflow(page: Page, shot?: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  if (shot) await page.screenshot({ path: `test-results/${shot}.png` });
}

async function waitSynced(page: Page) {
  // The receipt page has no POS shell (no sync pill): leave it through "new order".
  if (/\/pos\/receipt\//.test(page.url()))
    await page.getByRole('button', { name: 'طلب جديد' }).click();
  await expect.poll(() => pendingCount(page), { timeout: 30_000 }).toBe(0);
}

test('shift, dine-in order with modifiers + discount, split pay, QR, change, refund', async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __prints: number };
    w.__prints = 0;
    window.print = () => {
      w.__prints++;
    };
  });
  const code = await registerPosDevice(page, 'كاشير M2');
  await cashierLoginAndOpenShift(page, '200');
  await expect(page.getByText(CASHIER_NAME).first()).toBeVisible();

  // ── dine-in order on table T1 ──
  await page.getByRole('radio', { name: 'في المطعم' }).click();
  await page.getByTestId('table-chip').click();
  await dialog(page).getByRole('button', { name: /T1/ }).click();
  await expect(page.getByTestId('table-chip')).toContainText('T1');

  // modifiers: portion (Half +18.00), extras (Extra Rice +8.00), without (No Onion)
  await page.getByRole('button', { name: /^كبسة دجاج/ }).click();
  const sheet = dialog(page);
  await sheet.getByRole('radio', { name: /^نص/ }).click();
  await sheet.getByRole('checkbox', { name: /^رز إضافي/ }).click();
  await sheet.getByRole('checkbox', { name: /^بدون بصل/ }).click();
  await sheet.getByRole('button', { name: 'إضافة للطلب' }).click();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  const line = page.getByTestId('cart-line').first();
  await expect(line).toContainText('نص');
  await expect(line).toContainText('رز إضافي');
  await expect(line).toContainText('بدون بصل');
  await addPlainItem(page, 'مياه');
  await addPlainItem(page, 'مياه'); // bumps qty to 2
  await expect(page.getByTestId('cart-line')).toHaveCount(2);

  // order discount 20 % (> the 10 % threshold)
  await page.getByRole('button', { name: 'إضافة خصم على الطلب' }).click();
  const dd = dialog(page);
  await dd.getByRole('button', { name: '20%' }).click();
  await dd.getByLabel('السبب').fill('ضيف مميز');
  await dd.getByRole('button', { name: 'تطبيق' }).click();
  await expect(page.getByTestId('totals')).toContainText('الخصم');
  // independent expectation (plain integer math, no shared code): per-line VAT, half-up
  const kabsaPrice = await itemPrice(request, adminTokenOf(page), 'كبسة دجاج');
  const waterPrice = await itemPrice(request, adminTokenOf(page), 'مياه');
  const lineGross = [kabsaPrice + 1800 + 800, waterPrice * 2];
  const base = lineGross[0]! + lineGross[1]!;
  const disc = Math.round(base * 0.2);
  const shares = [Math.floor((disc * lineGross[0]!) / base), 0];
  shares[1] = disc - shares[0]!;
  const lineTotals = lineGross.map((g, i) => g - shares[i]!);
  const expectedVat = lineTotals.reduce(
    (v, t) => v + Math.floor((t * 15 * 2 + 115) / (2 * 115)),
    0,
  );
  const expectedTotal = base - disc;
  const cartTotal = (await page.getByTestId('total').innerText()).match(/\d+\.\d{2}/)![0];

  expect(cartTotal).toBe((expectedTotal / 100).toFixed(2));

  // send to kitchen: the discount is over the threshold, so the manager PIN dialog appears
  await page.getByRole('button', { name: 'إرسال للمطبخ' }).click();
  await approveWithManager(page);
  await expect(page.getByText('تم الإرسال إلى المطبخ')).toBeVisible();
  await expect(page).toHaveURL(/\/pos\/order\//);
  await expect(page.getByText('أُرسل للمطبخ').first()).toBeVisible();

  // ── split payment: cash 50.00 + card for the rest ──
  await page.getByRole('button', { name: 'دفع', exact: true }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await expect(page.getByTestId('pay-due')).toContainText(cartTotal);
  await typeAmount(page.locator('aside'), '50');
  await expect(page.getByTestId('pay-amount-cash')).toContainText('50');
  await page.getByRole('button', { name: 'إضافة بطاقة' }).click();
  const cardDue = (Number(cartTotal) - 50).toFixed(2);
  await expect(page.getByTestId('pay-amount-card')).toContainText(cardDue);
  await expect(page.getByTestId('pay-remaining')).toContainText('0.00');
  await noOverflow(page, 'm2-pay-split-ar');
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();

  // ── receipt ──
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  const receipt = R(page);
  await expect(R(page, 'receipt-title')).toContainText('فاتورة ضريبية مبسطة');
  await expect(receipt).toContainText(`${code}-000001`);
  await expect(receipt).toContainText(SELLER_VAT);
  expect(await receiptAmount(page, 'الإجمالي شامل الضريبة')).toBe(cartTotal);
  await expect(R(page, 'receipt-payments')).toContainText('50.00');
  await expect(R(page, 'receipt-payments')).toContainText(cardDue);
  await expect(R(page, 'receipt-lines')).toContainText('رز إضافي');
  const vatOnReceipt = await receiptAmount(page, 'ضريبة القيمة المضافة');
  // autoprint is on by default: the print dialog was requested exactly once
  await expect
    .poll(() => page.evaluate(() => (window as never as { __prints: number }).__prints))
    .toBe(1);

  // ── decode the QR from a screenshot of the receipt (system libzbar) ──
  await noOverflow(page, 'm2-receipt-ar');
  const shot = await receipt.screenshot();
  const payloads = decodeQrFromPng(shot);
  expect(payloads, 'zbar found a QR in the receipt screenshot').toHaveLength(1);
  const tlv = parseTlv(payloads[0]!);

  // ── the same numbers as the server, once synced ──
  await waitSynced(page);
  const token = adminTokenOf(page);
  const auth = { Authorization: `Bearer ${token}` };
  const invs = await listInvoices(request, token, code);
  expect(invs.map((i) => i.counter)).toEqual([1]);
  const inv1 = invs[0]!;
  expect(inv1.invoiceNumber).toBe(`${code}-000001`);
  const detail = (await (
    await request.get(`${API}/invoices/${inv1.id}`, { headers: auth })
  ).json()) as {
    invoice: { total: number; vatTotal: number; chainOk: boolean };
    payments: { method: string; amount: number }[];
  };
  expect((detail.invoice.total / 100).toFixed(2)).toBe(cartTotal);
  expect(detail.invoice.vatTotal).toBe(expectedVat);
  expect((detail.invoice.vatTotal / 100).toFixed(2)).toBe(vatOnReceipt);
  expect(detail.invoice.chainOk).toBe(true);
  expect(detail.payments.map((p) => [p.method, p.amount]).sort()).toEqual(
    [
      ['card', Math.round(Number(cardDue) * 100)],
      ['cash', 5000],
    ].sort(),
  );
  // QR TLV tags 1-5
  expect(Object.keys(tlv).map(Number)).toEqual([1, 2, 3, 4, 5]);
  expect(tlv[1]).toBe(inv1.sellerName);
  expect(tlv[1]!.length).toBeGreaterThan(0);
  expect(tlv[2]).toBe(SELLER_VAT);
  expect(tlv[3]).toBe(inv1.issuedAt);
  expect(tlv[4]).toBe((detail.invoice.total / 100).toFixed(2));
  expect(tlv[5]).toBe((detail.invoice.vatTotal / 100).toFixed(2));
  expect(payloads[0]).toBe(inv1.qrBase64);
  console.log('QR TLV:', JSON.stringify(tlv));

  // ── second order: takeaway paid in cash with change ──
  await page
    .getByRole('navigation', { name: 'أقسام نقطة البيع' })
    .getByText('البيع', { exact: true })
    .click();
  await expect(page.getByRole('radio', { name: 'سفري' })).toHaveAttribute('aria-checked', 'true');
  for (let i = 0; i < 3; i++) await addPlainItem(page, 'مياه');
  await page.getByRole('button', { name: 'دفع', exact: true }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  const due2 = (await page.getByTestId('pay-due').innerText()).match(/\d+\.\d{2}/)![0];
  await typeAmount(page.locator('aside'), '100');
  const change = (100 - Number(due2)).toFixed(2);
  await expect(page.getByTestId('pay-change')).toContainText(change);
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await expect(R(page)).toContainText(`${code}-000002`);
  const pays = R(page, 'receipt-payments');
  await expect(pays).toContainText('الباقي');
  await expect(pays).toContainText('Change');
  expect(await receiptAmount(page, 'الباقي')).toBe(change);
  await expect(pays).toContainText('100.00'); // tendered

  // ── refund order 1 from /pos/sales with the manager PIN ──
  await page.getByRole('button', { name: 'طلب جديد' }).click();
  await page.getByRole('navigation', { name: 'أقسام نقطة البيع' }).getByText('المبيعات').click();
  await expect(page).toHaveURL(/\/pos\/sales/);
  const row = page.getByTestId('sale-row').filter({ hasText: `${code}-000001` });
  await expect(row).toHaveCount(1);
  await noOverflow(page, 'm2-sales-ar');
  await row.getByRole('button', { name: 'استرداد' }).click();
  await dialog(page).getByLabel('سبب الاسترداد').fill('طلب العميل');
  await dialog(page).getByRole('button', { name: 'متابعة لاعتماد المدير' }).click();
  await approveWithManager(page);
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await expect(R(page, 'receipt-title')).toContainText('إشعار دائن');
  await expect(R(page, 'receipt-original')).toHaveText(`${code}-000001`);
  await expect(R(page)).toContainText(`${code}-000003`);
  await noOverflow(page, 'm2-credit-note-ar');

  // ── server state: counters continue, order refunded, chain intact ──
  await waitSynced(page);
  const all = await listInvoices(request, token, code);
  expect(all.map((i) => [i.counter, i.type])).toEqual([
    [1, 'simplified'],
    [2, 'simplified'],
    [3, 'credit_note'],
  ]);
  expect(all.every((i) => i.chainOk)).toBe(true);
  expect(all[2]!.originalInvoiceId).toBe(all[0]!.id);
  expect(all[1]!.previousHash).toBe(all[0]!.hash);
  expect(all[2]!.previousHash).toBe(all[1]!.hash);
  const order = (await (
    await request.get(`${API}/orders/${all[0]!.orderId}`, { headers: auth })
  ).json()) as { order: { status: string } };
  expect(order.order.status).toBe('refunded');

  // ── RTL smoke on the sell screen (category rail at the start = right, cart at the end = left), then English ──
  await page
    .getByRole('navigation', { name: 'أقسام نقطة البيع' })
    .getByText('البيع', { exact: true })
    .click();
  await expect(page.getByRole('radio', { name: 'سفري' })).toBeVisible();
  await addPlainItem(page, 'مياه');
  const width = page.viewportSize()!.width;
  const railAr = (await page.getByRole('navigation', { name: 'التصنيفات' }).boundingBox())!;
  const cartAr = (await page.getByRole('complementary', { name: 'الطلب' }).boundingBox())!;
  expect(railAr.x).toBeGreaterThan(width / 2);
  expect(cartAr.x + cartAr.width).toBeLessThan(width / 2 + 1);
  await noOverflow(page, 'm2-sell-ar');
  await page.getByRole('button', { name: 'اللغة' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  const railEn = (await page.getByRole('navigation', { name: 'Categories' }).boundingBox())!;
  const cartEn = (await page.getByRole('complementary', { name: 'Order' }).boundingBox())!;
  expect(railEn.x).toBeLessThan(width / 2);
  expect(cartEn.x).toBeGreaterThan(width / 2);
  await noOverflow(page, 'm2-sell-en');
  // the receipt stays Arabic/RTL whatever the UI language (it is a legal document)
  await page.getByRole('link', { name: 'Sales' }).click();
  await page.getByTestId('sale-row').first().getByRole('button', { name: 'Receipt' }).click();
  await expect(R(page)).toHaveAttribute('dir', 'rtl');
  await noOverflow(page, 'm2-receipt-en-ui');
});
