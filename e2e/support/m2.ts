// Shared e2e helpers for the M2 POS specs (register device, PIN login, cart, API reads, QR decode).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// DEMO_BASE_URL switches the whole e2e kit to an external deployment (the `demo-remote` project):
// API under that origin, credentials from the environment, never hardcoded.
export const REMOTE_BASE = process.env.DEMO_BASE_URL?.replace(/\/+$/, '');
export const API = REMOTE_BASE ? `${REMOTE_BASE}/api/v1` : 'http://localhost:3100/api/v1';
const env = (k: string, fallback: string) =>
  process.env[`DEMO_${k}`] ?? process.env[`SEED_${k}`] ?? fallback;
export const OWNER = env('OWNER_EMAIL', 'owner@diyaf.demo');
export const PASSWORD = env('OWNER_PASSWORD', 'Diyaf@2026');
export const CASHIER_NAME = 'أحمد الحربي';
export const CASHIER_PIN = env('CASHIER_PIN', '1234');
export const MANAGER_NAME = 'فهد الشمري';
export const MANAGER_PIN = process.env.DEMO_MANAGER_PIN ?? process.env.SEED_MANAGER_PIN ?? '2468';
export const SELLER_VAT = '300000000000003';

/** Manager approval dialog: with exactly one approver the pick step is skipped (M6), else tap the manager tile. */
export async function pickManager(d: Locator) {
  const tile = d.getByRole('button', { name: new RegExp(MANAGER_NAME) });
  if (
    await tile
      .waitFor({ timeout: 1_500 })
      .then(() => true)
      .catch(() => false)
  )
    await tile.click();
}

export async function pressPin(page: Page, pin: string, scope = page.locator('body')) {
  // M6: the dots and the keypad are sibling blocks now, so the keys are found by name inside `scope`
  for (const d of pin) await scope.getByRole('button', { name: d, exact: true }).click();
  await scope
    .getByRole('button', { name: /^(دخول|موافقة)$/ })
    .last()
    .click();
}

// POST /auth/login is limited to 10/min/IP and the whole suite shares one API. Recent UI logins are
// kept in a tmp file (module state is lost when Playwright restarts the worker after a failure or
// between projects). Every login takes a slot first: at most 6 per rolling minute, leaving headroom
// for the specs that log in by hand. A slot can take up to ~60 s, so every spec file that calls
// this sets a test timeout of at least 120 s.
const LOGIN_LOG = path.join(tmpdir(), 'diyaf-e2e-logins.json');
export async function loginSlot(max = 6, windowMs = 60_000): Promise<void> {
  for (;;) {
    const now = Date.now();
    let times: number[] = [];
    try {
      times = (JSON.parse(readFileSync(LOGIN_LOG, 'utf8')) as number[]).filter(
        (t) => now - t <= windowMs,
      );
    } catch {
      /* first login of the run */
    }
    if (times.length < max) {
      writeFileSync(LOGIN_LOG, JSON.stringify([...times, now]));
      return;
    }
    await new Promise((r) => setTimeout(r, times[0]! + windowMs - now + 250));
  }
}

/** Admin signs in, registers this browser as a POS device through the UI; returns the device code. */
export async function registerPosDevice(page: Page, name: string): Promise<string> {
  await loginSlot();
  await page.goto('/login');
  await page.getByLabel('البريد الإلكتروني').fill(OWNER);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  const login = page.waitForResponse((r) => r.url().endsWith('/auth/login') && r.ok());
  await page.getByRole('button', { name: 'دخول' }).click();
  tokens.set(page, ((await (await login).json()) as { accessToken: string }).accessToken);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto('/device-setup');
  await page.getByLabel('اسم الجهاز').fill(name);
  await page.getByRole('button', { name: 'تسجيل الجهاز' }).click();
  const ok = page.getByText(/تم تسجيل الجهاز بالرمز/);
  await expect(ok).toBeVisible();
  const code = /بالرمز\s*(\S+)/.exec((await ok.textContent()) ?? '')?.[1]?.replace(/[.،]$/, '');
  expect(code, 'device code shown after registration').toBeTruthy();
  await page.getByRole('button', { name: 'متابعة إلى شاشة الدخول' }).click();
  await expect(page).toHaveURL(/\/pin/);
  return code!;
}

