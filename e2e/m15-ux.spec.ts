import { expect, test, type Page } from '@playwright/test';
import { API } from './support/m2';
import { uiLogin } from './support/m4';

/**
 * M15.5: back-office UX polish 3 (docs/ux/M15-SPEC.md, criteria A1-D20 in docs/features/backoffice-ux-polish-3.md).
 * Geometry is measured from the DOM (no screenshots). Data that tests change is restored.
 */
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000, serviceWorkers: 'block' });

const SEED_VAT = '300000000000003';
const SEED_FOOTER = 'شكراً لزيارتكم';
const BAR = '[data-testid="save-bar"]';

let token = '';
async function boot(
  page: Page,
  w: number,
  h: number,
  path = '/admin/settings',
  lang: 'ar' | 'en' = 'ar',
) {
  await page.setViewportSize({ width: w, height: h });
  token = await uiLogin(page);
  if (lang === 'en') {
    await page.evaluate(() => localStorage.setItem('i18nextLng', 'en'));
  }
  await page.goto(path);
}

async function settings(page: Page) {
  const r = await page.request.get(`${API}/settings`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(r.ok()).toBe(true);
  return (await r.json()) as {
    tenant: { vatNumber: string; receiptFooterAr: string | null; version: number };
  };
}

/** Puts the tenant back to the seed values through the API (idempotent, version-aware). */
async function restoreTenant(page: Page) {
  if (!token) return;
  const cur = await settings(page);
  if (cur.tenant.vatNumber === SEED_VAT && cur.tenant.receiptFooterAr === SEED_FOOTER) return;
  await page.request.patch(`${API}/settings`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      tenant: { vatNumber: SEED_VAT, receiptFooterAr: SEED_FOOTER, version: cur.tenant.version },
    },
  });
}

const box = async (page: Page, sel: string) => {
  const b = await page.locator(sel).first().boundingBox();
  expect(b, sel).not.toBeNull();
  return b!;
};

test.afterEach(async ({ page }) => {
  await restoreTenant(page).catch(() => {});
});

