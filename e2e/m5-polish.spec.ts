import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { typeAmount } from './support/m2';
import { dialog } from './support/m3';
import { approveWithManager, polishShot, payWaters, posNav, posReady } from './support/m5';

/**
 * M5.1b polish on the POS (ARCHITECTURE §14.7): toasts follow the language, item placeholder,
 * 8-line cart at 1280x800, edit options in place, /pos/orders Active/Paid/Closed tabs.
 * One registered device + shift shared by the serial tests below.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000 });

let ctx: BrowserContext;
let page: Page;
let code = '';

test.beforeAll(async ({ browser, baseURL }) => {
  ctx = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
  page = await ctx.newPage();
  await page.addInitScript(() => {
    window.print = () => {};
  });
  code = await posReady(page, 'كاشير التلميع');
});
test.afterAll(async () => {
  await ctx.close();
});

const sell = () => posNav(page).getByText('البيع', { exact: true }).click();

test('toast text follows the language toggle while it is on screen', async () => {
  await page.getByRole('button', { name: /^مياه/ }).first().click();
  await page.getByRole('button', { name: 'تعليق' }).click();
  await expect(page.getByText('تم تعليق الطلب')).toBeVisible();
  await page.getByRole('button', { name: 'اللغة' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByText('Order put on hold')).toBeVisible();
  await expect(page.getByText('تم تعليق الطلب')).toHaveCount(0);
  await page.getByRole('button', { name: 'Language' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('an item without an image shows the placeholder tile', async () => {
  await sell();
  const water = page.getByRole('button', { name: /^مياه/ }).first();
  await expect(water.getByTestId('image-placeholder')).toBeVisible();
  await expect(water.locator('img')).toHaveCount(0);
  // an item that has a photo shows an <img> and no placeholder
  const kabsa = page.getByRole('button', { name: /^كبسة دجاج/ }).first();
  await expect(kabsa.locator('img')).toHaveCount(1);
  await expect(kabsa.getByTestId('image-placeholder')).toHaveCount(0);
});

test('8-line takeaway cart at 1280x800: >= 6 lines visible, no page scroll', async () => {
  await sell();
  const tiles = page.getByRole('region', { name: 'أصناف القائمة' }).getByRole('button');
  const n = await tiles.count();
  expect(n).toBeGreaterThanOrEqual(8);
  for (let i = 0; i < 8; i++) {
    await tiles.nth(i).click();
    const d = page.getByRole('dialog');
    if (
      await d.waitFor({ timeout: 1500 }).then(
        () => true,
        () => false,
      )
    ) {
      const box = d.getByRole('checkbox').first();
      if (await box.count()) await box.click();
      const add = d.getByRole('button', { name: 'إضافة للطلب' });
      if (await add.isDisabled()) {
        for (const r of await d.getByRole('radio').all()) {
          if ((await r.getAttribute('aria-checked')) !== 'true') await r.click();
          if (await add.isEnabled()) break;
        }
      }
      await add.click();
    }
  }
  const lines = page.getByTestId('cart-line');
  await expect(lines).toHaveCount(8);
  await expect(page.getByTestId('total')).toBeVisible();
  const list = (await page.getByRole('list', { name: 'بنود الطلب' }).boundingBox())!;
  let visible = 0;
  for (const l of await lines.all()) {
    const b = (await l.boundingBox())!;
    if (b.y >= list.y - 1 && b.y + b.height <= list.y + list.height + 1) visible++;
  }
  expect(
    visible,
    `fully visible lines of 8 (list ${Math.round(list.height)}px)`,
  ).toBeGreaterThanOrEqual(6);
  // the page itself never scrolls and the primary actions stay on screen
  const scroll = await page.evaluate(() => ({
    sh: document.documentElement.scrollHeight,
    ih: window.innerHeight,
  }));
  expect(scroll.sh).toBeLessThanOrEqual(scroll.ih);
  for (const name of [/^دفع/, 'إرسال للمطبخ', 'تعليق']) {
    const b = (await page
      .getByRole('button', typeof name === 'string' ? { name, exact: true } : { name })
      .boundingBox())!;
    expect(b.y + b.height, `${String(name)} inside the viewport`).toBeLessThanOrEqual(800);
    expect(b.height, `${String(name)} touch target`).toBeGreaterThanOrEqual(44);
  }
  await polishShot(page, 'pos-sell-cart-8-lines-1280x800');
  // clear the cart
  await page.getByRole('button', { name: 'إلغاء الطلب' }).click();
  await dialog(page).getByRole('button', { name: 'مسح' }).click();
  await expect(lines).toHaveCount(0);
});

test('edit an unsent line options in place; a sent line is not editable', async () => {
  await sell();
  await page.getByRole('button', { name: /^كبسة دجاج/ }).click();
  const sheet = dialog(page);
  await sheet.getByRole('radio', { name: /^نص/ }).click();
  await sheet.getByRole('checkbox', { name: /^رز إضافي/ }).click();
  await sheet.getByRole('button', { name: 'إضافة للطلب' }).click();
  const line = page.getByTestId('cart-line').first();
  await expect(line).toContainText('رز إضافي');
  const totalBefore = await page.getByTestId('total').innerText();
  await page.getByRole('button', { name: /^خيارات البند: كبسة دجاج/ }).click();
  await dialog(page).getByRole('button', { name: 'تعديل الخيارات' }).click();
  const edit = dialog(page);
  // the current selection is preselected
  await expect(edit.getByRole('radio', { name: /^نص/ })).toBeChecked();
  await expect(edit.getByRole('checkbox', { name: /^رز إضافي/ })).toBeChecked();
  await edit.getByRole('checkbox', { name: /^بدون بصل/ }).click();
  await edit.getByRole('button', { name: 'حفظ الخيارات' }).click();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await expect(line).toContainText('رز إضافي');
  await expect(line).toContainText('بدون بصل');
  expect(await page.getByTestId('total').innerText()).toBe(totalBefore); // "without" is free
  // drop the extra: the price goes down by the extra's delta
  await page.getByRole('button', { name: /^خيارات البند: كبسة دجاج/ }).click();
  await dialog(page).getByRole('button', { name: 'تعديل الخيارات' }).click();
  await dialog(page)
    .getByRole('checkbox', { name: /^رز إضافي/ })
    .click();
  await dialog(page).getByRole('button', { name: 'حفظ الخيارات' }).click();
  await expect(line).not.toContainText('رز إضافي');
  await expect(line).toContainText('بدون بصل');
  expect(await page.getByTestId('total').innerText()).not.toBe(totalBefore);

  // dine-in, send to the kitchen: the sent line loses "edit options"
  await page.getByRole('radio', { name: 'في المطعم' }).click();
  await page.getByTestId('table-chip').click();
  await dialog(page).getByRole('button', { name: /T4/ }).click();
  await page.getByRole('button', { name: 'إرسال للمطبخ' }).click();
  await expect(page).toHaveURL(/\/pos\/order\//);
  await page.getByRole('button', { name: /^كبسة دجاج/ }).click();
  await dialog(page).getByRole('button', { name: 'إضافة للطلب' }).click();
  const lines = page.getByTestId('cart-line');
  await expect(lines).toHaveCount(2);
  await page
    .getByRole('button', { name: /^خيارات البند: كبسة دجاج/ })
    .first()
    .click();
  await expect(dialog(page).getByRole('button', { name: 'إزالة' })).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'تعديل الخيارات' })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: 'ملاحظة' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: /^خيارات البند: كبسة دجاج/ })
    .last()
    .click();
  await expect(dialog(page).getByRole('button', { name: 'تعديل الخيارات' })).toBeVisible();
  await page.keyboard.press('Escape');
  // pay it so the later tab counts are exact
  await page.getByRole('button', { name: /^دفع/ }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await typeAmount(page.locator('aside'), '500');
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await page.getByRole('button', { name: 'طلب جديد' }).click();
});

test('/pos/orders tabs: Active, Paid, Closed (cancelled + refunded) for this shift', async () => {
  // state so far: 1 held order (toast test, still active), 1 paid (edit-options order)
  await sell();
  await payWaters(page, 1); // paid #2
  // paid #3, then refunded -> Closed
  const due3 = await payWaters(page, 3);
  expect(due3).toMatch(/\d+\.\d{2}/);
  await posNav(page).getByText('المبيعات').click();
  const refundable = page.getByTestId('sale-row').first();
  await refundable.getByRole('button', { name: 'استرداد' }).click();
  await dialog(page).getByLabel('سبب الاسترداد').fill('طلب العميل');
  await dialog(page).getByRole('button', { name: 'متابعة لاعتماد المدير' }).click();
  await approveWithManager(page);
  await expect(page).toHaveURL(/\/pos\/receipt\//);
  await page.getByRole('button', { name: 'طلب جديد' }).click();
  // held then cancelled -> Closed
  await sell();
  await page.getByRole('button', { name: /^مياه/ }).first().click();
  await page.getByRole('button', { name: 'تعليق' }).click();
  await expect(page.getByText('تم تعليق الطلب')).toBeVisible();
  await posNav(page).getByText('الطلبات').click();
  await expect(page).toHaveURL(/\/pos\/orders/);
  // two held orders now; resume the newest (first in list) and cancel it
  await page.getByRole('button', { name: 'استئناف' }).first().click();
  await expect(page).toHaveURL(/\/pos\/order\//);
  await page.getByRole('button', { name: 'إلغاء الطلب' }).click();
  await dialog(page).getByLabel('سبب الإلغاء').fill('غيّر العميل رأيه');
  await dialog(page).getByRole('button', { name: 'إلغاء الطلب' }).click();
  await expect(page.getByText('تم إلغاء الطلب')).toBeVisible();

  await posNav(page).getByText('الطلبات').click();
  const tab = (n: RegExp) => page.getByRole('tab', { name: n });
  await expect(tab(/^نشطة/)).toHaveAttribute('aria-selected', 'true');
  await expect(tab(/^نشطة/)).toContainText('1');
  await expect(tab(/^مدفوعة/)).toContainText('2');
  await expect(tab(/^مغلقة/)).toContainText('2');
  await expect(page.getByRole('button', { name: 'استئناف' })).toHaveCount(1);
  await polishShot(page, 'pos-orders-tab-active');

  await tab(/^مدفوعة/).click();
  await expect(page).toHaveURL(/tab=paid/);
  await expect(page.getByTestId('paid-row')).toHaveCount(2);
  await expect(page.getByTestId('paid-row').first()).toContainText(code);
  await polishShot(page, 'pos-orders-tab-paid');

  await tab(/^مغلقة/).click();
  await expect(page).toHaveURL(/tab=closed/);
  const rows = page.getByTestId('closed-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'ملغى' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'غيّر العميل رأيه' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'مسترد' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'طلب العميل' })).toHaveCount(1);
  await expect(
    rows.filter({ hasText: 'مسترد' }).getByRole('button', { name: 'إشعار دائن' }),
  ).toBeVisible();
  await polishShot(page, 'pos-orders-tab-closed');

  // Paid -> Refund jumps to /pos/sales with the invoice pre-searched
  await tab(/^مدفوعة/).click();
  await expect(tab(/^مدفوعة/)).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('paid-row').first().getByRole('button', { name: 'استرداد' }).click();
  await expect(page).toHaveURL(/\/pos\/sales\?q=/);
  await expect(page.getByTestId('sale-row')).toHaveCount(1);
});
