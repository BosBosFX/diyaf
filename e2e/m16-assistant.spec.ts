import { expect, test, type Page } from '@playwright/test';
import { API } from './support/m2';
import { MANAGER_PASSWORD, api, uiLogin } from './support/m4';
import { overflowProblem } from './support/m9';
import { JEDDAH_EMAIL, JEDDAH_PASSWORD } from './support/m13';

/**
 * M16.3 (ARCHITECTURE 21.12): the «اسأل ضياف» assistant on the fake provider (no network). The e2e API
 * runs with AI_ASK_RATE_LIMIT=1000 and a test master key (playwright.config.ts); the demo tenant is on the
 * fake model. Tests that change AI config restore it in a finally block.
 */
test.setTimeout(180_000);
test.use({ actionTimeout: 15_000, viewport: { width: 1440, height: 900 } });

const PLATFORM_EMAIL = 'e2e-admin@diyaf.test';
const PLATFORM_PASSWORD = 'E2e-platform-admin-2026';
const lang = (p: Page, l: 'ar' | 'en') =>
  p.evaluate((x) => localStorage.setItem('diyaf.lang', x), l);
const settle = (p: Page) => p.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
const panel = (p: Page) => p.getByTestId('assistant-panel');

async function openPanel(p: Page) {
  await p.getByTestId('assistant-launcher').click();
  await expect(panel(p)).toBeVisible();
}

/** Taps the first chip and waits for the streamed answer to finish (the stop button goes away). */
async function tapChip(p: Page) {
  const ask = p.waitForResponse((r) => r.url().includes('/api/v1/ai/ask') && r.status() === 200);
  await panel(p).getByTestId('assistant-chip').first().click();
  await ask;
  await expect(panel(p).getByTestId('assistant-reply').last()).toBeVisible();
  await expect(panel(p).getByTestId('assistant-stop')).toHaveCount(0, { timeout: 30_000 });
}

async function platformLogin(p: Page) {
  await p.goto('/platform/login');
  await p.locator('#platform-email').fill(PLATFORM_EMAIL);
  await p.locator('#platform-password').fill(PLATFORM_PASSWORD);
  await p.locator('button[type="submit"]').click();
  await expect(p).toHaveURL(/\/platform(\/)?$/);
}

for (const l of ['ar', 'en'] as const) {
  test(`owner (${l}): chip -> streamed answer + chart, follow-up chips, offline disables the composer`, async ({
    page,
    context,
  }) => {
    await uiLogin(page);
    await lang(page, l);
    await page.goto('/admin');
    await settle(page);
    await openPanel(page);
    await expect(panel(page).getByTestId('assistant-scope')).toBeVisible();
    await tapChip(page);
    const reply = panel(page).getByTestId('assistant-reply').last();
    await expect(reply.getByTestId('answer-text')).toContainText(/\d/);
    await expect(reply.getByTestId('ai-chart')).toBeVisible();
    await expect(panel(page).getByTestId('assistant-followups')).toBeVisible();
    expect(
      await panel(page).getByTestId('assistant-followups').getByRole('button').count(),
    ).toBeGreaterThan(0);
    expect(await overflowProblem(page)).toBeNull();

    // the stream is delivered once per tap: a second tap makes exactly one more ask request
    let asks = 0;
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/ai/ask') && r.method() === 'POST') asks++;
    });
    await panel(page).getByTestId('assistant-followups').getByRole('button').first().click();
    await expect(panel(page).getByTestId('assistant-reply')).toHaveCount(2, { timeout: 30_000 });
    await expect(panel(page).getByTestId('assistant-stop')).toHaveCount(0, { timeout: 30_000 });
    expect(asks).toBe(1);

    // offline: the note shows, the composer is disabled and no request is made
    await context.setOffline(true);
    try {
      await expect(panel(page).getByTestId('assistant-offline')).toBeVisible();
      await expect(panel(page).getByTestId('assistant-input')).toBeDisabled();
      await expect(panel(page).getByTestId('assistant-send')).toBeDisabled();
      expect(asks).toBe(1);
    } finally {
      await context.setOffline(false);
    }
    await expect(panel(page).getByTestId('assistant-offline')).toHaveCount(0);
    await expect(panel(page).getByTestId('assistant-input')).toBeEnabled();
  });
}

