// Helpers for the M6.0 UX screenshot spec (e2e/ux-screens.spec.ts): bilingual capture + INDEX.md.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { type Page } from '@playwright/test';

export const UX_DIR = 'test-results/ux';
export const VIEWPORTS = {
  /** POS, KDS, login/device screens (landscape tablet). */
  tablet: { width: 1280, height: 800 },
  /** Back office, reports, dashboard. */
  admin: { width: 1440, height: 900 },
  /** The one portrait POS shot. */
  portrait: { width: 800, height: 1280 },
  /** Android PWA viewport (M6.4 check of P1-03/P1-04). */
  android: { width: 1280, height: 720 },
} as const;
export type Vp = keyof typeof VIEWPORTS;

export type Shot = {
  /** area-screen-state, e.g. `pos-sell-empty-cart` */
  id: string;
  role: string;
  desc: string;
  vp?: Vp;
  /**
   * How the second language is produced:
   * - `toggle` (default): click the in-page language button, in place, so open dialogs/state survive;
   * - `reload`: public page without a toggle (device revoked): set localStorage and reload;
   * - `spa`: POS page without a toggle (receipt, X/Z report): a reload would drop the PIN session, so
   *   hop client-side (history.pushState) to /pos/tables, toggle there, and hop back;
   * - `ar-only`: not repeated in English (state that cannot survive a reload).
   */
  lang?: 'toggle' | 'reload' | 'spa' | 'ar-only';
  fullPage?: boolean;
  /** Also capture this element in full (data-testid), e.g. the whole 80 mm receipt incl. the QR below the fold. */
  element?: string;
};

type Row = {
  file: string;
  route: string;
  role: string;
  state: string;
  viewport: string;
  lang: string;
  desc: string;
};
const rows: Row[] = [];
export const notCaptured: { id: string; why: string }[] = [];
let counter = 0;

export function resetOutput() {
  rmSync(UX_DIR, { recursive: true, force: true });
  for (const l of ['ar', 'en']) mkdirSync(`${UX_DIR}/${l}`, { recursive: true });
  rows.length = 0;
  notCaptured.length = 0;
  counter = 0;
}

const langNow = (page: Page) => page.evaluate(() => document.documentElement.lang);

async function setLang(page: Page, want: 'ar' | 'en', how: 'toggle' | 'reload' | 'spa') {
  if ((await langNow(page)) === want) return;
  if (how === 'spa') {
    // Walk back through real history (same-document popstate, no reload) to the nearest page that has the
    // language toggle, switch there, and walk forward again. The router stays consistent.
    const toggle = page.locator('button[aria-label="اللغة"], button[aria-label="Language"]');
    let steps = 0;
    while (steps < 4 && (await toggle.count()) === 0) {
      await page.goBack();
      steps++;
      await page.waitForTimeout(500);
    }
    await toggle.first().evaluate((el) => (el as HTMLButtonElement).click());
    await page.waitForFunction((l) => document.documentElement.lang === l, want);
    for (let i = 0; i < steps; i++) await page.goForward();
    await page.waitForTimeout(500);
  } else if (how === 'toggle') {
    // evaluate-click: works even while a modal overlay covers the header
    const btn = page.locator('button[aria-label="اللغة"], button[aria-label="Language"]').first();
    await btn.evaluate((el) => (el as HTMLButtonElement).click());
  } else {
    await page.evaluate((l) => localStorage.setItem('diyaf.lang', l), want);
    await page.reload();
  }
  await page.waitForFunction((l) => document.documentElement.lang === l, want);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
}

