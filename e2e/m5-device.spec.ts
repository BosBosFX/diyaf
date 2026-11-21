import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import {
  PASSWORD,
  cashierLoginAndOpenShift,
  listInvoices,
  pendingCount,
  registerPosDevice,
} from './support/m2';
import { fmt, uiLogin } from './support/m4';
import { closeShift, payWaters, polishShot } from './support/m5';

/**
 * M5 device lifecycle (ARCHITECTURE §14.5, §14.6):
 * - "Reset this device" on /device-setup: blocked while unsynced, blocked while a shift is open,
 *   wrong password refused, success returns to registration and a new registration works
 * - the server forgets the device token (demo reset): the tablet lands on /device-revoked, not a broken screen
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

test('Reset this device: blocked (unsynced, open shift), wrong password, success, re-register', async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  const code = await registerPosDevice(page, 'كاشير إعادة التعيين');
  await cashierLoginAndOpenShift(page, '200');

  // a sale whose push cannot reach the server stays in the outbox
  await page.route('**/api/v1/sync/push', (r) => r.abort());
  const due = await payWaters(page, 1);
  await expect.poll(() => pendingCount(page)).toBeGreaterThan(0);

  // X1: a reload keeps the cashier signed in (and /login would bounce to /pos), so lock the screen first
  await page.getByRole('button', { name: 'قفل' }).click();
  await expect(page).toHaveURL(/\/pin/);
  const adminToken = await uiLogin(page); // full reload: the outbox lives in IndexedDB
  const adminTokenFn = () => adminToken;
  await page.goto('/device-setup');
  const card = page.getByTestId('device-card');
  await expect(card).toContainText(code);
  const resetBtn = card.getByRole('button', { name: 'إعادة تعيين هذا الجهاز' });
  await expect(resetBtn).toBeDisabled();
  await expect(card.getByRole('alert')).toContainText('لم تُزامَن');
  await polishShot(page, 'device-reset-blocked-unsynced');

  // let it sync, then the open shift is what blocks
  await page.unroute('**/api/v1/sync/push');
  await page.goto('/pin');
  await expect
    .poll(async () => (await listInvoices(request, adminTokenFn(), code)).length, {
      timeout: 60_000,
    })
    .toBe(1);
  await page.goto('/device-setup');
  await expect(resetBtn).toBeDisabled();
  await expect(card.getByRole('alert')).toContainText('وردية مفتوحة');
  await polishShot(page, 'device-reset-blocked-open-shift');

  // close the shift with a Z report (counted = float + the cash we took, change excluded)
  await page.goto('/pin');
  await cashierLoginAndOpenShiftAgain(page);
  await closeShift(page, fmt(20000 + Math.round(Number(due) * 100)));
  // the shift close reached the server (the report screen has no sync pill)
  await expect
    .poll(
      async () =>
        Number(
          (
            await sql(
              `select count(*) n from shifts s join devices d on d.id = s.device_id where d.code = $1 and s.status = 'open'`,
              [code],
            )
          ).rows[0].n,
        ),
      { timeout: 60_000 },
    )
    .toBe(0);

  // X1: lock the screen (the PIN session survives reloads); the owner's cookie session is what remains
  await page.getByRole('button', { name: 'فتح وردية جديدة' }).click();
  await page.getByRole('button', { name: 'قفل' }).click();
  await expect(page).toHaveURL(/\/pin/);
  await page.goto('/login?next=/device-setup');
  // already signed in as the owner: `next` is honoured (allow-listed) and lands on device setup
  await expect(page).toHaveURL(/\/device-setup/);
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(resetBtn).toBeEnabled();
  await polishShot(page, 'device-reset-card');

  // wrong password: refused, still registered
  await resetBtn.click();
  const d = page.getByRole('dialog');
  await expect(d).toContainText(code);
  await d.getByLabel('كلمة مرور المسؤول').fill('definitely-wrong');
  await d.getByRole('button', { name: 'إعادة التعيين' }).click();
  await expect(d.getByRole('alert')).toContainText('كلمة المرور غير صحيحة');
  await polishShot(page, 'device-reset-wrong-password');
  await expect(card).toContainText(code);

  // right password: wiped, registration form shown, a new registration gets a new code
  await d.getByLabel('كلمة مرور المسؤول').fill(PASSWORD);
  await d.getByRole('button', { name: 'إعادة التعيين' }).click();
  await expect(page.getByText('تمت إعادة تعيين الجهاز')).toBeVisible();
  await expect(page.getByLabel('اسم الجهاز')).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.getByLabel('اسم الجهاز').fill('كاشير بعد التعيين');
  await page.getByRole('button', { name: 'تسجيل الجهاز' }).click();
  const ok = page.getByText(/تم تسجيل الجهاز بالرمز/);
  await expect(ok).toBeVisible();
  const newCode = /بالرمز\s*(\S+)/.exec((await ok.textContent()) ?? '')?.[1]?.replace(/[.،]$/, '');
  expect(newCode).toBeTruthy();
  expect(newCode).not.toBe(code);
  await page.getByRole('button', { name: 'متابعة إلى شاشة الدخول' }).click();
  await expect(page).toHaveURL(/\/pin/);
  await expect(page.getByRole('button', { name: 'أحمد الحربي' })).toBeVisible({ timeout: 20_000 });
  // the old device is revoked on the server
  const devices = await sql('select code, revoked_at from devices where code = $1', [code]);
  expect(devices.rows[0]?.revoked_at, `${code} revoked server-side`).toBeTruthy();
});

test('server forgets the device token: tablet lands on /device-revoked and can register again', async ({
  page,
}) => {
  const code = await registerPosDevice(page, 'كاشير بعد المسح');
  await expect(page.getByRole('button', { name: 'أحمد الحربي' })).toBeVisible({ timeout: 20_000 });
  // simulates demo:reset: the token the tablet holds is no longer known to the server
  const r = await sql(`update devices set token_hash = 'wiped-' || id::text where code = $1`, [
    code,
  ]);
  expect(r.rowCount).toBe(1);
  await page.reload(); // first pull / staff refresh answers 401 UNAUTHENTICATED
  await expect(page).toHaveURL(/\/device-revoked/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'تم إيقاف هذا الجهاز' })).toBeVisible();
  await expect(page.getByText('لم يعد هذا الجهاز مسجّلاً على الخادم')).toBeVisible();
  await polishShot(page, 'device-revoked-after-wipe');
  await page.getByRole('link', { name: /إعادة تسجيل هذا الجهاز/ }).click();
  // admin-only route: sign in, then register again
  await uiLogin(page).catch(() => undefined);
  await page.goto('/device-setup');
  await page.getByLabel('اسم الجهاز').fill('كاشير بعد المسح 2');
  await page.getByRole('button', { name: 'تسجيل الجهاز' }).click();
  await expect(page.getByText(/تم تسجيل الجهاز بالرمز/)).toBeVisible();
  await page.getByRole('button', { name: 'متابعة إلى شاشة الدخول' }).click();
  await expect(page).toHaveURL(/\/pin/);
  await expect(page.getByRole('button', { name: 'أحمد الحربي' })).toBeVisible({ timeout: 20_000 });
});

async function cashierLoginAndOpenShiftAgain(page: Page) {
  // the shift is already open: PIN in, land on the sell screen
  const { CASHIER_NAME, CASHIER_PIN, pressPin } = await import('./support/m2');
  await page.getByRole('button', { name: CASHIER_NAME }).click();
  await pressPin(page, CASHIER_PIN);
  await expect(page).toHaveURL(/\/pos$/);
}