test('owner: the chart total equals the sales summary report (same tool, same numbers)', async ({
  page,
  request,
}) => {
  const token = await uiLogin(page);
  await page.goto('/admin');
  await settle(page);
  await openPanel(page);
  const ask = page.waitForResponse((r) => r.url().includes('/api/v1/ai/ask') && r.status() === 200);
  await panel(page).getByTestId('assistant-chip').first().click();
  const body = await (await ask).text();
  await expect(panel(page).getByTestId('assistant-stop')).toHaveCount(0, { timeout: 30_000 });
  const chart = body
    .split('\n\n')
    .map((b) => b.split('\n').find((x) => x.startsWith('data: ')))
    .filter(Boolean)
    .map(
      (x) =>
        JSON.parse(x!.slice(6)) as {
          type: string;
          chart?: {
            tool: string;
            metric: string;
            period: { from: string; to: string };
            points: { value: number }[];
          };
        },
    )
    .find((e) => e.type === 'chart')?.chart;
  expect(chart, 'a chart event was streamed').toBeTruthy();
  expect(chart!.tool).toBe('get_sales_summary');
  expect(chart!.metric).toBe('net_sales');
  expect(chart!.points.length).toBeGreaterThan(0);
  const rep = await api<{ totals: { netSales: number } }>(
    request,
    token,
    `/reports/sales-summary?from=${chart!.period.from}&to=${chart!.period.to}`,
  );
  expect(chart!.points.reduce((s, p) => s + p.value, 0)).toBe(rep.totals.netSales);
});

test('dashboard: the daily insight card shows (AR) and (EN)', async ({ page }) => {
  await uiLogin(page);
  for (const l of ['ar', 'en'] as const) {
    await lang(page, l);
    await page.goto('/admin');
    await settle(page);
    await expect(page.getByTestId('insight-card')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('insight-highlight').first()).toBeVisible();
    expect(await overflowProblem(page), `insight ${l}`).toBeNull();
  }
});

test("a branch admin's panel is scoped to their branch and answers only for it", async ({
  page,
}) => {
  const token = await uiLogin(page, JEDDAH_EMAIL, JEDDAH_PASSWORD);
  await page.goto('/admin');
  await settle(page);
  await openPanel(page);
  await expect(panel(page).getByTestId('assistant-scope')).toContainText('جدة');
  const ask = page.waitForResponse((r) => r.url().includes('/api/v1/ai/ask') && r.status() === 200);
  await panel(page).getByTestId('assistant-chip').first().click();
  const text = await (await ask).text();
  await expect(panel(page).getByTestId('assistant-stop')).toHaveCount(0, { timeout: 30_000 });
  expect(text).not.toMatch(/الرياض|Riyadh/);
  const st = await api<{ tools: string[] }>(page.request, token, '/ai/status');
  expect(st.tools).not.toContain('compare_branches');
});

test('manager of Riyadh (bound) panel shows their branch; chips never include a branch comparison', async ({
  page,
}) => {
  await uiLogin(page, 'manager@diyaf.demo', MANAGER_PASSWORD);
  await page.goto('/admin');
  await settle(page);
  await openPanel(page);
  await expect(panel(page).getByTestId('assistant-scope')).toContainText('الرياض');
  const chips = await panel(page).getByTestId('assistant-chip').allTextContents();
  expect(chips.length).toBeGreaterThan(0);
  expect(chips.join(' ')).not.toContain('قارن بين الفروع');
});