/** Cashier PIN login on a registered device, then opens a shift with the given float (e.g. '200'). */
export async function cashierLoginAndOpenShift(page: Page, float: string) {
  await expect(page.getByRole('button', { name: CASHIER_NAME })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: CASHIER_NAME }).click();
  await pressPin(page, CASHIER_PIN);
  await expect(page).toHaveURL(/\/pos/);
  await expect(page).toHaveURL(/\/pos\/shift\/open/);
  const pad = page.locator('div[dir="ltr"].grid').filter({ hasText: '⌫' });
  for (const ch of float) await pad.getByRole('button', { name: ch, exact: true }).click();
  await expect(page.getByTestId('float-display')).toContainText(float);
  await page.getByRole('button', { name: 'فتح الوردية' }).click();
  await expect(page).toHaveURL(/\/pos$/);
}

/** Types an amount ('50', '12.5') on the on-screen NumPad inside `scope`. */
export async function typeAmount(scope: ReturnType<Page['locator']>, text: string) {
  const pad = scope.locator('div[dir="ltr"].grid').filter({ hasText: '⌫' }).last();
  for (const ch of text) await pad.getByRole('button', { name: ch, exact: true }).click();
}

export async function addPlainItem(page: Page, nameAr: string) {
  await page
    .getByRole('button', { name: new RegExp(`^${nameAr}`) })
    .first()
    .click();
}

/** The app's own sync pill: pending count (0 when the pill shows none). */
export async function pendingCount(page: Page): Promise<number> {
  const t = await page.getByTestId('sync-pill').innerText();
  const m = /بانتظار:\s*([\d٠-٩]+)/.exec(t);
  if (!m) return 0;
  return Number(m[1]!.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));
}

// ───────────────────────────── API (admin) ─────────────────────────────

/**
 * The admin access token captured from the UI login response. We never call POST /auth/login from
 * the tests: it is rate-limited to 10/min per IP and the whole e2e suite shares one API.
 */
const tokens = new WeakMap<Page, string>();
export function adminTokenOf(page: Page): string {
  const t = tokens.get(page);
  if (!t) throw new Error('no admin token captured: call registerPosDevice(page) first');
  return t;
}

type Inv = {
  id: string;
  counter: number;
  invoiceNumber: string;
  type: 'simplified' | 'credit_note';
  originalInvoiceId: string | null;
  orderId: string;
  issuedAt: string;
  total: number;
  vatTotal: number;
  hash: string;
  previousHash: string;
  chainOk: boolean;
  deviceCode: string;
  qrBase64: string;
};

export async function listInvoices(
  request: APIRequestContext,
  token: string,
  deviceCode: string,
): Promise<Inv[]> {
  const out: Inv[] = [];
  let cursor: string | null | undefined;
  do {
    const r = await request.get(`${API}/invoices`, {
      headers: { Authorization: `Bearer ${token}` },
      params: { limit: '100', ...(cursor ? { cursor } : {}) },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const body = (await r.json()) as { items: Inv[]; nextCursor: string | null };
    out.push(...body.items);
    cursor = body.nextCursor;
  } while (cursor);
  return out.filter((i) => i.deviceCode === deviceCode).sort((a, b) => a.counter - b.counter);
}

// ───────────────────────────── QR ─────────────────────────────

/** Decodes the QR(s) in a PNG with system libzbar (python3 ctypes). Returns the payloads (base64 TLV). */
export function decodeQrFromPng(png: Buffer): string[] {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'zbar_decode.py');
  const r = spawnSync('python3', ['-I', script], { input: png, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`zbar_decode failed: ${r.stderr.toString()}`);
  return r.stdout.toString().split('\n').filter(Boolean);
}

/** Parses a ZATCA Phase 1 TLV (base64): tag -> UTF-8 value. */
export function parseTlv(b64: string): Record<number, string> {
  const buf = Buffer.from(b64, 'base64');
  const out: Record<number, string> = {};
  let i = 0;
  while (i < buf.length) {
    const tag = buf[i]!;
    const len = buf[i + 1]!;
    out[tag] = buf.subarray(i + 2, i + 2 + len).toString('utf8');
    i += 2 + len;
  }
  return out;
}

export const sar = (halalas: number) => (halalas / 100).toFixed(2);
