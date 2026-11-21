import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  CASHIER_NAME,
  CASHIER_PIN,
  OWNER,
  PASSWORD,
  loginSlot,
  pendingCount,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import { KITCHEN_NAME, dialog, kitchenLogin, registerKdsDevice, ticket } from './support/m3';
import { approveWithManager, posNav } from './support/m5';
import { notCaptured, resetOutput, snap, tryShot, writeIndex } from './support/ux';

/**
 * M6.0: screenshot audit of every screen and key state, Arabic (default, RTL) + English.
 * Output: test-results/ux/<ar|en>/<NN-area-screen-state>.png and test-results/ux/INDEX.md.
 *
 * Runs only with UX_SCREENS=1 and DEMO_BASE_URL (see playwright.config.ts); never part of `npm run e2e`.
 * Needs a freshly reset demo stack (`npm run demo:reset:prod`): it registers devices P01 (POS) and P02 (KDS).
 * Re-runnable: M6.4 re-shoots after the fixes, M7 reuses it for the user guide.
 */
test.skip(process.env.UX_SCREENS !== '1', 'UX_SCREENS=1 only (M6.0 screenshot audit)');
test.setTimeout(1_800_000);
test.use({ actionTimeout: 15_000 });

/** Waits for network quiet (admin pages have no live feed) plus a beat for fonts and images. */
async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function newCtx(browser: Browser, baseURL: string, vp = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ baseURL, viewport: vp, serviceWorkers: 'allow' });
  return ctx;
}

async function uiAdminLogin(page: Page) {
  await loginSlot();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(OWNER);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page).toHaveURL(/\/admin/);
}

async function openCategory(page: Page, name: string) {
  await page
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .first()
    .click();
}
/** Closes any open dialog/sheet (they hide the POS nav from the accessibility tree), then taps a POS nav tab. */
async function nav(page: Page, label: string) {
  for (
    let i = 0;
    i < 3 &&
    (await dialog(page)
      .isVisible()
      .catch(() => false));
    i++
  ) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  const tab = () => posNav(page).getByText(label, { exact: label !== 'الوردية' });
  const shell = () =>
    posNav(page)
      .waitFor({ timeout: 3_000 })
      .then(() => true)
      .catch(() => false);
  if (!(await shell())) {
    // receipt / shift-report pages sit outside the POS shell: leave through their own buttons
    // (a reload would drop the PIN session)
    const fresh = page.getByRole('button', { name: 'طلب جديد' });
    if (await fresh.isVisible().catch(() => false)) await fresh.click();
    else await page.getByRole('button', { name: 'رجوع', exact: true }).first().click();
  }
  await tab().click();
}

const tap = (page: Page, nameAr: string) =>
  page
    .getByRole('button', { name: new RegExp(`^${nameAr}`) })
    .first()
    .click();

/** Taps a menu item; if its modifier sheet opens, takes the first option of each required group and confirms. */
async function add(page: Page, nameAr: string) {
  await page
    .getByRole('button', { name: new RegExp(`^${nameAr}`) })
    .first()
    .click();
  await page.waitForTimeout(250);
  const sheet = dialog(page);
  if (await sheet.isVisible().catch(() => false)) {
    for (const r of await sheet.getByRole('radio').all()) {
      // first radio of every group that has none checked yet
      if (!(await r.isChecked().catch(() => true))) {
        const group = r.locator('xpath=ancestor::*[@role="radiogroup"][1]');
        if (
          (await group.locator('[role="radio"][aria-checked="true"], input:checked').count()) === 0
        )
          await r.click();
      }
    }
    await sheet.getByRole('button', { name: 'إضافة للطلب' }).click();
  }
}

async function sendOrder(
  page: Page,
  o: { type: 'في المطعم' | 'سفري' | 'توصيل'; table?: string; items: string[]; kabsa?: boolean },
) {
  await posNav(page).getByText('البيع', { exact: true }).click();
  await expect(page.getByRole('radio', { name: o.type })).toBeVisible();
  await page.getByRole('radio', { name: o.type }).click();
  if (o.table) {
    await page.getByTestId('table-chip').click();
    await dialog(page)
      .getByRole('button', { name: new RegExp(o.table) })
      .click();
  }
  if (o.kabsa) {
    await tap(page, 'كبسة دجاج');
    const sheet = dialog(page);
    await sheet.getByRole('radio', { name: /^نص/ }).click();
    await sheet.getByRole('checkbox', { name: /^رز إضافي/ }).click();
    await sheet.getByRole('button', { name: 'إضافة للطلب' }).click();
  }
  for (const it of o.items) await add(page, it);
}