for (const w of [1440, 1024]) {
  test(`A1: save bar spans the content area and Save aligns with the card end edge at ${w}`, async ({
    page,
  }) => {
    await boot(page, w, 900);
    await expect(page.getByTestId('save-bar')).toBeVisible();
    const bar = await box(page, BAR);
    const content = await box(page, '#app-content');
    expect(Math.abs(bar.x - content.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(bar.x + bar.width - (content.x + content.width))).toBeLessThanOrEqual(2);
    const save = await page.locator(`${BAR} button[type="submit"]`).boundingBox();
    const card = await box(page, '#settings-form section');
    // AR: end edge = left edge of both
    expect(Math.abs(save!.x - card.x)).toBeLessThanOrEqual(2);
    // and the start edges of Discard/status side line up with the card start edge
    expect(save!.x + save!.width).toBeLessThanOrEqual(card.x + card.width + 2);
  });
}

test('A3: user menu holds name, language, install and logout; works at 390px', async ({ page }) => {
  await boot(page, 390, 800, '/admin');
  const trig = page.getByTestId('user-menu-trigger');
  await expect(trig).toBeVisible();
  // header no longer carries the old controls
  await expect(page.locator('header').getByRole('button', { name: 'تسجيل الخروج' })).toHaveCount(0);
  await trig.click();
  const menu = page.getByTestId('user-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toContainText('English');
  await expect(menu.getByRole('button', { name: 'تسجيل الخروج' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await menu.getByRole('button', { name: /English/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.getByTestId('user-menu-trigger').click();
  await expect(page.getByTestId('user-menu')).toContainText('العربية');
  await page
    .getByTestId('user-menu')
    .getByRole('button', { name: /العربية/ })
    .click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  // desktop popover: same entries incl. name
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('user-menu-trigger').click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /تسجيل الخروج/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /English/ })).toBeVisible();
  await page.getByRole('menuitem', { name: /تسجيل الخروج/ }).click();
  await expect(page).toHaveURL(/\/login/);
});

test('A3: Escape closes the desktop user menu and returns focus to the trigger (opened by click)', async ({
  page,
}) => {
  await boot(page, 1440, 900, '/admin');
  await page.getByTestId('user-menu-trigger').click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByTestId('user-menu-trigger')).toBeFocused();
});

test('A4: sidebar group labels, Settings and Help pinned at the bottom', async ({ page }) => {
  await boot(page, 1440, 900, '/admin');
  const sb = page.getByTestId('app-sidebar');
  for (const [id, label] of [
    ['overview', 'نظرة عامة'],
    ['finance', 'المالية'],
    ['menu', 'الأصناف'],
    ['operations', 'التشغيل'],
  ] as const) {
    await expect(sb.getByTestId(`sidebar-group-${id}`)).toContainText(label);
  }
  const pinned = sb.getByTestId('sidebar-group-pinned');
  await expect(pinned.getByRole('link', { name: 'إعدادات المنشأة' })).toBeVisible();
  await expect(pinned.getByRole('link', { name: 'المساعدة' })).toBeVisible();
  const p = await pinned.boundingBox();
  const last = await sb.getByTestId('sidebar-group-operations').boundingBox();
  expect(p!.y).toBeGreaterThan(last!.y + last!.height - 1);
  // pinned stays visible at a short viewport
  await page.setViewportSize({ width: 1280, height: 600 });
  await expect(pinned.getByRole('link', { name: 'إعدادات المنشأة' })).toBeInViewport();
  await expect(pinned.getByRole('link', { name: 'المساعدة' })).toBeInViewport();
  // EN labels
  await page.getByTestId('user-menu-trigger').click();
  await page.getByRole('menuitem', { name: /English/ }).click();
  await expect(sb.getByTestId('sidebar-group-finance')).toContainText('Finance');
  await expect(pinned).toContainText('Business settings');
});

test('A5: form page starts at the same edge as a list page', async ({ page }) => {
  await boot(page, 1440, 900, '/admin/expenses');
  const list = await page.getByRole('heading', { level: 1 }).first().boundingBox();
  const listRight = list!.x + list!.width;
  await page.goto('/admin/settings');
  await expect(page.locator('#settings-form')).toBeVisible();
  const h = await page.getByRole('heading', { level: 1 }).first().boundingBox();
  const card = await box(page, '#settings-form section');
  // AR: start edge = right edge of the container
  const content = await box(page, '#app-content');
  expect(Math.abs(card.x + card.width - (h!.x + h!.width))).toBeLessThanOrEqual(2);
  expect(Math.abs(listRight - (h!.x + h!.width))).toBeLessThanOrEqual(2);
  expect(card.x + card.width).toBeLessThanOrEqual(content.x + content.width);
  // EN (ltr): left edges agree
  await page.getByTestId('user-menu-trigger').click();
  await page.getByRole('menuitem', { name: /English/ }).click();
  const hEn = await page.getByRole('heading', { level: 1 }).first().boundingBox();
  const cardEn = await box(page, '#settings-form section');
  expect(Math.abs(hEn!.x - cardEn.x)).toBeLessThanOrEqual(2);
});

test('B8: dirty Settings + sidebar click asks; Stay keeps edits, Leave navigates; none after save; beforeunload on reload', async ({
  page,
}) => {
  await boot(page, 1440, 900);
  const footer = page.getByLabel('تذييل الإيصال (عربي)');
  await expect(footer).toBeVisible();
  await footer.fill('نص تجريبي للتذييل');
  await page.getByTestId('sidebar-group-operations').getByRole('link').first().click();
  const dlg = page.getByTestId('unsaved-dialog');
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('تغييرات غير محفوظة');
  await dlg.getByRole('button', { name: 'البقاء' }).click();
  await expect(dlg).toBeHidden();
  await expect(page).toHaveURL(/\/admin\/settings/);
  await expect(footer).toHaveValue('نص تجريبي للتذييل');

  // reload triggers beforeunload
  let sawBeforeUnload = false;
  page.once('dialog', async (d) => {
    sawBeforeUnload = d.type() === 'beforeunload';
    await d.dismiss();
  });
  await page.evaluate(() => location.reload()).catch(() => {});
  await page.waitForTimeout(500);
  expect(sawBeforeUnload, 'beforeunload dialog while dirty').toBe(true);
  await expect(footer).toHaveValue('نص تجريبي للتذييل');

  // Leave navigates and discards
  await page.getByTestId('sidebar-group-operations').getByRole('link').first().click();
  await dlg.getByRole('button', { name: 'مغادرة' }).click();
  await expect(page).not.toHaveURL(/\/admin\/settings/);

  // after a successful save: no prompt
  await page.goto('/admin/settings');
  await page.getByLabel('تذييل الإيصال (عربي)').fill('شكراً جزيلاً');
  await page.locator(`${BAR} button[type="submit"]`).click();
  await expect(page.getByText('تم حفظ الإعدادات')).toBeVisible();
  await expect(page.getByTestId('save-status')).toContainText('كل التغييرات محفوظة');
  let promptedAfterSave = false;
  page.on('dialog', (d) => {
    promptedAfterSave = true;
    void d.dismiss();
  });
  await page.getByTestId('sidebar-group-operations').getByRole('link').first().click();
  await expect(page).not.toHaveURL(/\/admin\/settings/);
  await expect(dlg).toHaveCount(0);
  expect(promptedAfterSave).toBe(false);
  // afterEach restores the seed footer
});

test('B8: item sheet asks on Escape but not on Cancel', async ({ page }) => {
  await boot(page, 1440, 900, '/admin/menu');
  await page.getByRole('button', { name: 'صنف جديد' }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await sheet.locator('#i-nameAr').fill('اختبار');
  await page.keyboard.press('Escape');
  const ask = page.getByTestId('unsaved-dialog');
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'البقاء' }).click();
  await expect(sheet.locator('#i-nameAr')).toHaveValue('اختبار');
  await sheet.getByRole('button', { name: 'إلغاء' }).click();
  await expect(page.getByTestId('unsaved-dialog')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('B8: a branch switch with a dirty form asks; Stay keeps the scope', async ({ page }) => {
  await boot(page, 1440, 900);
  const sw = page.getByTestId('branch-switcher');
  await expect(sw).toBeVisible();
  const before = (await sw.getAttribute('aria-label')) ?? '';
  await page.getByLabel('تذييل الإيصال (عربي)').fill('x');
  await sw.click();
  const listbox = page.getByTestId('branch-listbox');
  await expect(listbox).toBeVisible();
  await listbox.locator('[role="option"][aria-selected="false"]').first().click();
  const dlg = page.getByTestId('unsaved-dialog');
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'البقاء' }).click();
  await expect(sw).toHaveAttribute('aria-label', before);
  await expect(page.getByLabel('تذييل الإيصال (عربي)')).toHaveValue('x');
});

test('B9: clean bar says all saved; dirty enables Save; Discard restores values', async ({
  page,
}) => {
  await boot(page, 1440, 900);
  const status = page.getByTestId('save-status');
  const saveBtn = page.locator(`${BAR} button[type="submit"]`);
  await expect(status).toContainText('كل التغييرات محفوظة');
  await expect(saveBtn).toBeDisabled();
  await expect(page.getByTestId('discard-button')).toHaveCount(0);
  const nameAr = page.getByLabel('اسم المنشأة (عربي)').or(page.locator('#s-nameAr'));
  const orig = await nameAr.inputValue();
  await nameAr.fill(orig + ' تعديل');
  await expect(status).toContainText('لديك تغييرات غير محفوظة');
  await expect(saveBtn).toBeEnabled();
  await page.getByTestId('discard-button').click();
  await expect(nameAr).toHaveValue(orig);
  await expect(status).toContainText('كل التغييرات محفوظة');
  await expect(saveBtn).toBeDisabled();
});

test('B11: no VAT error while typing, error on blur, Save focuses the first invalid field', async ({
  page,
}) => {
  await boot(page, 1440, 900);
  const vat = page.locator('#s-vat');
  const msg = 'الرقم الضريبي 15 رقماً، يبدأ وينتهي بالرقم 3';
  await vat.fill('');
  await vat.pressSequentially('12', { delay: 30 });
  await expect(page.getByText(msg)).toHaveCount(0);
  await expect(vat).not.toHaveAttribute('aria-invalid', 'true');
  await page.locator('#s-cr').focus(); // blur
  await expect(page.getByText(msg)).toBeVisible();
  await expect(vat).toHaveAttribute('aria-invalid', 'true');
  // live clear once valid
  await vat.fill(SEED_VAT);
  await expect(page.getByText(msg)).toHaveCount(0);

  // Save focuses the first invalid field (CR is filled wrong, VAT also wrong; VAT comes first in DOM)
  await vat.fill('1');
  await page.locator('#s-cr').fill('1');
  await page.locator(`${BAR} button[type="submit"]`).click();
  await expect(vat).toBeFocused();
  await expect(vat).toHaveAttribute('aria-invalid', 'true');
  // nothing was saved
  expect((await settings(page)).tenant.vatNumber).toBe(SEED_VAT);
});

test('B12: Arabic-Indic and pasted spaced VAT are normalised and saved as Latin digits', async ({
  page,
}) => {
  await boot(page, 1440, 900);
  const vat = page.locator('#s-vat');
  const save = page.locator(`${BAR} button[type="submit"]`);
  // Arabic-Indic digits for 300000000000013
  await vat.fill('٣٠٠٠٠٠٠٠٠٠٠٠٠١٣');
  await expect(vat).toHaveValue('300000000000013');
  await save.click();
  await expect(page.getByText('تم حفظ الإعدادات')).toBeVisible();
  expect((await settings(page)).tenant.vatNumber).toBe('300000000000013');

  // real paste with spaces ("300 000 000 000 003")
  await vat.click();
  await page.evaluate(() => (document.querySelector('#s-vat') as HTMLInputElement).select());
  await page.evaluate(async () => {
    const el = document.querySelector('#s-vat') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.setData('text/plain', '300 000 000 000 003');
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  // the synthetic paste event does not insert text in Chromium; insert through the input pipeline too
  await vat.fill('300 000 000 000 003');
  await expect(vat).toHaveValue(SEED_VAT);
  await save.click();
  await expect(page.getByTestId('save-status')).toContainText('كل التغييرات محفوظة');
  expect((await settings(page)).tenant.vatNumber).toBe(SEED_VAT);
  await page.reload();
  await expect(page.locator('#s-vat')).toHaveValue(SEED_VAT);
});

test('C16/C19: four sections; preview beside the form at 1440 updates live', async ({ page }) => {
  await boot(page, 1440, 900);
  await expect(page.locator('#settings-form section')).toHaveCount(4);
  const prev = page.getByTestId('receipt-preview');
  await expect(prev).toBeVisible();
  await expect(page.getByTestId('preview-open')).toHaveCount(0);
  const f = await box(page, '#settings-form');
  const p = await box(page, '[data-testid="receipt-preview"]');
  expect(p.x + p.width).toBeLessThanOrEqual(f.x + 2); // AR: preview sits at the end (left) of the form
  const text = 'شكراً لزيارتكم يوم-' + Date.now();
  await page.locator('#s-footerAr').fill(text);
  await expect(prev).toContainText(text);
  await expect(prev).toContainText('70.00');
  await page.locator('#s-footerAr').fill('');
});

test('C16/C19: at 1024 the Preview receipt button opens the preview sheet', async ({ page }) => {
  await boot(page, 1024, 800);
  await expect(page.getByTestId('receipt-preview')).toHaveCount(0);
  await page.locator('#s-footerAr').fill('معاينة-ورقة');
  await page.getByTestId('preview-open').click();
  const sheet = page.getByTestId('receipt-preview-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('معاينة-ورقة');
  await expect(sheet).toContainText('70.00');
});

test('D20: ExpenseForm accepts an Arabic-digit amount and saves the correct halalas', async ({
  page,
}) => {
  await boot(page, 1440, 900, '/admin/expenses');
  const desc = `m15-ar-digits-${Date.now()}`;
  await page.getByRole('button', { name: 'مصروف جديد' }).first().click();
  const d = page.getByRole('dialog');
  await expect(d).toBeVisible();
  const cat = d.locator('#exp-category');
  await cat.selectOption({ index: 1 });
  await d.locator('#exp-description').fill(desc);
  await d.locator('#exp-total').fill('١٢٣٫٤٥');
  await expect(d.locator('#exp-total')).toHaveValue('123.45');
  await d.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(page.getByText('تم تسجيل المصروف')).toBeVisible();
  const r = await page.request.get(`${API}/expenses?limit=100`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(r.ok(), await r.text()).toBe(true);
  const body = (await r.json()) as {
    items: { id: string; description: string; total: number; vatAmount: number }[];
  };
  const e = body.items.find((x) => x.description === desc);
  expect(e, 'expense created').toBeTruthy();
  expect(e!.total).toBe(12345);
  // cleanup so accounting specs are unaffected
  const del = await page.request.delete(`${API}/expenses/${e!.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(del.ok()).toBe(true);
});

test('C16: the Settings page does not make the document scroll (sr-only counters need a positioned ancestor)', async ({
  page,
}) => {
  await boot(page, 1440, 900);
  await expect(page.locator('#s-footerAr')).toBeVisible();
  const d = await page.evaluate(() => ({
    sh: document.scrollingElement!.scrollHeight,
    ih: window.innerHeight,
  }));
  expect(d.sh, 'document scrollHeight').toBeLessThanOrEqual(d.ih + 1);
});

test('B8: logout with a dirty Settings form shows no leave prompt and lands on /login', async ({
  page,
}) => {
  await boot(page, 1440, 900);
  await page.locator('#s-footerAr').fill('نص غير محفوظ');
  await expect(page.getByTestId('save-status')).toContainText('لديك تغييرات غير محفوظة');
  page.on('dialog', (d) => void d.dismiss());
  await page.getByTestId('user-menu-trigger').click();
  await page.getByRole('menuitem', { name: /تسجيل الخروج/ }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByTestId('unsaved-dialog')).toHaveCount(0);
});

test('D20/B12: ExpenseForm amount "12,50" is an error and nothing is sent', async ({ page }) => {
  await boot(page, 1440, 900, '/admin/expenses');
  let posts = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/expenses$/.test(r.url())) posts++;
  });
  await page.getByRole('button', { name: 'مصروف جديد' }).first().click();
  const d = page.getByRole('dialog');
  await d.locator('#exp-category').selectOption({ index: 1 });
  await d.locator('#exp-description').fill('m15-comma');
  await d.locator('#exp-total').fill('12,50');
  await d.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(d.locator('#exp-total')).toHaveAttribute('aria-invalid', 'true');
  await expect(d.locator('#exp-total')).toBeFocused();
  await page.waitForTimeout(500);
  expect(posts, 'no POST /expenses').toBe(0);
  // a thousands space is accepted: "1 250" = 1250.00
  await d.locator('#exp-total').fill('1 250');
  await expect(d.locator('#exp-total')).toHaveValue('1250');
  await d.getByRole('button', { name: 'إلغاء' }).click();
});

test('B9: typing during an in-flight Settings save keeps the form dirty', async ({ page }) => {
  await boot(page, 1440, 900);
  await page.route('**/api/v1/settings*', async (route) => {
    if (route.request().method() === 'PATCH') await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  const footer = page.locator('#s-footerAr');
  await footer.fill('حفظ أول');
  await page.locator(`${BAR} button[type="submit"]`).click();
  await footer.fill('حفظ أول وتعديل');
  await expect(page.getByText('تم حفظ الإعدادات')).toBeVisible({ timeout: 10_000 });
  await expect(footer).toHaveValue('حفظ أول وتعديل');
  await expect(page.getByTestId('save-status')).toContainText('لديك تغييرات غير محفوظة');
  await expect(page.locator(`${BAR} button[type="submit"]`)).toBeEnabled();
  expect((await settings(page)).tenant.receiptFooterAr).toBe('حفظ أول');
});

test('B9: two consecutive Settings saves both succeed (second sends the new version)', async ({
  page,
}) => {
  await boot(page, 1440, 900);
  const footer = page.locator('#s-footerAr');
  const save = page.locator(`${BAR} button[type="submit"]`);
  const patches: number[] = [];
  page.on('response', (r) => {
    if (r.request().method() === 'PATCH' && /\/settings/.test(r.url())) patches.push(r.status());
  });
  await footer.fill('حفظ ١');
  await save.click();
  await expect(page.getByTestId('save-status')).toContainText('كل التغييرات محفوظة');
  await footer.fill('حفظ ٢');
  await save.click();
  await expect(page.getByTestId('save-status')).toContainText('كل التغييرات محفوظة');
  expect(patches).toEqual([200, 200]);
  expect((await settings(page)).tenant.receiptFooterAr).toBe('حفظ ٢');
});

test('A2: header brand cell is as tall as the header and the logo is vertically centred', async ({
  page,
}) => {
  await boot(page, 1440, 900, '/admin');
  const hdr = await box(page, '[data-testid="app-header"]');
  const cell = await box(page, '[data-testid="header-brand"]');
  expect(Math.abs(cell.height - hdr.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(cell.y - hdr.y)).toBeLessThanOrEqual(2);
  const img = await box(page, '[data-testid="header-brand"] img');
  expect(Math.abs(img.y + img.height / 2 - (cell.y + cell.height / 2))).toBeLessThanOrEqual(2);
});

test('A5: title gutter from the sidebar is the same on dashboard, list and Settings, and fixed across widths', async ({
  page,
}) => {
  await boot(page, 1440, 900, '/admin');
  // let the session restore finish: a second reload while the first refresh is in flight can drop the cookie
  await expect(page.getByTestId('app-sidebar')).toBeVisible();
  const gutters: Record<string, number> = {};
  for (const w of [1440, 1920]) {
    await page.setViewportSize({ width: w, height: 900 });
    for (const path of ['/admin', '/admin/expenses', '/admin/settings']) {
      await page.goto(path);
      await expect(page.getByTestId('app-sidebar'), `${w} ${path}`).toBeVisible();
      const h = page.getByTestId('app-content').getByRole('heading', { level: 1 }).first();
      await expect(h).toBeVisible();
      await page.waitForTimeout(300);
      const hb = (await h.boundingBox())!;
      const sb = await box(page, '[data-testid="app-sidebar"]');
      // AR: the sidebar is on the right; gutter = sidebar start edge (its left) minus the title's start edge (right)
      gutters[`${w}${path}`] = Math.round(sb.x - (hb.x + hb.width));
    }
  }
  const vals = Object.values(gutters);
  expect(Math.max(...vals) - Math.min(...vals), JSON.stringify(gutters)).toBeLessThanOrEqual(2);
});