test('platform admin: sets a provider key (masked afterwards), removes it, edits a price', async ({
  page,
}) => {
  await platformLogin(page);
  await page.goto('/platform/ai');
  const openai = page.locator('[data-testid="ai-provider"][data-slug="openai"]');
  await expect(openai).toBeVisible();
  const SECRET = 'sk-e2e-SECRET-1234567890-wxyz';
  await openai.getByTestId('ai-key-open').click();
  await page.locator('#ai-key-input').fill(SECRET);
  await page.getByTestId('ai-key-save').click();
  await expect(page.getByTestId('ai-key-dialog')).toHaveCount(0);
  const chip = openai.getByTestId('ai-key-chip');
  await expect(chip).toContainText('wxyz');
  await page.reload();
  await expect(page.locator('body')).not.toContainText(SECRET);
  expect(await page.content()).not.toContain(SECRET);
  await expect(
    page.locator('[data-testid="ai-provider"][data-slug="openai"]').getByTestId('ai-key-chip'),
  ).toContainText('wxyz');
  // remove it again (also the confirm flow): the chip goes away
  const prov = () => page.locator('[data-testid="ai-provider"][data-slug="openai"]');
  await prov().getByRole('button', { name: 'إزالة المفتاح' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'إزالة المفتاح' }).click();
  await expect(prov().getByTestId('ai-key-chip')).toHaveCount(0);

  // price edit
  const row = page
    .locator('[data-testid="ai-provider"][data-slug="openai"]')
    .getByTestId('ai-model-row')
    .first();
  await row.getByRole('button', { name: 'تعديل' }).click();
  const input = page.locator('#ai-m-inputMicrosPerM');
  await expect(input).toBeVisible();
  const before = await input.inputValue();
  const next = (Number(before) + 1).toFixed(2);
  await input.fill(next);
  await page.locator('#ai-model-form').getByRole('button', { name: 'حفظ' }).click();
  await expect(page.locator('#ai-model-form')).toHaveCount(0);
  await expect(row).toContainText(next.replace(/\.?0+$/, ''));
  // restore
  await row.getByRole('button', { name: 'تعديل' }).click();
  await page.locator('#ai-m-inputMicrosPerM').fill(before);
  await page.locator('#ai-model-form').getByRole('button', { name: 'حفظ' }).click();
  await expect(page.locator('#ai-model-form')).toHaveCount(0);
});

test('platform admin turns a tenant AI off: the owner loses the launcher; back on restores it', async ({
  browser,
}) => {
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await adminCtx.newPage();
  const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const owner = await ownerCtx.newPage();
  const setEnabled = async (on: boolean) => {
    await platformLogin(admin);
    await admin
      .getByRole('link')
      .filter({ hasText: /Diyaf|ضياف|مطعم|Demo/ })
      .first()
      .click()
      .catch(() => {});
    await expect(admin).toHaveURL(/\/platform\/tenants\//);
    const sw = admin.locator('#tenant-ai-enabled');
    await expect(sw).toBeVisible();
    if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click();
    await admin.getByRole('button', { name: 'حفظ' }).last().click();
    await expect(admin.locator('#tenant-ai-enabled')).toHaveAttribute('aria-checked', String(on));
  };
  try {
    await uiLogin(owner);
    await owner.goto('/admin');
    await expect(owner.getByTestId('assistant-launcher')).toBeVisible();
    await setEnabled(false);
    await owner.reload();
    await settle(owner);
    await expect(owner.getByTestId('assistant-launcher')).toHaveCount(0);
    const r = await owner.request.post(`${API}/ai/ask`, { data: {} });
    expect([401, 403, 400]).toContain(r.status());
  } finally {
    await setEnabled(true).catch(() => {});
    await adminCtx.close();
    await ownerCtx.close();
  }
});

for (const l of ['ar', 'en'] as const) {
  test(`phone 390x844 (${l}): the panel opens as a full sheet with no sideways scroll`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await uiLogin(page);
    await lang(page, l);
    await page.goto('/admin');
    await settle(page);
    await openPanel(page);
    await page.waitForTimeout(500); // the sheet-up animation
    const r = await panel(page).evaluate((e) => {
      const b = e.getBoundingClientRect();
      return { l: b.left, r: b.right, t: b.top, b: b.bottom, vw: innerWidth, vh: innerHeight };
    });
    expect(r.l).toBeGreaterThanOrEqual(-1);
    expect(r.r).toBeLessThanOrEqual(r.vw + 1);
    expect(r.b).toBeLessThanOrEqual(r.vh + 1);
    expect(r.r - r.l).toBeGreaterThan(r.vw - 4); // spans the width: a sheet, not a side drawer
    await tapChip(page);
    await expect(panel(page).getByTestId('ai-chart')).toBeVisible();
    expect(await overflowProblem(page)).toBeNull();
    const inner = await panel(page).evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
    expect(inner.sw).toBeLessThanOrEqual(inner.cw + 1);
    await panel(page).getByTestId('assistant-close').click();
    await expect(panel(page)).toHaveCount(0);
  });
}