async function toKitchen(page: Page) {
  await page.getByRole('button', { name: 'إرسال للمطبخ' }).click();
  await expect(page.getByText('تم الإرسال إلى المطبخ').first()).toBeVisible();
  await expect(page).toHaveURL(/\/pos\/order\//);
}

/** On the pay screen: cash `amount` (typed), confirm, land on the receipt, then back to a fresh sell screen. */
async function payCashAndFinish(page: Page, amount: string) {
  await page.getByRole('button', { name: /^دفع/ }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await typeAmount(page.locator('aside'), amount);
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
}
async function payCardAndFinish(page: Page) {
  await page.getByRole('button', { name: /^دفع/ }).click();
  await expect(page).toHaveURL(/\/pos\/pay\//);
  await page.getByRole('button', { name: 'إضافة بطاقة' }).click();
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page).toHaveURL(/\/pos\/receipt\//);
}

test('UX screenshot audit: every screen, AR + EN', async ({ browser, baseURL }) => {
  resetOutput();
  const notes: string[] = [];
  const anonCtx = await newCtx(browser, baseURL!);
  const adminCtx = await newCtx(browser, baseURL!, { width: 1440, height: 900 });
  const posCtx = await newCtx(browser, baseURL!);
  const kdsCtx = await newCtx(browser, baseURL!);
  const anon = await anonCtx.newPage();
  const admin = await adminCtx.newPage();
  const pos = await posCtx.newPage();
  const kds = await kdsCtx.newPage();
  for (const p of [anon, admin, pos, kds]) {
    await p.addInitScript(() => {
      window.print = () => {};
    });
  }
  await kds.addInitScript(() => {
    (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
  });
  // late-ticket trick: shift Date.now by window.__ux_off (ms) once the board is up
  await kds.addInitScript(() => {
    const real = Date.now.bind(Date);
    (window as unknown as { __ux_off: number }).__ux_off = 0;
    Date.now = () => real() + (window as unknown as { __ux_off: number }).__ux_off;
  });

  // ═════════════════ 1. Auth / device (anonymous) ═════════════════
  await tryShot('auth-login-empty', anon, async () => {
    await anon.goto('/login');
    await expect(anon.getByLabel('البريد الإلكتروني')).toBeVisible();
    await settle(anon);
    await snap(anon, {
      id: 'auth-login-empty',
      role: 'anonymous',
      desc: 'Admin login, empty form',
    });
  });
  await tryShot('auth-login-validation', anon, async () => {
    // P2-22: the form validates in-page (no native bubbles), so the errors can be captured
    await anon.getByRole('button', { name: 'دخول' }).click();
    await expect(anon.locator('[aria-invalid="true"]').first()).toBeVisible();
    await snap(anon, {
      id: 'auth-login-validation-error',
      role: 'anonymous',
      desc: 'Admin login, submitted empty: inline field errors',
    });
  });
  await tryShot('auth-login-wrong', anon, async () => {
    await loginSlot();
    await anon.getByLabel('البريد الإلكتروني').fill(OWNER);
    await anon.getByLabel('كلمة المرور').fill('wrong-password-123');
    await anon.getByRole('button', { name: 'دخول' }).click();
    await expect(anon.getByText('بيانات الدخول غير صحيحة')).toBeVisible();
    await snap(anon, {
      id: 'auth-login-wrong-password',
      role: 'anonymous',
      desc: 'Admin login, wrong password: server error banner',
    });
  });
  await tryShot('auth-pin-unregistered', anon, async () => {
    await anon.goto('/pin');
    await settle(anon);
    await snap(anon, {
      id: 'auth-pin-unregistered-device',
      role: 'anonymous',
      desc: '/pin on a browser that is not a registered device',
    });
  });
  await tryShot('auth-device-revoked', anon, async () => {
    await anon.goto('/device-revoked');
    await settle(anon);
    await snap(anon, {
      id: 'auth-device-revoked-screen',
      role: 'anonymous',
      desc: 'Device revoked screen (public route)',
      lang: 'reload',
    });
  });

  // ═════════════════ 2. Back office part 1 (before any sale: empty states) ═════════════════
  await tryShot('admin-login', admin, async () => {
    await uiAdminLogin(admin);
  });
  const loading = async (pattern: string, ms = 2500) => {
    await admin.route(pattern, async (r) => {
      await new Promise((res) => setTimeout(res, ms));
      await r.continue().catch(() => {});
    });
  };
  await tryShot('admin-dashboard-loading', admin, async () => {
    await loading('**/api/v1/dashboard/**', 4000);
    await admin.goto('/admin');
    await admin.waitForTimeout(900);
    await snap(admin, {
      id: 'admin-dashboard-loading',
      role: 'owner',
      desc: 'Dashboard while the summary request is still in flight (loading state)',
      vp: 'admin',
      lang: 'ar-only',
    });
    await admin.unroute('**/api/v1/dashboard/**', undefined).catch(() => {});
  });
  await tryShot('admin-dashboard-empty', admin, async () => {
    await admin.goto('/admin');
    await expect(admin.getByText('لا توجد مبيعات اليوم بعد').first()).toBeVisible();
    await settle(admin);
    await snap(admin, {
      id: 'admin-dashboard-no-sales',
      role: 'owner',
      desc: 'Dashboard on a fresh tenant: KPIs at zero, no-sales empty state',
      vp: 'admin',
    });
  });
  await tryShot('admin-menu-loading', admin, async () => {
    await loading('**/api/v1/items**', 3000);
    await admin.goto('/admin/menu');
    await admin.waitForTimeout(800);
    await snap(admin, {
      id: 'admin-menu-loading',
      role: 'owner',
      desc: 'Menu items while the list request is still in flight (loading state)',
      vp: 'admin',
      lang: 'ar-only',
    });
    await admin.unroute('**/api/v1/items**', undefined).catch(() => {});
  });
  await tryShot('admin-reports-index', admin, async () => {
    await admin.goto('/admin/reports');
    await expect(admin.getByRole('link', { name: /ملخص المبيعات/ })).toBeVisible();
    await settle(admin);
    await snap(admin, {
      id: 'admin-reports-index',
      role: 'owner',
      desc: 'Reports index: the 8 report cards',
      vp: 'admin',
    });
  });
  await tryShot('admin-report-empty', admin, async () => {
    await admin.goto('/admin/reports/sales-summary?from=2020-01-01&to=2020-01-31');
    await expect(admin.getByText('لا توجد بيانات لهذه الفترة').first()).toBeVisible();
    await settle(admin);
    await snap(admin, {
      id: 'admin-report-sales-summary-empty',
      role: 'owner',
      desc: 'Sales summary for a period with no data (empty state)',
      vp: 'admin',
    });
  });
  await tryShot('admin-report-loading', admin, async () => {
    await loading('**/api/v1/reports/vat-return**', 4000);
    await admin.goto('/admin/reports/vat-return');
    await admin.waitForTimeout(900);
    await snap(admin, {
      id: 'admin-report-vat-return-loading',
      role: 'owner',
      desc: 'VAT return while the report request is in flight (loading state)',
      vp: 'admin',
      lang: 'ar-only',
    });
    await admin.unroute('**/api/v1/reports/vat-return**', undefined).catch(() => {});
  });
  await tryShot('admin-expenses-list', admin, async () => {
    await admin.goto('/admin/expenses');
    await expect(admin.getByRole('heading', { name: 'المصروفات' })).toBeVisible();
    await settle(admin);
    await snap(admin, {
      id: 'admin-expenses-list',
      role: 'owner',
      desc: 'Expenses list with the 6 seeded demo expenses and the summary strip',
      vp: 'admin',
    });
  });
  await tryShot('admin-expenses-filtered-empty', admin, async () => {
    // a category with no expenses -> "no matching expenses" empty state
    const sel = admin.getByLabel('التصنيف').first();
    const options = await sel.locator('option').allTextContents();
    let found = false;
    for (let i = 1; i < options.length && !found; i++) {
      await sel.selectOption({ index: i });
      await settle(admin);
      if (await admin.getByText('لا توجد مصروفات مطابقة').isVisible()) found = true;
    }
    expect(found, 'a category without expenses').toBe(true);
    await snap(admin, {
      id: 'admin-expenses-empty-filtered',
      role: 'owner',
      desc: 'Expenses filtered to a category that has none (empty state)',
      vp: 'admin',
    });
  });
  await tryShot('admin-expense-form', admin, async () => {
    await admin.goto('/admin/expenses');
    await admin.getByRole('button', { name: 'مصروف جديد' }).click();
    await expect(dialog(admin)).toBeVisible();
    await snap(admin, {
      id: 'admin-expenses-form-empty',
      role: 'owner',
      desc: 'New expense dialog, empty',
      vp: 'admin',
    });
    await dialog(admin).getByRole('button', { name: 'حفظ' }).click();
    await expect(dialog(admin).getByText('أدخل مبلغًا أكبر من صفر').first()).toBeVisible();
    await snap(admin, {
      id: 'admin-expenses-form-validation',
      role: 'owner',
      desc: 'New expense dialog, submitted empty: validation errors',
      vp: 'admin',
    });
    await dialog(admin).getByRole('button', { name: 'إلغاء' }).click();
  });
  await tryShot('admin-menu', admin, async () => {
    await admin.goto('/admin/menu');
    await expect(admin.getByRole('heading', { name: 'قائمة الطعام' })).toBeVisible();
    await settle(admin);
    await snap(admin, {
      id: 'admin-menu-items-cards',
      role: 'owner',
      desc: 'Menu, items tab, card view',
      vp: 'admin',
    });
    await admin
      .getByRole('button', { name: 'جدول' })
      .click()
      .catch(() => {});
    await settle(admin);
    await snap(admin, {
      id: 'admin-menu-items-table',
      role: 'owner',
      desc: 'Menu, items tab, table view',
      vp: 'admin',
    });
    await admin
      .getByRole('button', { name: 'بطاقات' })
      .click()
      .catch(() => {});
  });
  await tryShot('admin-menu-item-form', admin, async () => {
    await admin.getByRole('button', { name: 'تعديل: كبسة دجاج' }).first().click();
    await expect(dialog(admin)).toBeVisible();
    await settle(admin);
    await snap(admin, {
      id: 'admin-menu-item-edit-form',
      role: 'owner',
      desc: 'Edit item dialog (Chicken Kabsa): fields, photo upload area, modifier groups',
      vp: 'admin',
    });
    await dialog(admin).getByLabel('السعر').fill('');
    await dialog(admin).getByRole('button', { name: 'حفظ' }).click();
    await expect(
      dialog(admin)
        .getByText(/أدخل سعراً صحيحاً|هذا الحقل مطلوب/)
        .first(),
    ).toBeVisible();
    await snap(admin, {
      id: 'admin-menu-item-edit-validation',
      role: 'owner',
      desc: 'Edit item dialog with the price cleared: validation error',
      vp: 'admin',
    });
    await dialog(admin).getByRole('button', { name: 'إلغاء' }).click();
  });
  await tryShot('admin-menu-item-new', admin, async () => {
    await admin.getByRole('button', { name: 'صنف جديد' }).click();
    await expect(dialog(admin)).toBeVisible();
    await snap(admin, {
      id: 'admin-menu-item-new-form',
      role: 'owner',
      desc: 'New item dialog, empty (image upload area with no photo)',
      vp: 'admin',
    });
    await dialog(admin).getByRole('button', { name: 'إلغاء' }).click();
  });
  await tryShot('admin-menu-categories', admin, async () => {
    await admin.getByRole('tab', { name: 'الأقسام' }).click();
    await settle(admin);
    await snap(admin, {
      id: 'admin-menu-categories',
      role: 'owner',
      desc: 'Menu, categories tab',
      vp: 'admin',
    });
    await admin.getByRole('button', { name: 'قسم جديد' }).click();
    await expect(dialog(admin)).toBeVisible();
    await snap(admin, {
      id: 'admin-menu-category-form',
      role: 'owner',
      desc: 'New category dialog (colour + image upload)',
      vp: 'admin',
    });
    await dialog(admin).getByRole('button', { name: 'إلغاء' }).click();
  });
  for (const [path, id, heading, desc, newBtn] of [
    [
      '/admin/modifiers',
      'admin-modifiers',
      'الإضافات والخيارات',
      'Modifier groups list',
      'مجموعة جديدة',
    ],
    ['/admin/stations', 'admin-stations', 'محطات المطبخ', 'Kitchen stations', 'محطة جديدة'],
    ['/admin/tables', 'admin-tables', 'الطاولات والمناطق', 'Areas and tables', 'طاولة جديدة'],
    [
      '/admin/staff',
      'admin-staff',
      'الموظفون',
      'Staff list with roles and sign-in methods',
      'موظف جديد',
    ],
    [
      '/admin/devices',
      'admin-devices',
      'الأجهزة',
      'Devices (none registered yet: empty state)',
      '',
    ],
  ] as const) {
    await tryShot(id, admin, async () => {
      await admin.goto(path);
      await expect(admin.getByRole('heading', { name: heading }).first()).toBeVisible();
      await settle(admin);
      await snap(admin, { id, role: 'owner', desc, vp: 'admin' });
      if (newBtn) {
        await admin.getByRole('button', { name: newBtn }).first().click();
        await expect(dialog(admin)).toBeVisible();
        await snap(admin, {
          id: `${id}-form`,
          role: 'owner',
          desc: `${desc}: "${newBtn}" dialog`,
          vp: 'admin',
        });
        await dialog(admin).getByRole('button', { name: 'إلغاء' }).click();
      }
    });
  }
  await tryShot('admin-settings', admin, async () => {
    await admin.goto('/admin/settings');
    await expect(admin.getByRole('heading', { name: 'إعدادات المنشأة' })).toBeVisible();
    await settle(admin);
    await snap(admin, {
      id: 'admin-settings-form',
      role: 'owner',
      desc: 'Business settings: seller, VAT/CR numbers, address, receipt footer, discount threshold',
      vp: 'admin',
    });
    const vat = admin.getByLabel('الرقم الضريبي');
    const cr = admin.getByLabel('السجل التجاري');
    const vatOld = await vat.inputValue();
    const crOld = await cr.inputValue();
    await vat.fill('12345');
    await cr.fill('99');
    await expect(admin.getByText(/15 رقماً/).first()).toBeVisible();
    await admin.locator('form button[type="submit"]').click();
    await snap(admin, {
      id: 'admin-settings-validation',
      role: 'owner',
      desc: 'Settings with an invalid VAT number and CR: validation errors (save blocked)',
      vp: 'admin',
    });
    await vat.fill(vatOld);
    await cr.fill(crOld);
    await admin.getByLabel('تذييل الإيصال (عربي)').fill('شكراً لزيارتكم، نتشرف بخدمتكم');
    await admin.locator('form button[type="submit"]').click();
    await expect(admin.getByText('تم حفظ الإعدادات')).toBeVisible();
    await snap(admin, {
      id: 'admin-settings-saved-toast',
      role: 'owner',
      desc: 'Settings saved: success toast',
      vp: 'admin',
    });
  });
  await tryShot('admin-error-toast', admin, async () => {
    await admin.goto('/admin/settings');
    await expect(admin.getByRole('heading', { name: 'إعدادات المنشأة' })).toBeVisible();
    await settle(admin);
    await admin.route('**/api/v1/settings**', (r) =>
      r.request().method() === 'GET' ? r.continue() : r.abort('connectionrefused'),
    );
    await admin.getByLabel('تذييل الإيصال (عربي)').fill('نص جديد للتذييل');
    await admin.locator('form button[type="submit"]').click();
    await expect(admin.getByText('تعذّر الاتصال بالخادم').first()).toBeVisible();
    await snap(admin, {
      id: 'admin-settings-error-toast',
      role: 'owner',
      desc: 'Settings save failed (server unreachable): error toast/banner',
      vp: 'admin',
    });
    await admin.unroute('**/api/v1/settings**', undefined).catch(() => {});
  });

  // ═════════════════ 3. POS device registration + PIN ═════════════════
  let deviceCode = '';
  await tryShot('device-setup', pos, async () => {
    await uiAdminLogin(pos);
    await pos.goto('/device-setup');
    await expect(pos.getByLabel('اسم الجهاز')).toBeVisible();
    await settle(pos);
    await snap(pos, {
      id: 'device-setup-empty',
      role: 'owner',
      desc: 'Register this device: empty form (POS / KDS type)',
    });
    await expect(pos.getByRole('button', { name: 'تسجيل الجهاز' })).toBeDisabled();
    await snap(pos, {
      id: 'device-setup-submit-disabled',
      role: 'owner',
      desc: 'Register this device: submit is disabled until a name is typed (there is no error text)',
    });
    await pos.getByText('شاشة مطبخ', { exact: true }).click();
    await snap(pos, {
      id: 'device-setup-kds-type-selected',
      role: 'owner',
      desc: 'Register this device with the KDS type selected',
    });
    await pos.getByText('نقطة بيع', { exact: true }).click();
    await pos.getByLabel('اسم الجهاز').fill('كاشير الصالة');
    await pos.getByRole('button', { name: 'تسجيل الجهاز' }).click();
    const ok = pos.getByText(/تم تسجيل الجهاز بالرمز/);
    await expect(ok).toBeVisible();
    deviceCode = /بالرمز\s*(\S+)/.exec((await ok.textContent()) ?? '')![1]!.replace(/[.،]$/, '');
    await snap(pos, {
      id: 'device-setup-registered-card',
      role: 'owner',
      desc: 'Device registered: success card with the device code and continue button',
    });
    await pos.getByRole('button', { name: 'متابعة إلى شاشة الدخول' }).click();
    await expect(pos).toHaveURL(/\/pin/);
  });
  if (!deviceCode) {
    // fallback so the rest of the run still has a POS device
    deviceCode = await registerPosDevice(pos, 'كاشير الصالة');
  }
  await tryShot('device-setup-already', pos, async () => {
    // owner is still signed in: the "already registered" card
    await pos.goto('/login');
    await settle(pos);
    await snap(pos, {
      id: 'device-login-registered-device',
      role: 'owner',
      desc: '/login on a registered device (shows the device settings link / reset-device card)',
    });
  });
  await tryShot('pin-staff', pos, async () => {
    await pos.goto('/pin');
    await expect(pos.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
    await settle(pos);
    await snap(pos, {
      id: 'auth-pin-staff-list',
      role: 'anonymous',
      desc: 'PIN login: "who is working" staff tiles on a registered POS device',
    });
    await pos.getByRole('button', { name: CASHIER_NAME }).click();
    await expect(pos.getByTestId('pin-dot').first()).toBeVisible();
    await snap(pos, {
      id: 'auth-pin-pad-empty',
      role: 'cashier',
      desc: 'PIN pad after choosing the cashier, nothing typed',
    });
    await snap(pos, {
      id: 'auth-pin-pad-empty-720',
      role: 'cashier',
      desc: 'PIN pad on the Android PWA viewport 1280x720 (P1-03 check)',
      vp: 'android',
    });
    await pressPin(pos, '9999');
    await expect(pos.getByText(/محاولات متبقية/)).toBeVisible();
    await snap(pos, {
      id: 'auth-pin-pad-wrong-pin',
      role: 'cashier',
      desc: 'PIN pad after a wrong PIN: attempts-left message',
    });
    await pressPin(pos, CASHIER_PIN).catch(() => {});
  });
  await tryShot('pin-ok', pos, async () => {
    await expect(pos).toHaveURL(/\/pos/, { timeout: 15_000 });
  });

  // ═════════════════ 4. POS: open shift ═════════════════
  await tryShot('pos-open-shift', pos, async () => {
    await expect(pos).toHaveURL(/\/pos\/shift\/open/);
    await settle(pos);
    await snap(pos, {
      id: 'pos-open-shift-empty',
      role: 'cashier',
      desc: 'Open shift: opening float pad, nothing typed',
    });
    const pad = pos.locator('div[dir="ltr"].grid').filter({ hasText: '⌫' });
    for (const ch of '200') await pad.getByRole('button', { name: ch, exact: true }).click();
    await expect(pos.getByTestId('float-display')).toContainText('200');
    await snap(pos, {
      id: 'pos-open-shift-float-entered',
      role: 'cashier',
      desc: 'Open shift with a float of 200 typed',
    });
    await pos.getByRole('button', { name: 'فتح الوردية' }).click();
    await expect(pos).toHaveURL(/\/pos$/);
  });

  // ═════════════════ 5. POS: sell screen ═════════════════
  await tryShot('pos-sell-empty', pos, async () => {
    await expect(pos.getByRole('button', { name: /^مياه/ }).first()).toBeVisible();
    await settle(pos);
    await snap(pos, {
      id: 'pos-sell-empty-cart',
      role: 'cashier',
      desc: 'Sell screen, empty cart, all categories',
    });
    await snap(pos, {
      id: 'pos-sell-empty-cart-720',
      role: 'cashier',
      desc: 'Sell screen on the Android PWA viewport 1280x720',
      vp: 'android',
    });
    await snap(pos, {
      id: 'pos-sell-portrait-empty-cart',
      role: 'cashier',
      desc: 'Sell screen on a portrait tablet (800x1280), empty cart',
      vp: 'portrait',
    });
  });
  await tryShot('pos-sell-category', pos, async () => {
    await openCategory(pos, 'المشروبات');
    await settle(pos);
    await snap(pos, {
      id: 'pos-sell-category-drinks',
      role: 'cashier',
      desc: 'Sell screen with the Beverages category chip active (includes items without a photo)',
    });
    await openCategory(pos, 'الحلويات');
    await settle(pos);
    await snap(pos, {
      id: 'pos-sell-category-desserts',
      role: 'cashier',
      desc: 'Sell screen with the Desserts category chip active',
    });
    await openCategory(pos, 'الكل');
  });
  await tryShot('pos-sell-modifiers', pos, async () => {
    await tap(pos, 'كبسة دجاج');
    const sheet = dialog(pos);
    await expect(sheet.getByRole('radio', { name: /^نص/ })).toBeVisible();
    await snap(pos, {
      id: 'pos-modifier-sheet-empty',
      role: 'cashier',
      desc: 'Modifier sheet for Chicken Kabsa: required single-choice group + multi-choice groups, nothing chosen',
    });
    await sheet.getByRole('radio', { name: /^نص/ }).click();
    await sheet.getByRole('checkbox', { name: /^رز إضافي/ }).click();
    await sheet.getByRole('checkbox', { name: /^بدون بصل/ }).click();
    await snap(pos, {
      id: 'pos-modifier-sheet-chosen',
      role: 'cashier',
      desc: 'Modifier sheet with a portion (single) and two options (multi) chosen, price updated',
    });
    await sheet.getByRole('button', { name: 'إضافة للطلب' }).click();
  });
  await tryShot('pos-sell-cart-8', pos, async () => {
    for (const n of [
      'مياه',
      'شاي كرك',
      'لبن',
      'مشروب غازي',
      'ليمون بالنعناع',
      'بسبوسة',
      'قهوة سعودية دلة',
    ])
      await add(pos, n);
    await expect.poll(() => pos.getByTestId('cart-line').count()).toBeGreaterThanOrEqual(7);
    await snap(pos, {
      id: 'pos-sell-cart-many-lines',
      role: 'cashier',
      desc: 'Sell screen with a long cart (8 lines), totals, action buttons',
    });
    await snap(pos, {
      id: 'pos-sell-cart-many-lines-720',
      role: 'cashier',
      desc: 'Long cart on the Android PWA viewport 1280x720: are lines and the pay button reachable (P1-04 check)',
      vp: 'android',
    });
    await pos
      .getByRole('button', { name: /عرض التفاصيل/ })
      .click()
      .catch(() => {});
    await snap(pos, {
      id: 'pos-sell-cart-totals-details',
      role: 'cashier',
      desc: 'Cart with the totals breakdown expanded (gross, VAT 15% inclusive, total)',
    });
    await snap(pos, {
      id: 'pos-sell-portrait-cart',
      role: 'cashier',
      desc: 'Sell screen on a portrait tablet (800x1280) with a long cart',
      vp: 'portrait',
    });
  });
  await tryShot('pos-line-dialog', pos, async () => {
    await pos.getByRole('button', { name: /خيارات البند: كبسة/ }).click();
    await expect(dialog(pos)).toBeVisible();
    await snap(pos, {
      id: 'pos-line-dialog-actions',
      role: 'cashier',
      desc: 'Line dialog: edit options, note, line discount',
    });
    await dialog(pos)
      .getByRole('button', { name: /^ملاحظة/ })
      .click()
      .catch(() => {});
    await snap(pos, {
      id: 'pos-line-note-dialog',
      role: 'cashier',
      desc: 'Line note dialog',
    });
    await pos.keyboard.press('Escape');
    await pos.keyboard.press('Escape');
  });
  await tryShot('pos-discount', pos, async () => {
    await pos.getByRole('button', { name: 'إضافة خصم على الطلب' }).click();
    const dd = dialog(pos);
    await expect(dd).toBeVisible();
    await snap(pos, {
      id: 'pos-discount-dialog-empty',
      role: 'cashier',
      desc: 'Order discount dialog: percent/amount, reason, nothing entered',
    });
    await dd.getByRole('button', { name: '20%' }).click();
    await snap(pos, {
      id: 'pos-discount-dialog-percent',
      role: 'cashier',
      desc: 'Order discount dialog with 20% chosen (above the manager threshold)',
    });
    await dd.getByLabel('السبب').fill('ضيف مميز');
    await dd.getByRole('button', { name: 'تطبيق' }).click();
    await expect(pos.getByTestId('totals')).toContainText('الخصم');
    await snap(pos, {
      id: 'pos-sell-cart-discount-applied',
      role: 'cashier',
      desc: 'Cart with a 20% order discount applied',
    });
  });
  await tryShot('pos-manager-pin', pos, async () => {
    await pos.getByRole('button', { name: 'إرسال للمطبخ' }).click();
    await expect(dialog(pos)).toBeVisible();
    // with one approver the pick step is skipped (M6): capture it only when it is there
    const pick = dialog(pos).getByRole('button', { name: /فهد/ });
    if (
      await pick
        .waitFor({ timeout: 1_500 })
        .then(() => true)
        .catch(() => false)
    ) {
      await snap(pos, {
        id: 'pos-manager-approval-pick',
        role: 'cashier',
        desc: 'Manager approval dialog: choose the approver (discount over threshold)',
      });
      await pick.click();
    }
    await snap(pos, {
      id: 'pos-manager-approval-pin',
      role: 'cashier',
      desc: 'Manager approval dialog: manager PIN pad (single approver: opens directly)',
    });
    await pressPin(pos, '0000', dialog(pos));
    await expect(dialog(pos).getByRole('alert').first()).toBeVisible();
    await snap(pos, {
      id: 'pos-manager-approval-wrong-pin',
      role: 'cashier',
      desc: 'Manager approval with a wrong PIN: error message',
    });
    await pressPin(
      pos,
      process.env.DEMO_MANAGER_PIN ?? process.env.SEED_MANAGER_PIN ?? '2468',
      dialog(pos),
    );
    await expect(pos.getByText('تم الإرسال إلى المطبخ').first()).toBeVisible();
  });
  // that order is now sent (table-less takeaway?) - check the type first
  await tryShot('pos-order-sent', pos, async () => {
    await snap(pos, {
      id: 'pos-sell-order-sent-to-kitchen',
      role: 'cashier',
      desc: 'Sell screen after "send to kitchen": sent banner/toast, lines marked as sent',
    });
  });
  // clear the order if it needs a table (dine-in default)
  await tryShot('pos-cancel-dialog', pos, async () => {
    await pos.getByRole('button', { name: 'إلغاء الطلب' }).click();
    await expect(dialog(pos)).toBeVisible();
    await snap(pos, {
      id: 'pos-cancel-order-dialog',
      role: 'cashier',
      desc: 'Cancel order dialog (order already sent: manager PIN needed)',
    });
    await pos.keyboard.press('Escape');
  });

  // ═════════════════ 6. Seed realistic orders ═════════════════
  // The first order above is dine-in or takeaway depending on the default; keep whatever state it is in.
  // Order types and validation
  await tryShot('pos-type-dinein-picker', pos, async () => {
    await nav(pos, 'البيع');
    await pos.getByRole('radio', { name: 'في المطعم' }).click();
    await tap(pos, 'كبسة دجاج');
    await dialog(pos).getByRole('radio', { name: /^نص/ }).click();
    await dialog(pos).getByRole('button', { name: 'إضافة للطلب' }).click();
    await pos.getByRole('button', { name: 'إرسال للمطبخ' }).click();
    await expect(pos.getByText('اختر طاولة للطلب داخل المطعم').first()).toBeVisible();
    // the picker opens by itself over the inline error: close it so the error is on screen
    await pos.keyboard.press('Escape');
    await pos.waitForTimeout(500);
    await snap(pos, {
      id: 'pos-type-dinein-table-required',
      role: 'cashier',
      desc: 'Dine-in order sent without a table: inline error',
    });
    // sending without a table opens the picker by itself; otherwise open it from the chip
    if (
      !(await dialog(pos)
        .isVisible()
        .catch(() => false))
    )
      await pos.getByTestId('table-chip').click();
    await expect(dialog(pos)).toBeVisible();
    await snap(pos, {
      id: 'pos-type-dinein-table-picker',
      role: 'cashier',
      desc: 'Dine-in table picker dialog (free tables)',
    });
    await dialog(pos).getByRole('button', { name: /T1/ }).click();
    await expect(pos.getByTestId('table-chip')).toContainText('T1');
    await snap(pos, {
      id: 'pos-type-dinein-table-chosen',
      role: 'cashier',
      desc: 'Dine-in order with table T1 and guests stepper',
    });
    await pos.getByRole('button', { name: 'إرسال للمطبخ' }).click();
    await expect(pos).toHaveURL(/\/pos\/order\//);
  });
  await tryShot('pos-type-takeaway', pos, async () => {
    await nav(pos, 'البيع');
    await pos.getByRole('radio', { name: 'سفري' }).click();
    await add(pos, 'مياه');
    await snap(pos, {
      id: 'pos-type-takeaway',
      role: 'cashier',
      desc: 'Takeaway order (no table, no customer fields)',
    });
    await pos.getByRole('button', { name: 'تعليق' }).click();
    await expect(pos.getByText('تم تعليق الطلب').first()).toBeVisible();
    await snap(pos, {
      id: 'pos-toast-order-held',
      role: 'cashier',
      desc: 'Order held: success toast',
    });
  });
  await tryShot('pos-type-delivery', pos, async () => {
    await nav(pos, 'البيع');
    await pos.getByRole('radio', { name: 'توصيل' }).click();
    await add(pos, 'مياه');
    await pos.getByRole('button', { name: 'إرسال للمطبخ' }).click();
    await pos.waitForTimeout(600);
    await snap(pos, {
      id: 'pos-type-delivery-validation',
      role: 'cashier',
      desc: 'Delivery order sent without customer name/phone: validation errors',
    });
    await pos.getByLabel('اسم العميل').fill('سارة العتيبي');
    await pos.getByLabel('رقم الجوال').fill('123');
    await pos.getByRole('button', { name: 'إرسال للمطبخ' }).click();
    await pos.waitForTimeout(600);
    await snap(pos, {
      id: 'pos-type-delivery-bad-phone',
      role: 'cashier',
      desc: 'Delivery order with an invalid phone number',
    });
    await pos.getByLabel('رقم الجوال').fill('0551234567');
    await add(pos, 'كبسة لحم').catch(() => {});
    for (let i = 0; i < 2; i++) {
      const s = dialog(pos);
      if (!(await s.isVisible().catch(() => false))) break;
      const r = s.getByRole('radio').first();
      if (await r.isVisible().catch(() => false)) await r.click();
      await s.getByRole('button', { name: 'إضافة للطلب' }).click();
    }
    await snap(pos, {
      id: 'pos-type-delivery-form',
      role: 'cashier',
      desc: 'Delivery order with customer name and phone filled',
    });
    await toKitchen(pos);
  });

  // seed: T2 dine-in sent; T3 billed (awaiting payment)
  await tryShot('seed-T2', pos, async () => {
    await sendOrder(pos, {
      type: 'في المطعم',
      table: 'T2',
      items: ['مياه', 'بسبوسة'],
      kabsa: true,
    });
    await toKitchen(pos);
  });
  await tryShot('seed-T3-billed', pos, async () => {
    await sendOrder(pos, { type: 'في المطعم', table: 'T3', items: ['مياه', 'مياه'] });
    await toKitchen(pos);
    await pos.getByRole('button', { name: 'الفاتورة' }).click();
    await pos.waitForTimeout(1000);
    if (!/\/pos\/order\//.test(pos.url())) {
      // billing may leave the cart: reopen the billed order from the tables grid
      await nav(pos, 'الطاولات');
      await pos.getByRole('button', { name: /T3/ }).click();
    }
    await expect(pos).toHaveURL(/\/pos\/order\//);
    await expect(pos.getByRole('button', { name: 'إعادة فتح' })).toBeVisible();
    await snap(pos, {
      id: 'pos-sell-order-billed-readonly',
      role: 'cashier',
      desc: 'Order billed (awaiting payment): read-only cart with reopen/pay',
    });
  });
  await tryShot('pos-tables-grid', pos, async () => {
    await nav(pos, 'الطاولات');
    await expect(pos).toHaveURL(/\/pos\/tables/);
    await settle(pos);
    await snap(pos, {
      id: 'pos-tables-grid',
      role: 'cashier',
      desc: 'Tables grid: free, occupied (sent to kitchen) and awaiting-payment tables',
    });
  });

  // ═════════════════ 7. KDS ═════════════════
  await tryShot('kds-register', kds, async () => {
    await registerKdsDevice(kds, 'شاشة المطبخ');
    await snap(kds, {
      id: 'auth-pin-kds-device-staff-list',
      role: 'anonymous',
      desc: 'PIN login on a KDS device: staff tiles (kitchen user)',
    });
    await kitchenLogin(kds);
  });
  await tryShot('kds-board', kds, async () => {
    await expect(ticket(kds).first()).toBeVisible({ timeout: 30_000 });
    await settle(kds);
    await snap(kds, {
      id: 'kds-board-new-tickets',
      role: 'kitchen',
      desc: 'KDS board: all tickets in the New column, connection badge live',
    });
  });
  await tryShot('kds-preparing-ready', kds, async () => {
    const cnt = await ticket(kds).count();
    expect(cnt).toBeGreaterThanOrEqual(3);
    // ticket 1 -> preparing; ticket 2 -> ready; leave the rest new
    await ticket(kds).nth(0).getByRole('button', { name: 'ابدأ', exact: true }).first().click();
    await expect(
      kds.locator('[data-testid="kds-ticket"][data-status="preparing"]').first(),
    ).toBeVisible();
    await ticket(kds)
      .filter({ hasText: /T2/ })
      .first()
      .getByRole('button', { name: 'ابدأ', exact: true })
      .first()
      .click();
    await kds
      .locator('[data-testid="kds-ticket"][data-status="preparing"]')
      .filter({ hasText: /T2/ })
      .first()
      .getByRole('button', { name: 'جاهز', exact: true })
      .first()
      .click();
    await expect(
      kds.locator('[data-testid="kds-ticket"][data-status="ready"]').first(),
    ).toBeVisible();
    await settle(kds);
    await snap(kds, {
      id: 'kds-board-new-preparing-ready',
      role: 'kitchen',
      desc: 'KDS board with tickets in New, Preparing and Ready columns',
    });
  });
  await tryShot('kds-served', kds, async () => {
    const ready = kds
      .locator('[data-testid="kds-ticket"][data-status="ready"]')
      .filter({ hasText: /T2/ })
      .first();
    const btn = ready.getByRole('button', { name: 'تم التقديم' });
    await expect(btn).toBeVisible();
    await snap(kds, {
      id: 'kds-ready-ticket-served-button',
      role: 'kitchen',
      desc: 'KDS Ready ticket with the "Mark served" button',
    });
    await btn.click();
    await expect(pos.getByTestId('kitchen-badge').first()).toBeAttached();
    await nav(pos, 'الطاولات');
    await expect(
      pos.locator('[data-testid="kitchen-badge"][data-state="served"]').first(),
    ).toBeVisible({
      timeout: 15_000,
    });
    await settle(pos);
    await snap(pos, {
      id: 'pos-tables-served-badge',
      role: 'cashier',
      desc: 'Tables grid: the table whose order the kitchen marked served shows the green Served badge',
    });
    await nav(pos, 'الطلبات');
    await expect(
      pos.locator('[data-testid="kitchen-badge"][data-state="served"]').first(),
    ).toBeVisible();
    await settle(pos);
    await snap(pos, {
      id: 'pos-orders-served-badge',
      role: 'cashier',
      desc: 'Orders list: an order with the Served badge next to the other kitchen states',
    });
  });
  await tryShot('kds-late-ticket', kds, async () => {
    await kds.evaluate(() => {
      (window as unknown as { __ux_off: number }).__ux_off = 12 * 60_000;
    });
    await kds.waitForTimeout(2500);
    const late = (await ticket(kds).allInnerTexts()).filter((t) =>
      /\b(1\d|2\d):\d\d\b/.test(t),
    ).length;
    notes.push(
      late
        ? '- `kds-board-late-ticket`: the "older than 10 min" state is simulated by shifting the browser clock +12 min on the KDS page (Date.now override); the data on the server is unchanged.'
        : '- `kds-board-late-ticket`: the clock shift did not age the tickets in this run.',
    );
    await snap(kds, {
      id: 'kds-board-late-ticket',
      role: 'kitchen',
      desc: 'KDS board with timers past 10 / 20 minutes (browser clock shifted +12 min): amber/red elapsed badges',
    });
    await kds.evaluate(() => {
      (window as unknown as { __ux_off: number }).__ux_off = 0;
    });
  });
  await tryShot('kds-station-filter', kds, async () => {
    const sel = kds.getByLabel('المحطة');
    const opts = await sel.locator('option').allTextContents();
    if (opts.length > 1) await sel.selectOption({ index: 1 });
    await kds.waitForTimeout(400);
    await snap(kds, {
      id: 'kds-board-station-filter',
      role: 'kitchen',
      desc: 'KDS board filtered to a single station',
    });
    await sel.selectOption({ index: 0 });
  });

  // pay T1 order from POS (so it leaves the KDS) then show recall
  await tryShot('kds-recall', kds, async () => {
    await kds.getByRole('button', { name: 'استرجاع' }).click();
    await expect(kds.getByText('التذاكر المُزالة مؤخرًا')).toBeVisible();
    await snap(kds, {
      id: 'kds-recall-panel-empty',
      role: 'kitchen',
      desc: 'KDS recall panel (nothing removed yet)',
    });
    await kds.keyboard.press('Escape');
  });
  await tryShot('kds-empty-note', kds, async () => {
    notes.push('- KDS empty board is captured at the end of the run (after every order is paid).');
  });

  // ═════════════════ 8. POS: pay / receipt / refund / orders ═════════════════
  await tryShot('pos-orders-tabs', pos, async () => {
    await nav(pos, 'الطلبات');
    await expect(pos).toHaveURL(/\/pos\/orders/);
    await settle(pos);
    await snap(pos, {
      id: 'pos-orders-active',
      role: 'cashier',
      desc: 'Orders page, Active tab: open, held, billed orders with kitchen badges',
    });
    await pos.getByRole('tab', { name: 'مدفوعة' }).click();
    await settle(pos);
    await snap(pos, {
      id: 'pos-orders-paid-empty',
      role: 'cashier',
      desc: 'Orders page, Paid tab before any payment (empty state)',
    });
    await pos.getByRole('tab', { name: 'مغلقة' }).click();
    await settle(pos);
    await snap(pos, {
      id: 'pos-orders-closed-empty',
      role: 'cashier',
      desc: 'Orders page, Closed tab (cancelled/refunded) with nothing yet (empty state)',
    });
    await pos.getByRole('tab', { name: 'نشطة' }).click();
  });
  await tryShot('pos-pay-billed-T3', pos, async () => {
    // pay T3 (billed) with cash + change
    await nav(pos, 'الطاولات');
    await pos.getByRole('button', { name: /T3/ }).click();
    await expect(pos).toHaveURL(/\/pos\/order\//);
    await pos.getByRole('button', { name: /^دفع/ }).click();
    await expect(pos).toHaveURL(/\/pos\/pay\//);
    await settle(pos);
    await snap(pos, {
      id: 'pos-pay-screen-empty',
      role: 'cashier',
      desc: 'Payment screen: amount due, method buttons, nothing paid yet',
    });
    await typeAmount(pos.locator('aside'), '50');
    await expect(pos.getByTestId('pay-remaining')).toBeVisible();
    await snap(pos, {
      id: 'pos-pay-cash-change',
      role: 'cashier',
      desc: 'Payment screen: cash tendered above the total, change due shown',
    });
    await snap(pos, {
      id: 'pos-pay-cash-change-720',
      role: 'cashier',
      desc: 'Payment screen on the Android PWA viewport 1280x720 (P1-04 check)',
      vp: 'android',
    });
    await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
    await expect(pos).toHaveURL(/\/pos\/receipt\//);
    await settle(pos);
    await snap(pos, {
      id: 'receipt-simplified-cash',
      role: 'cashier',
      desc: 'Receipt (80 mm preview) for a cash sale: seller, VAT number, lines, totals, ZATCA QR',
      lang: 'spa',
      element: 'receipt-preview',
    });
  });
  await tryShot('pos-pay-split-T1', pos, async () => {
    await nav(pos, 'الطاولات');
    await pos.getByRole('button', { name: /T2/ }).click();
    await expect(pos).toHaveURL(/\/pos\/order\//);
    await pos.getByRole('button', { name: /^دفع/ }).click();
    await expect(pos).toHaveURL(/\/pos\/pay\//);
    await typeAmount(pos.locator('aside'), '30');
    await pos.getByRole('button', { name: 'إضافة بطاقة' }).click();
    await expect(pos.getByTestId('pay-remaining')).toContainText('0.00');
    await snap(pos, {
      id: 'pos-pay-split-cash-card',
      role: 'cashier',
      desc: 'Payment screen: split between cash (30) and card (remainder)',
    });
    await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
    await expect(pos).toHaveURL(/\/pos\/receipt\//);
    await settle(pos);
    await snap(pos, {
      id: 'receipt-simplified-split',
      role: 'cashier',
      desc: 'Receipt for a split cash + card payment',
      lang: 'spa',
      element: 'receipt-preview',
    });
    await pos.getByRole('button', { name: 'طلب جديد' }).click();
    await pos.waitForTimeout(600);
  });
  await tryShot('pos-pay-card', pos, async () => {
    await sendOrder(pos, { type: 'سفري', items: ['عصير برتقال طازج', 'بسبوسة'] });
    await pos.getByRole('button', { name: /^دفع/ }).click();
    await expect(pos).toHaveURL(/\/pos\/pay\//);
    await pos.getByRole('button', { name: 'إضافة بطاقة' }).click();
    await expect(pos.getByTestId('pay-remaining')).toContainText('0.00');
    await snap(pos, {
      id: 'pos-pay-card-only',
      role: 'cashier',
      desc: 'Payment screen: full amount on card',
    });
    await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
    await expect(pos).toHaveURL(/\/pos\/receipt\//);
    await pos.getByRole('button', { name: 'طلب جديد' }).click();
  });
  // more paid orders for the reports (different categories)
  for (const [i, items] of [
    ['مياه', 'مياه', 'شاي كرك'],
    ['لبن', 'بسبوسة'],
    ['قهوة سعودية دلة', 'كنافة بالجبن'],
    ['مشروب غازي', 'مشروب غازي', 'مياه'],
  ].entries()) {
    await tryShot(`seed-paid-${i}`, pos, async () => {
      await sendOrder(pos, { type: 'سفري', items });
      for (let k = 0; k < 3; k++) {
        const s = dialog(pos);
        if (!(await s.isVisible().catch(() => false))) break;
        const r = s.getByRole('radio').first();
        if (await r.isVisible().catch(() => false)) await r.click();
        await s.getByRole('button', { name: 'إضافة للطلب' }).click();
      }
      if (i % 2 === 0) await payCashAndFinish(pos, '100');
      else await payCardAndFinish(pos);
      await pos.getByRole('button', { name: 'طلب جديد' }).click();
    });
  }
  await tryShot('pos-orders-paid', pos, async () => {
    await nav(pos, 'الطلبات');
    await pos.getByRole('tab', { name: 'مدفوعة' }).click();
    await settle(pos);
    await snap(pos, {
      id: 'pos-orders-paid-list',
      role: 'cashier',
      desc: "Orders page, Paid tab with this shift's invoices",
    });
  });

  // sales + refund + credit note
  await tryShot('pos-sales', pos, async () => {
    await nav(pos, 'المبيعات');
    await expect(pos).toHaveURL(/\/pos\/sales/);
    await settle(pos);
    await snap(pos, {
      id: 'pos-sales-list',
      role: 'cashier',
      desc: 'Recent sales: invoices with receipt / refund actions',
    });
    await pos.getByLabel('ابحث برقم الفاتورة').fill('zzzz');
    await snap(pos, {
      id: 'pos-sales-search-no-match',
      role: 'cashier',
      desc: 'Recent sales search with no match',
    });
    await pos.getByLabel('ابحث برقم الفاتورة').fill('');
  });
  await tryShot('pos-refund', pos, async () => {
    await pos.getByRole('button', { name: 'استرداد' }).first().click();
    await expect(dialog(pos)).toBeVisible();
    await snap(pos, {
      id: 'pos-refund-dialog-empty',
      role: 'cashier',
      desc: 'Refund dialog: reason required',
    });
    await dialog(pos).getByLabel('سبب الاسترداد').fill('طلب خاطئ من العميل');
    await dialog(pos).getByRole('button', { name: 'متابعة لاعتماد المدير' }).click();
    await snap(pos, {
      id: 'pos-refund-manager-approval',
      role: 'cashier',
      desc: 'Refund: manager approval step',
    });
    await approveWithManager(pos);
    // the refund lands straight on the credit-note receipt
    await expect(pos).toHaveURL(/\/pos\/receipt\//);
    await settle(pos);
    await snap(pos, {
      id: 'receipt-credit-note',
      role: 'cashier',
      desc: 'Credit note receipt (80 mm) right after a full refund: reference to the original invoice, reason, QR',
      lang: 'spa',
      element: 'receipt-preview',
    });
  });
  await tryShot('pos-sales-after-refund', pos, async () => {
    await nav(pos, 'المبيعات');
    await expect(pos.getByRole('button', { name: 'إشعار دائن' }).first()).toBeVisible();
    await settle(pos);
    await snap(pos, {
      id: 'pos-sales-list-after-refund',
      role: 'cashier',
      desc: 'Recent sales after a refund: refunded badge and credit-note button',
    });
  });
  await tryShot('pos-orders-closed', pos, async () => {
    await nav(pos, 'الطلبات');
    await pos.getByRole('tab', { name: 'مغلقة' }).click();
    await settle(pos);
    await snap(pos, {
      id: 'pos-orders-closed-list',
      role: 'cashier',
      desc: 'Orders page, Closed tab with the refunded order',
    });
  });

  // ═════════════════ 9. POS: shift, cash in/out, X, close, Z ═════════════════
  await tryShot('pos-shift', pos, async () => {
    await nav(pos, 'الوردية');
    await expect(pos).toHaveURL(/\/pos\/shift$/);
    await settle(pos);
    await snap(pos, {
      id: 'pos-shift-overview-no-movements',
      role: 'cashier',
      desc: 'Shift page: opening float, blind note, no cash movements yet (empty state)',
    });
    await pos.getByRole('button', { name: 'إيداع نقد' }).click();
    await typeAmount(dialog(pos), '50');
    await dialog(pos).getByLabel('السبب').fill('تعبئة فكة');
    await snap(pos, {
      id: 'pos-cash-in-dialog',
      role: 'cashier',
      desc: 'Cash in dialog: amount pad + reason',
    });
    await dialog(pos).getByRole('button', { name: 'تسجيل' }).click();
    await expect(pos.getByText('تم تسجيل حركة النقد').first()).toBeVisible();
    await snap(pos, {
      id: 'pos-cash-in-recorded-toast',
      role: 'cashier',
      desc: 'Cash in recorded: success toast, movement listed',
    });
    await pos.getByRole('button', { name: 'سحب نقد' }).click();
    await typeAmount(dialog(pos), '20');
    await dialog(pos).getByLabel('السبب').fill('شراء ثلج');
    await dialog(pos).getByRole('button', { name: 'متابعة' }).click();
    await expect(dialog(pos).getByText('موافقة المدير على السحب')).toBeVisible();
    await snap(pos, {
      id: 'pos-cash-out-manager-approval',
      role: 'cashier',
      desc: 'Cash out: manager approval step (PIN)',
    });
    await approveWithManager(pos);
    await expect(pos.getByText('تم تسجيل حركة النقد').first()).toBeVisible();
    await settle(pos);
    await snap(pos, {
      id: 'pos-shift-overview-with-movements',
      role: 'cashier',
      desc: 'Shift page with cash in and cash out movements listed',
    });
  });
  await tryShot('pos-x-report', pos, async () => {
    await pos.getByRole('button', { name: 'تقرير X' }).click();
    await pos.waitForTimeout(900);
    if (
      await dialog(pos)
        .isVisible()
        .catch(() => false)
    ) {
      await snap(pos, {
        id: 'pos-x-report-manager-approval',
        role: 'cashier',
        desc: 'X report: manager approval step (the dialog opens on the report route, which has no language toggle, so AR only)',
        lang: 'ar-only',
      });
      await approveWithManager(pos);
    }
    await expect(pos).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=x/);
    await expect(pos.getByTestId('report-preview')).toBeVisible();
    await settle(pos);
    await snap(pos, {
      id: 'report-shift-x',
      role: 'manager',
      desc: 'X report (shift so far), 80 mm preview (AR only: the route re-asks manager approval when re-entered, so the language hop cannot be used)',
      lang: 'ar-only',
      element: 'report-preview',
    });
    await pos.getByRole('button', { name: 'رجوع' }).first().click();
  });

  // ═════════════════ 10. Offline (before closing the shift) ═════════════════
  await tryShot('pos-offline', pos, async () => {
    await nav(pos, 'البيع');
    await expect(pos.getByRole('button', { name: /^مياه/ }).first()).toBeVisible();
    await pos.evaluate(() => navigator.serviceWorker.ready);
    await posCtx.setOffline(true);
    await expect(pos.getByTestId('sync-pill')).toContainText('غير متصل');
    await snap(pos, {
      id: 'pos-offline-badge-empty-cart',
      role: 'cashier',
      desc: 'Sell screen offline: "offline" badge in the header',
    });
    await sendOrder(pos, { type: 'سفري', items: ['مياه', 'مياه'] });
    await payCashAndFinish(pos, '50');
    await snap(pos, {
      id: 'receipt-offline-sale',
      role: 'cashier',
      desc: 'Receipt printed while offline (invoice numbered locally, QR present)',
      lang: 'spa',
      element: 'receipt-preview',
    }).catch(() => {});
  });
  await tryShot('pos-offline-pending', pos, async () => {
    // reload would need the SW offline: stay on the page, go back to selling with a pending counter
    await posCtx.setOffline(true);
    await nav(pos, 'البيع');
    await expect(pos.getByRole('button', { name: /^مياه/ }).first()).toBeVisible({
      timeout: 20_000,
    });
    await add(pos, 'مياه');
    expect(await pendingCount(pos)).toBeGreaterThanOrEqual(1);
    await snap(pos, {
      id: 'pos-offline-pending-counter',
      role: 'cashier',
      desc: 'Offline with unsynced operations: pill shows offline + pending count',
    });
  });
  await tryShot('pos-back-online', pos, async () => {
    await posCtx.setOffline(false);
    await expect.poll(() => pendingCount(pos), { timeout: 60_000 }).toBe(0);
    await pos.waitForTimeout(800);
    await snap(pos, {
      id: 'pos-online-synced',
      role: 'cashier',
      desc: 'Back online: pending counter drained, synced indicator',
    });
  });

  // ═════════════════ 11. Close shift + Z ═════════════════
  await tryShot('pos-close-shift', pos, async () => {
    // clear the open cart/orders that block closing: open orders must be paid or cancelled first
    await nav(pos, 'الوردية');
    await pos.getByRole('button', { name: 'إغلاق الوردية' }).click();
    await settle(pos);
    if (
      await pos
        .getByText('طلبات مفتوحة تمنع الإغلاق')
        .isVisible()
        .catch(() => false)
    ) {
      await snap(pos, {
        id: 'pos-close-shift-blocked-open-orders',
        role: 'cashier',
        desc: 'Close shift blocked by open/held/billed orders',
      });
    }
  });
  await tryShot('pos-finish-open-orders', pos, async () => {
    // pay everything still open so the shift can close (T1 sent, delivery sent, held takeaway)
    await nav(pos, 'الطلبات');
    await pos.getByRole('tab', { name: 'نشطة' }).click();
    for (let guard = 0; guard < 10; guard++) {
      await settle(pos);
      const payBtn = pos.getByRole('button', { name: /^دفع/ });
      const resume = pos.getByRole('button', { name: 'استئناف', exact: true });
      if ((await payBtn.count()) === 0 && (await resume.count()) === 0) break;
      if ((await payBtn.count()) === 0) {
        // only a held order is left: resume it, then pay from the cart
        await resume.first().click();
        await expect(payBtn.first()).toBeVisible();
      }
      await payBtn.first().click();
      await expect(pos).toHaveURL(/\/pos\/pay\//);
      await typeAmount(pos.locator('aside'), '500');
      await pos.getByRole('button', { name: 'تأكيد الدفع' }).click();
      await expect(pos).toHaveURL(/\/pos\/receipt\//);
      await nav(pos, 'الطلبات');
    }
    await expect.poll(() => pendingCount(pos), { timeout: 30_000 }).toBe(0);
  });
  await tryShot('pos-close-blind', pos, async () => {
    await nav(pos, 'الوردية');
    await pos.getByRole('button', { name: 'إغلاق الوردية' }).click();
    await expect(pos).toHaveURL(/\/pos\/shift\/close/);
    await expect(pos.locator('body')).not.toContainText('النقد المتوقع');
    await snap(pos, {
      id: 'pos-close-shift-blind-count',
      role: 'cashier',
      desc: 'Close shift, blind count: expected cash hidden, counted-cash pad empty',
    });
    await typeAmount(pos.locator('section'), '100');
    await pos.getByRole('button', { name: 'إظهار النتيجة' }).click();
    await expect(pos.getByTestId('variance')).toBeVisible();
    await snap(pos, {
      id: 'pos-close-shift-revealed',
      role: 'cashier',
      desc: 'Close shift after reveal: expected vs counted and the variance (shortage)',
    });
  });
  await tryShot('pos-close-confirm', pos, async () => {
    await pos.getByRole('button', { name: 'إغلاق الوردية' }).click();
    await pos.waitForTimeout(900);
    if (
      await dialog(pos)
        .isVisible()
        .catch(() => false)
    ) {
      await snap(pos, {
        id: 'pos-close-shift-manager-approval',
        role: 'cashier',
        desc: 'Close shift with a variance: manager approval step',
      });
      await approveWithManager(pos);
    }
    await expect(pos).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
    await expect(pos.getByTestId('report-preview')).toContainText('تقرير Z');
    await settle(pos);
    await snap(pos, {
      id: 'report-shift-z',
      role: 'cashier',
      desc: 'Z report (shift close), 80 mm preview with sales, payments, cash drawer and variance',
      lang: 'spa',
      element: 'report-preview',
    });
  });
  await tryShot('pos-open-shift-after-z', pos, async () => {
    await pos.getByRole('button', { name: 'فتح وردية جديدة' }).click();
    await expect(pos).toHaveURL(/\/pos\/shift\/open/);
    await settle(pos);
    await snap(pos, {
      id: 'pos-open-shift-after-close',
      role: 'cashier',
      desc: 'Open-shift screen right after closing the previous shift',
    });
  });
  await tryShot('pos-orders-empty-fresh-shift', pos, async () => {
    const pad = pos.locator('div[dir="ltr"].grid').filter({ hasText: '⌫' });
    for (const ch of '100') await pad.getByRole('button', { name: ch, exact: true }).click();
    await pos.getByRole('button', { name: 'فتح الوردية' }).click();
    await expect(pos).toHaveURL(/\/pos$/);
    await nav(pos, 'الطلبات');
    await settle(pos);
    await snap(pos, {
      id: 'pos-orders-active-empty',
      role: 'cashier',
      desc: 'Orders page, Active tab on a fresh shift (no open orders: empty state)',
    });
    await nav(pos, 'المبيعات');
    await settle(pos);
    await snap(pos, {
      id: 'pos-sales-empty',
      role: 'cashier',
      desc: 'Recent sales on a fresh shift (empty state)',
    });
    await nav(pos, 'الطاولات');
    await settle(pos);
    await snap(pos, {
      id: 'pos-tables-all-free',
      role: 'cashier',
      desc: 'Tables grid with every table free',
    });
  });

  // ═════════════════ 12. KDS final states ═════════════════
  await tryShot('kds-empty', kds, async () => {
    // every order is paid by now; unfinished tickets stay on the board until the kitchen bumps them
    for (let i = 0; i < 40; i++) {
      const start = kds.getByRole('button', { name: 'ابدأ', exact: true });
      const ready = kds.getByRole('button', { name: 'جاهز', exact: true });
      if ((await start.count()) > 0) await start.first().click();
      else if ((await ready.count()) > 0) await ready.first().click();
      else break;
      await kds.waitForTimeout(150);
    }
    await snap(kds, {
      id: 'kds-board-all-ready',
      role: 'kitchen',
      desc: 'KDS board after the kitchen bumped everything to Ready (paid orders about to clear)',
    });
    const emptied = await expect(ticket(kds))
      .toHaveCount(0, { timeout: 45_000 })
      .then(() => true)
      .catch(() => false);
    if (emptied) {
      await snap(kds, {
        id: 'kds-board-empty',
        role: 'kitchen',
        desc: 'KDS board with no tickets (empty state)',
      });
    } else {
      notCaptured.push({
        id: 'kds-board-empty',
        why: 'tickets that were bumped to Ready stay on the board after their order is paid (see kds-board-all-ready); the empty column state is visible in the Ready column of earlier shots',
      });
    }
    await kds.getByRole('button', { name: 'استرجاع' }).click();
    await expect(kds.getByText('التذاكر المُزالة مؤخرًا')).toBeVisible();
    await snap(kds, {
      id: 'kds-recall-panel-with-tickets',
      role: 'kitchen',
      desc: 'KDS recall panel listing recently removed tickets',
    });
    await kds.keyboard.press('Escape');
  });

  // ═════════════════ 13. Back office with data ═════════════════
  await tryShot('admin-dashboard-data', admin, async () => {
    await admin.goto('/admin');
    await expect(admin.getByText('صافي مبيعات اليوم')).toBeVisible();
    await settle(admin);
    await admin.waitForTimeout(800);
    await snap(admin, {
      id: 'admin-dashboard-with-data',
      role: 'owner',
      desc: "Dashboard with today's sales, trend chart, top items, open shifts",
      vp: 'admin',
    });
  });
  const reports: [string, string, string][] = [
    [
      'sales-summary',
      'Sales summary: daily invoices, discounts, refunds, VAT, net',
      'ملخص المبيعات',
    ],
    ['sales-by-item', 'Sales by item', 'المبيعات حسب الصنف'],
    ['sales-by-category', 'Sales by category', 'المبيعات حسب الفئة'],
    ['payment-methods', 'Payment methods: cash/card receipts and refunds', 'طرق الدفع'],
    ['vat-return', 'VAT return: output VAT, input VAT, net due', 'إقرار ضريبة القيمة المضافة'],
    ['journal', 'General journal: entries with debit/credit lines', 'دفتر اليومية'],
    ['trial-balance', 'Trial balance with the balanced badge', 'ميزان المراجعة'],
    ['profit-loss', 'Profit and loss', 'الأرباح والخسائر'],
  ];
  for (const [slug, desc, title] of reports) {
    await tryShot(`admin-report-${slug}`, admin, async () => {
      await admin.goto(`/admin/reports/${slug}`);
      await expect(admin.getByRole('heading', { name: title }).first()).toBeVisible();
      await settle(admin);
      await admin.waitForTimeout(500);
      await snap(admin, {
        id: `admin-report-${slug}`,
        role: 'owner',
        desc: `${desc} (with data)`,
        vp: 'admin',
      });
    });
  }
  await tryShot('admin-report-print', admin, async () => {
    await admin.goto('/admin/reports/vat-return');
    await settle(admin);
    await admin.emulateMedia({ media: 'print' });
    await snap(admin, {
      id: 'admin-report-vat-return-print-a4',
      role: 'owner',
      desc: 'VAT return in print media (what "Print A4" produces), screen-rendered at 1440 width',
      vp: 'admin',
    });
    await admin.emulateMedia({ media: 'screen' });
    notes.push(
      '- `admin-report-vat-return-print-a4` uses `emulateMedia({media:"print"})` on the page (A4 paper size itself is not emulated in a screenshot).',
    );
  });
  await tryShot('admin-expenses-created', admin, async () => {
    await admin.goto('/admin/expenses');
    await admin.getByRole('button', { name: 'مصروف جديد' }).click();
    await dialog(admin).getByLabel('الإجمالي').fill('115');
    await dialog(admin).getByLabel('التصنيف').selectOption({ index: 1 });
    await dialog(admin).getByLabel('الوصف').fill('مشتريات خضار');
    await snap(admin, {
      id: 'admin-expenses-form-filled',
      role: 'owner',
      desc: 'New expense dialog filled, with the VAT preview (net / VAT split)',
      vp: 'admin',
    });
    await dialog(admin).getByRole('button', { name: 'حفظ' }).click();
    await expect(admin.getByText('تم تسجيل المصروف')).toBeVisible();
    await snap(admin, {
      id: 'admin-expenses-created-toast',
      role: 'owner',
      desc: 'Expense saved: success toast',
      vp: 'admin',
    });
  });
  await tryShot('admin-devices-registered', admin, async () => {
    await admin.goto('/admin/devices');
    await expect(admin.getByText(deviceCode).first()).toBeVisible();
    await settle(admin);
    await snap(admin, {
      id: 'admin-devices-registered',
      role: 'owner',
      desc: 'Devices list with the POS and KDS devices (last seen, sync status)',
      vp: 'admin',
    });
  });
  await tryShot('admin-tables-with-tables', admin, async () => {
    await admin.goto('/admin/tables');
    await settle(admin);
    await snap(admin, {
      id: 'admin-tables-areas-and-tables',
      role: 'owner',
      desc: 'Areas and tables after the run',
      vp: 'admin',
    });
  });
  await tryShot('admin-menu-en-long', admin, async () => {
    await admin.goto('/admin/menu');
    await settle(admin);
  });

  // ═════════════════ finish ═════════════════
  await anonCtx.close();
  await adminCtx.close();
  await posCtx.close();
  await kdsCtx.close();
  writeIndex(notes);
  console.log(`NOT CAPTURED (${notCaptured.length}):`, JSON.stringify(notCaptured, null, 1));
  void KITCHEN_NAME;
  void (null as unknown as BrowserContext);
});
