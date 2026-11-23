import { mkdirSync, rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  SELLER_VAT,
  addPlainItem,
  cashierLoginAndOpenShift,
  decodeQrFromPng,
  listInvoices,
  parseTlv,
  pendingCount,
  pressPin,
  CASHIER_NAME,
  CASHIER_PIN,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import { dialog, kitchenLogin, noRawKeys, registerKdsDevice, ticket } from './support/m3';
import {
  api,
  fmt,
  monthRange,
  noOverflow,
  uiLogin,
  type Dash,
  type Pnl,
  type TrialBalance,
  type VatReturn,
} from './support/m4';
import { R, approveWithManager, gaps, posNav, results, sendOrder, shot, step } from './support/m5';

/**
 * M5.1a: the PRD "client demo script" (steps 1-6) as ONE spec, in Arabic, as a presenter would.
 * pwa project: production build + real service worker. Each step records a GAP instead of aborting,
 * so a single run lists every problem; the test fails at the end if any step failed.
 * Not automatable: installing the PWA on a physical tablet (we only validate the manifest + offline boot).
 */
test.setTimeout(600_000);
test.use({ actionTimeout: 15_000, viewport: { width: 1280, height: 1100 } });

test('client demo script, steps 1-6', async ({ browser, baseURL, request }) => {
  rmSync('test-results/m5-demo', { recursive: true, force: true });
  mkdirSync('test-results/m5-demo', { recursive: true });
  const mk = async () =>
    await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 1100 } });
  const adminCtx = await mk();
  const kdsCtx = await mk();
  const posCtx = await mk();
  const admin = await adminCtx.newPage();
  const kds = await kdsCtx.newPage();
  const pos = await posCtx.newPage();
  await pos.addInitScript(() => {
    window.print = () => {};
  });
  await kds.addInitScript(() => {
    (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
  });

  let token = '';
  let code = '';
  const label = { v: /x^/ };
  const nav = (name: string) => admin.getByRole('navigation').getByText(name, { exact: true });

  // ───────────── Step 1: admin, branded AR back office, edit item, English ─────────────
  await step('1 admin back office + edit item + English', admin, async () => {
    token = await uiLogin(admin);
    await expect(admin.locator('html')).toHaveAttribute('dir', 'rtl');
    expect(await admin.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain(
      'Tajawal',
    );
    await shot(admin, 'admin-dashboard-ar');
    await nav('قائمة الطعام').click();
    await expect(admin.getByRole('heading', { name: 'قائمة الطعام' })).toBeVisible();
    await shot(admin, 'admin-menu-ar');
    await admin.getByRole('button', { name: 'تعديل: كبسة دجاج' }).click();
    const d = admin.getByRole('dialog');
    await d.getByLabel('السعر').fill('37.00');
    await shot(admin, 'admin-menu-edit-dialog-ar');
    await d.getByRole('button', { name: 'حفظ' }).click();
    await expect(admin.getByText('تم حفظ الصنف')).toBeVisible();
    await expect(admin.getByText('37.00').first()).toBeVisible();
    await noOverflow(admin);
    await admin.getByTestId('user-menu-trigger').click();
    await admin.getByTestId('user-menu').getByRole('menuitem').first().click();
    await expect(admin.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(admin.getByRole('heading', { name: 'Menu' })).toBeVisible();
    await expect(admin.getByText('37.00').first()).toBeVisible();
    await shot(admin, 'admin-menu-en');
    await admin.getByTestId('user-menu-trigger').click();
    await admin
      .getByTestId('user-menu')
      .getByRole('menuitem', { name: /العربية/ })
      .click();
    await expect(admin.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(admin.getByRole('heading', { name: 'قائمة الطعام' })).toBeVisible();
  });
  if (!token) token = await uiLogin(admin); // GAP fallback so later steps still run

  // ───────────── Step 2: cashier shift, dine-in order, modifiers, discount, KDS live ─────────────
  let cartTotal = '';
  await step(
    '2 cashier shift + dine-in order (modifiers, discount, manager PIN) -> KDS live',
    pos,
    async () => {
      await registerKdsDevice(kds, 'مطبخ العرض');
      await kitchenLogin(kds);
      await shot(kds, 'kds-empty-ar');
      code = await registerPosDevice(pos, 'كاشير العرض');
      label.v = new RegExp(`${code}-\\d+`);
      await expect(pos.getByRole('button', { name: CASHIER_NAME })).toBeVisible({
        timeout: 20_000,
      });
      await pos.evaluate(() => navigator.serviceWorker.ready);
      await pos.reload();
      await expect
        .poll(() => pos.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
        .toBe(true);
      await shot(pos, 'pos-pin-login-ar');
      await cashierLoginAndOpenShift(pos, '200');
      await shot(pos, 'pos-home-ar');

      await pos.getByRole('radio', { name: 'في المطعم' }).click();
      await pos.getByTestId('table-chip').click();
      await shot(pos, 'pos-table-picker-ar');
      await dialog(pos).getByRole('button', { name: /T1/ }).click();
      await pos.getByRole('button', { name: /^كبسة دجاج/ }).click();
      const sheet = dialog(pos);
      await sheet.getByRole('radio', { name: /^نص/ }).click();
      await sheet.getByRole('checkbox', { name: /^رز إضافي/ }).click();
      await sheet.getByRole('checkbox', { name: /^بدون بصل/ }).click();
      await shot(pos, 'pos-modifiers-ar');
      await sheet.getByRole('button', { name: 'إضافة للطلب' }).click();
      await addPlainItem(pos, 'مياه');
      await pos.getByRole('button', { name: 'إضافة خصم على الطلب' }).click();
      const dd = dialog(pos);
      await dd.getByRole('button', { name: '20%' }).click();
      await dd.getByLabel('السبب').fill('ضيف مميز');
      await dd.getByRole('button', { name: 'تطبيق' }).click();
      await expect(pos.getByTestId('totals')).toContainText('الخصم');
      cartTotal = (await pos.getByTestId('total').innerText()).match(/\d+\.\d{2}/)![0];
      await shot(pos, 'pos-cart-discount-ar');
      await pos.getByRole('button', { name: 'إرسال للمطبخ' }).click();
      await shot(pos, 'pos-manager-pin-ar');
      await approveWithManager(pos);
      await expect(pos.getByText('تم الإرسال إلى المطبخ')).toBeVisible();
      await expect(ticket(kds, label.v).first()).toBeVisible({ timeout: 20_000 });
      await expect(ticket(kds, label.v).filter({ hasText: 'رز إضافي' })).toHaveCount(1);
      await shot(kds, 'kds-new-ticket-ar');
    },
  );

  // ───────────── Step 3: bump, POS sees ready, split pay, receipt + ZATCA QR ─────────────
  await step(
    '3 kitchen bump -> POS ready -> split pay -> receipt QR (ZATCA TLV)',
    pos,
    async () => {
      // two tickets (kitchen + bar station): the POS badge shows the least advanced one
      const tks = [
        ticket(kds, label.v).filter({ hasText: 'كبسة' }),
        ticket(kds, label.v).filter({ hasText: 'مياه' }),
      ];
      for (const tk of tks) await tk.getByRole('button', { name: 'ابدأ', exact: true }).click();
      await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute(
        'data-state',
        'preparing',
        { timeout: 15_000 },
      );
      await shot(kds, 'kds-preparing-ar');
      for (const tk of tks) await tk.getByRole('button', { name: 'جاهز', exact: true }).click();
      await expect(pos.getByTestId('kitchen-badge').first()).toHaveAttribute(
        'data-state',
        'ready',
        { timeout: 15_000 },
      );
      await shot(pos, 'pos-order-ready-ar');

      await pos.getByRole('button', { name: /^دفع/ }).click();
      await expect(pos).toHaveURL(/\/pos\/pay\//);
      await expect(pos.getByTestId('pay-due')).toContainText(cartTotal);
      await typeAmount(pos.locator('aside'), '50');
      await pos.getByRole('button', { name: 'إضافة بطاقة' }).click();
      await expect(pos.getByTestId('pay-remaining')).toContainText('0.00');
      await shot(pos, 'pos-split-payment-ar');
      await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
      await expect(pos).toHaveURL(/\/pos\/receipt\//);
      const receipt = R(pos);
      await expect(receipt).toContainText(`${code}-000001`);
      await expect(R(pos, 'receipt-title')).toContainText('فاتورة ضريبية مبسطة');
      await expect(receipt).toContainText(SELLER_VAT);
      await shot(pos, 'pos-receipt-qr-ar');
      const payloads = decodeQrFromPng(await receipt.screenshot());
      expect(payloads, 'zbar found one QR').toHaveLength(1);
      const tlv = parseTlv(payloads[0]!);
      expect(Object.keys(tlv).map(Number)).toEqual([1, 2, 3, 4, 5]);
      expect(tlv[2]).toBe(SELLER_VAT);
      expect(tlv[4]).toBe(cartTotal);
      // after sync, the server invoice must match the QR
      await pos.getByRole('button', { name: 'طلب جديد' }).click();
      await expect.poll(() => pendingCount(pos), { timeout: 30_000 }).toBe(0);
      const [inv] = await listInvoices(request, token, code);
      expect(inv, 'invoice 1 on the server').toBeTruthy();
      expect(payloads[0]).toBe(inv!.qrBase64);
      expect(tlv[3]).toBe(inv!.issuedAt);
      expect(tlv[5]).toBe((inv!.vatTotal / 100).toFixed(2));
      // the paid dine-in ticket leaves the KDS
      await expect(ticket(kds, label.v)).toHaveCount(0, { timeout: 30_000 });
    },
  );

  // ───────────── Step 4: offline orders, badge + counter, back online ─────────────
  const range = { from: '', to: '' };
  let dashBefore: Dash | undefined;
  let vatBefore: VatReturn | undefined;
  let offlineTotal = 0; // halalas of the 3 offline invoices
  await step(
    '4 offline: 3 orders + receipts, badge/pending, sync, KDS + reports update',
    pos,
    async () => {
      Object.assign(range, await monthRange(request, token));
      dashBefore = await api<Dash>(request, token, '/dashboard/summary');
      vatBefore = await api<VatReturn>(
        request,
        token,
        `/reports/vat-return?from=${range.from}&to=${range.to}`,
      );

      await posCtx.setOffline(true);
      await expect(pos.getByTestId('sync-pill')).toContainText('غير متصل');
      await shot(pos, 'pos-offline-badge-ar');
      // order A: dine-in T2, sent to the kitchen offline, then paid
      await posNav(pos).getByText('البيع', { exact: true }).click();
      await sendOrder(pos, { table: 'T2', kabsa: false, waters: 1 });
      await pos.getByRole('button', { name: /^دفع/ }).click();
      await typeAmount(pos.locator('aside'), '100');
      await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
      await expect(pos).toHaveURL(/\/pos\/receipt\//);
      await expect(R(pos)).toContainText(`${code}-000002`);
      await expect(R(pos, 'receipt-qr')).toBeVisible();
      await shot(pos, 'pos-offline-receipt-ar');
      await pos.getByRole('button', { name: 'طلب جديد' }).click();
      // orders B and C: takeaway, cash
      for (const [qty, n] of [
        [2, 3],
        [3, 4],
      ] as const) {
        await posNav(pos).getByText('البيع', { exact: true }).click();
        for (let i = 0; i < qty; i++) await addPlainItem(pos, 'مياه');
        await pos.getByRole('button', { name: /^دفع/ }).click();
        await typeAmount(pos.locator('aside'), '100');
        await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
        await expect(pos).toHaveURL(/\/pos\/receipt\//);
        await expect(R(pos)).toContainText(`${code}-00000${n}`);
        await expect(R(pos, 'receipt-qr')).toBeVisible();
        await pos.getByRole('button', { name: 'طلب جديد' }).click();
      }
      expect(await pendingCount(pos)).toBeGreaterThanOrEqual(3);
      await expect(pos.getByTestId('sync-pill')).toContainText('بانتظار');
      await shot(pos, 'pos-offline-pending-ar');
      expect(await listInvoices(request, token, code)).toHaveLength(1);

      await posCtx.setOffline(false);
      await expect.poll(() => pendingCount(pos), { timeout: 60_000 }).toBe(0);
      await shot(pos, 'pos-synced-ar');
      await pos.waitForTimeout(5_000);
      const invs = await listInvoices(request, token, code);
      expect(invs.map((i) => i.counter)).toEqual([1, 2, 3, 4]);
      expect(invs.every((i) => i.chainOk)).toBe(true);
      offlineTotal = invs.slice(1).reduce((s, i) => s + i.total, 0);
      // the KDS shows the order that was sent offline? (it was paid, so it may already be cleared: look at Recall)
      await expect
        .poll(
          async () =>
            (await ticket(kds, label.v).count()) +
            (await kds.getByRole('button', { name: 'استرجاع' }).count()),
          { timeout: 20_000 },
        )
        .toBeGreaterThan(0);
      await shot(kds, 'kds-after-sync-ar');
      const dash = await api<Dash>(request, token, '/dashboard/summary');
      expect(dash.today.orders - dashBefore.today.orders).toBe(3);
      const vat = await api<VatReturn>(
        request,
        token,
        `/reports/vat-return?from=${range.from}&to=${range.to}`,
      );
      expect(vat.sales.count - vatBefore.sales.count).toBe(3);
    },
  );

  // GAP probe: does the KDS see an order that was sent while offline and is still unpaid?
  await step('4b offline-sent unpaid order appears on KDS after sync', pos, async () => {
    await posCtx.setOffline(true);
    await posNav(pos).getByText('البيع', { exact: true }).click();
    await sendOrder(pos, { table: 'T3', kabsa: false, waters: 1 });
    await posCtx.setOffline(false);
    await expect.poll(() => pendingCount(pos), { timeout: 60_000 }).toBe(0);
    await expect(ticket(kds, label.v).filter({ hasText: 'T3' })).toHaveCount(1, {
      timeout: 30_000,
    });
    console.log('KDS tickets:', JSON.stringify(await ticket(kds, label.v).allInnerTexts()));
    await shot(kds, 'kds-offline-sent-ar');
    // pay it (cash 100) so the shift can close
    await pos.getByRole('button', { name: /^دفع/ }).click();
    await typeAmount(pos.locator('aside'), '100');
    await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
    await expect(pos).toHaveURL(/\/pos\/receipt\//);
    await pos.getByRole('button', { name: 'طلب جديد' }).click();
    await expect.poll(() => pendingCount(pos), { timeout: 30_000 }).toBe(0);
  });

  // ───────────── Step 5: close shift (blind), Z report, owner reports ─────────────
  await step('5a close shift blind count + Z report', pos, async () => {
    const invs = await listInvoices(request, token, code);
    const cashSales = 5000 + invs.slice(1).reduce((s, i) => s + i.total, 0); // order 1 cash 50.00, rest all cash
    const expected = 20000 + cashSales;
    await posNav(pos).getByText('الوردية').click();
    await shot(pos, 'pos-shift-ar');
    await pos.getByRole('button', { name: 'إغلاق الوردية' }).click();
    await expect(pos.locator('body')).not.toContainText('النقد المتوقع');
    await typeAmount(pos.locator('section'), fmt(expected));
    await shot(pos, 'pos-close-blind-ar');
    await pos.getByRole('button', { name: 'إظهار النتيجة' }).click();
    await expect(pos.getByTestId('variance')).toHaveAttribute('data-variance', '0');
    await shot(pos, 'pos-close-reveal-ar');
    await pos.getByRole('button', { name: 'إغلاق الوردية' }).click();
    if (await dialog(pos).isVisible()) await approveWithManager(pos);
    await expect(pos).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
    await expect(pos.getByTestId('report-preview')).toContainText('تقرير Z');
    await noRawKeys(pos);
    await shot(pos, 'pos-z-report-ar');
    void offlineTotal;
  });

  await step('5b owner: dashboard, VAT, trial balance, P&L', admin, async () => {
    const q = `from=${range.from}&to=${range.to}`;
    const dash = await api<Dash>(request, token, '/dashboard/summary');
    const vat = await api<VatReturn>(request, token, `/reports/vat-return?${q}`);
    const tb = await api<TrialBalance>(request, token, `/reports/trial-balance?${q}`);
    const pl = await api<Pnl>(request, token, `/reports/profit-loss?${q}`);
    expect(tb.balanced).toBe(true);
    await admin.goto('/admin');
    await expect(admin.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(admin.getByText('صافي مبيعات اليوم').locator('..')).toContainText(
      fmt(dash.today.netSales),
    );
    await shot(admin, 'owner-dashboard-ar');
    await nav('التقارير').click();
    await shot(admin, 'owner-reports-index-ar');
    await admin.getByRole('link', { name: /إقرار ضريبة القيمة المضافة/ }).click();
    await expect(admin.getByRole('row').filter({ hasText: 'صافي ضريبة المخرجات' })).toContainText(
      fmt(vat.outputVat.vat),
    );
    await shot(admin, 'owner-vat-ar');
    await nav('التقارير').click();
    await admin.getByRole('link', { name: /ميزان المراجعة/ }).click();
    await expect(admin.locator('#root').getByTestId('balance-banner')).toContainText('متوازن');
    await expect(admin.locator('#root').getByTestId('balance-banner')).not.toContainText(
      'غير متوازن',
    );
    await shot(admin, 'owner-trial-balance-ar');
    await nav('التقارير').click();
    await admin.getByRole('link', { name: /الأرباح والخسائر/ }).click();
    await expect(admin.getByRole('row').filter({ hasText: 'صافي الإيرادات' })).toContainText(
      fmt(pl.netRevenue),
    );
    await shot(admin, 'owner-pnl-ar');
    await noRawKeys(admin);
    await admin.getByTestId('user-menu-trigger').click();
    await admin.getByTestId('user-menu').getByRole('menuitem').first().click();
    await shot(admin, 'owner-pnl-en');
    await admin.getByTestId('user-menu-trigger').click();
    await admin
      .getByTestId('user-menu')
      .getByRole('menuitem', { name: /العربية/ })
      .click();
  });

  // ───────────── Step 6: PWA manifest + offline boot ─────────────
  await step('6 PWA: manifest valid + app boots offline after reload', pos, async () => {
    // X1: the cashier's PIN session survives reloads now, so lock the screen to reach /pin
    await pos.getByRole('button', { name: 'فتح وردية جديدة' }).click();
    await pos.getByRole('button', { name: 'قفل' }).click();
    await expect(pos).toHaveURL(/\/pin/);
    const href = await pos.locator('link[rel="manifest"]').getAttribute('href');
    expect(href, 'manifest link in index.html').toBeTruthy();
    const mres = await request.get(new URL(href!, baseURL!).toString());
    expect(mres.ok()).toBe(true);
    const m = (await mres.json()) as {
      name?: string;
      short_name?: string;
      start_url?: string;
      display?: string;
      icons?: { src: string; sizes: string; type: string; purpose?: string }[];
      theme_color?: string;
      background_color?: string;
    };
    expect(m.name).toBeTruthy();
    expect(m.short_name).toBeTruthy();
    expect(m.start_url).toBeTruthy();
    expect(['standalone', 'fullscreen', 'minimal-ui']).toContain(m.display);
    expect(m.icons!.some((i) => i.sizes === '192x192')).toBe(true);
    expect(m.icons!.some((i) => i.sizes === '512x512')).toBe(true);
    for (const i of m.icons!) {
      const r = await request.get(new URL(i.src, baseURL!).toString());
      expect(r.ok(), `icon ${i.src}`).toBe(true);
      expect(r.headers()['content-type']).toContain('image/png');
    }
    await expect(pos.locator('meta[name="theme-color"]')).toHaveCount(1);
    expect(await pos.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    await posCtx.setOffline(true);
    await pos.reload();
    await expect(pos.locator('html')).toHaveAttribute('dir', 'rtl');
    const tile = pos.getByRole('button', { name: CASHIER_NAME });
    await expect(tile).toBeVisible({ timeout: 20_000 });
    expect(await pos.evaluate(() => document.fonts.check('16px Tajawal'))).toBe(true);
    await shot(pos, 'pwa-offline-boot-ar');
    await tile.click();
    await pressPin(pos, CASHIER_PIN);
    await expect(pos).toHaveURL(/\/pos/);
    await posCtx.setOffline(false);
    // GAP note: installing on a physical tablet cannot be automated.
  });

  await adminCtx.close();
  await kdsCtx.close();
  await posCtx.close();
  console.log('STEP RESULTS', JSON.stringify(results, null, 1));
  expect(gaps, `demo gaps:\n${gaps.map((g) => `- ${g.step}: ${g.error}`).join('\n')}`).toEqual([]);
});