/** Captures `id` in Arabic then English (same NN), and records both in INDEX.md. Always ends in Arabic. */
export async function snap(page: Page, s: Shot): Promise<void> {
  const vp = s.vp ?? 'tablet';
  const size = VIEWPORTS[vp];
  const cur = page.viewportSize();
  if (cur?.width !== size.width || cur?.height !== size.height) await page.setViewportSize(size);
  counter++;
  const nn = String(counter).padStart(2, '0');
  const url = new URL(page.url());
  const route = url.pathname + url.search;
  const how = s.lang === 'reload' ? 'reload' : s.lang === 'spa' ? 'spa' : 'toggle';
  const langs = s.lang === 'ar-only' ? (['ar'] as const) : (['ar', 'en'] as const);
  await setLang(page, 'ar', how);
  for (const l of langs) {
    await setLang(page, l, how);
    const file = `${l}/${nn}-${s.id}.png`;
    await page.screenshot({
      path: `${UX_DIR}/${file}`,
      fullPage:
        s.fullPage ?? (vp === 'admin' || s.id.startsWith('receipt') || s.id.includes('report')),
    });
    if (s.element) {
      // the receipt/report preview scrolls inside the page: grow the viewport so the whole thing is on screen
      const h = await page
        .getByTestId(s.element)
        .first()
        .evaluate((e) => e.scrollHeight);
      const tall = Math.min(Math.max(h + 200, size.height), 3200);
      await page.setViewportSize({ width: size.width, height: tall });
      await page.waitForTimeout(300);
      const efile = `${l}/${nn}b-${s.id}-tall.png`;
      await page.screenshot({ path: `${UX_DIR}/${efile}` });
      await page.setViewportSize(size);
      rows.push({
        file: efile,
        route,
        role: s.role,
        state: `${s.id.split('-').slice(2).join('-') || s.id} (whole document)`,
        viewport: `${size.width}x${tall}`,
        lang: l,
        desc: `${s.desc} Tall viewport so nothing (QR, totals) is cut off.`,
      });
    }
    const state = s.id.split('-').slice(2).join('-') || s.id;
    rows.push({
      file,
      route,
      role: s.role,
      state,
      viewport: `${size.width}x${size.height}`,
      lang: l,
      desc: s.desc,
    });
  }
  await setLang(page, 'ar', how);
}

export function writeIndex(extra: string[] = []) {
  const head = [
    '# UX screenshot index',
    '',
    `Generated ${new Date().toISOString()} by e2e/ux-screens.spec.ts (deterministic seed data from demo:reset; timestamps and invoice numbers vary).`,
    '',
    `${rows.length} screenshots (${rows.filter((r) => r.lang === 'ar').length} AR + ${rows.filter((r) => r.lang === 'en').length} EN).`,
    '',
    '| File | Route | Role | State | Viewport | Lang | Description |',
    '|---|---|---|---|---|---|---|',
  ];
  const body = rows.map(
    (r) =>
      `| ${r.file} | \`${r.route}\` | ${r.role} | ${r.state} | ${r.viewport} | ${r.lang} | ${r.desc.replace(/\|/g, '/')} |`,
  );
  const nc = notCaptured.length
    ? ['', '## Not captured', '', ...notCaptured.map((n) => `- \`${n.id}\`: ${n.why}`)]
    : [];
  writeFileSync(
    `${UX_DIR}/INDEX.md`,
    [...head, ...body, ...nc, ...(extra.length ? ['', '## Notes', '', ...extra] : []), ''].join(
      '\n',
    ),
  );
}

/** Runs a capture step; on failure records it under "Not captured" and carries on (like the M5 gap list). */
export async function tryShot(id: string, page: Page | null, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    const why = String((e as Error).message ?? e)
      .split('\n')
      .slice(0, 3)
      .join(' | ')
      .slice(0, 300);
    notCaptured.push({ id, why });
    console.log(`NOT CAPTURED [${id}]: ${why}`);
    if (page && !page.isClosed()) {
      // debugging aid: what the page looked like when the capture step gave up
      mkdirSync(`${UX_DIR}/_failures`, { recursive: true });
      await page.screenshot({ path: `${UX_DIR}/_failures/${id}.png` }).catch(() => {});
      await page.keyboard.press('Escape').catch(() => {});
    }
  }
}
