import { test, expect, type Page } from '@playwright/test';
import {
  MANAGER_NAME,
  MANAGER_PIN,
  adminTokenOf,
  cashierLoginAndOpenShift,
  CASHIER_NAME,
  CASHIER_PIN,
  pressPin,
  registerPosDevice,
  typeAmount,
} from './support/m2';
import { apiGet, dialog, noRawKeys, sendDineInOrder, ticket } from './support/m3';

/** Review regressions: decision #95 (blind-count reveal persists, recount needs a manager) and #94 (KDS on a POS device). */

test.use({ viewport: { width: 1280, height: 1400 }, actionTimeout: 15_000 });
test.setTimeout(240_000);

const nav = (page: Page) => page.getByRole('navigation', { name: 'أقسام نقطة البيع' });

async function cashierRelogin(page: Page) {
  const tile = page.getByRole('button', { name: CASHIER_NAME });
  await tile.or(page.getByTestId('sync-pill')).first().waitFor();
  if (await tile.isVisible()) {
    await tile.click();
    await pressPin(page, CASHIER_PIN);
  }
  await expect(page).toHaveURL(/\/pos/);
}

async function expectRevealed(page: Page) {
  await expect(page.getByTestId('variance')).toHaveAttribute('data-variance', '-1000');
  await expect(page.locator('section')).toContainText('90.00');
  await expect(page.locator('section')).toContainText('100.00');
  await expect(page.getByTestId('count-display')).toHaveCount(0);
}

test('#95 leaving or reloading the close screen keeps the reveal; recount (even to the exact figure) needs a manager PIN; Z variance 0', async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await registerPosDevice(page, 'كاشير M3 إعادة عد');
  await cashierLoginAndOpenShift(page, '100');
  const token = adminTokenOf(page);

  await nav(page).getByText('الوردية').click();
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await typeAmount(page.locator('section'), '90');
  await page.getByRole('button', { name: 'إظهار النتيجة' }).click();
  await expectRevealed(page);

  // (a) leave through the nav and come back: still revealed, not a blank pad
  await nav(page).getByText('الوردية').click();
  await expect(page).toHaveURL(/\/pos\/shift$/);
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await expectRevealed(page);

  // (b) reload (session is in memory: PIN again), then back to the close screen
  await page.reload();
  await cashierRelogin(page);
  await nav(page).getByText('الوردية').click();
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await expectRevealed(page);
  await noRawKeys(page);

  // recount: a wrong manager PIN is refused and the reveal stays
  await page.getByRole('button', { name: 'إعادة العد' }).click();
  const d = dialog(page);
  await expect(d.getByText('موافقة المدير لإعادة العد')).toBeVisible();
  await d.getByRole('button', { name: new RegExp(MANAGER_NAME) }).click();
  await pressPin(page, '0000', d);
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByTestId('count-display')).toHaveCount(0);
  // the right PIN opens the blank count
  await pressPin(page, MANAGER_PIN, dialog(page));
  await expect(page.getByTestId('count-display')).toBeVisible();

  // recount to exactly the expected figure: variance 0 but still a recount => needs the manager PIN
  await typeAmount(page.locator('section'), '100');
  await page.getByRole('button', { name: 'إظهار النتيجة' }).click();
  await expect(page.getByTestId('variance')).toHaveAttribute('data-variance', '0');
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  // The manager approved the recount a moment ago; if the close still asks, a wrong PIN must be refused first.
  if (await dialog(page).isVisible()) {
    await dialog(page)
      .getByRole('button', { name: new RegExp(MANAGER_NAME) })
      .click();
    await pressPin(page, '0000', dialog(page));
    await expect(page).toHaveURL(/\/pos\/shift\/close/);
    await pressPin(page, MANAGER_PIN, dialog(page));
  }
  await expect(page).toHaveURL(/\/pos\/shift\/report\/[^/]+\?kind=z/);
  const shiftId = /\/report\/([^/?]+)/.exec(page.url())![1]!;
  const text = await page.getByTestId('report-preview').innerText();
  expect(/الفرق[\s\S]*?(-?\d+\.\d{2})/.exec(text)![1]).toBe('0.00');

  type Detail = {
    shift: { status: string; variance: number | null; closeApprovedBy: string | null };
  };
  await expect
    .poll(async () => (await apiGet<Detail>(request, token, `/shifts/${shiftId}`)).shift.status, {
      timeout: 30_000,
    })
    .toBe('closed');
  const det = await apiGet<Detail>(request, token, `/shifts/${shiftId}`);
  expect(det.shift.variance).toBe(0);
  expect(det.shift.closeApprovedBy).toBeNull(); // by design: stored only when variance != 0

  // the reveal is gone with the close: the next shift starts with a blank count
  await page.getByRole('button', { name: 'فتح وردية جديدة' }).click();
  const pad = page.locator('div[dir="ltr"].grid').filter({ hasText: '⌫' });
  for (const ch of '20') await pad.getByRole('button', { name: ch, exact: true }).click();
  await page.getByRole('button', { name: 'فتح الوردية' }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await nav(page).getByText('الوردية').click();
  await page.getByRole('button', { name: 'إغلاق الوردية' }).click();
  await expect(page.getByTestId('count-display')).toBeVisible();
});

test('#94 /kds opened on a POS-registered device shows tickets and bump works', async ({
  page,
  context,
}) => {
  const code = await registerPosDevice(page, 'كاشير M3 مطبخ مشترك');
  await cashierLoginAndOpenShift(page, '100');
  const mine = new RegExp(`${code}-\\d+`);
  await sendDineInOrder(page, { table: 'T6', modifiers: false });

  // second tab of the same device: manager signs in, then client-side navigation to /kds
  const tab = await context.newPage();
  await tab.goto('/pin');
  await tab.getByRole('button', { name: new RegExp(MANAGER_NAME) }).click();
  await pressPin(tab, MANAGER_PIN);
  await expect(tab).toHaveURL(/\/pos/);
  await tab.evaluate(() => {
    history.pushState({}, '', '/kds');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(tab.getByRole('heading', { name: 'شاشة المطبخ' })).toBeVisible();
  await expect(tab.getByTestId('kds-connection')).toHaveAttribute('data-state', 'open', {
    timeout: 20_000,
  });
  await expect(ticket(tab, mine)).toHaveCount(1, { timeout: 20_000 });
  await ticket(tab, mine).getByRole('button', { name: 'ابدأ', exact: true }).click();
  await expect(
    tab.getByTestId('kds-col-preparing').getByTestId('kds-ticket').filter({ hasText: mine }),
  ).toHaveCount(1);
  await expect(page.getByTestId('kitchen-badge').first()).toHaveAttribute(
    'data-state',
    'preparing',
    { timeout: 15_000 },
  );
});
