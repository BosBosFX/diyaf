import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const API_PORT = 3100;
const WEB_PORT = 5174;
// Production build served by `vite preview`: the only place the service worker is registered (dev has none).
const PREVIEW_PORT = 4174;
// Seed and API must agree on the upload dir (their cwds differ), and it must not be the dev one.
const UPLOAD_DIR = path.join(tmpdir(), 'diyaf-e2e-uploads');
const DB = process.env.E2E_DATABASE_URL ?? 'postgres://diyaf:diyaf@localhost:5432/diyaf_e2e';

// DEMO_BASE_URL=<origin> selects the `demo-remote` project instead: the demo-script spec against an
// already-running deployment (local prod stack on http://127.0.0.1:8080, later the Railway URL).
// No web servers are started; owner/PIN credentials come from DEMO_OWNER_EMAIL, DEMO_OWNER_PASSWORD,
// DEMO_CASHIER_PIN, DEMO_MANAGER_PIN, DEMO_KITCHEN_PIN (fallbacks: SEED_* then the dev defaults).
const REMOTE = process.env.DEMO_BASE_URL?.replace(/\/+$/, '');

// UX_SCREENS=1 (+ DEMO_BASE_URL) selects the `ux-screens` project ONLY: the M6.0 screenshot audit of every
// screen/state in AR + EN (e2e/ux-screens.spec.ts -> test-results/ux/). It is never part of `npm run e2e`.
const UX_SCREENS = process.env.UX_SCREENS === '1';
if (UX_SCREENS && !REMOTE) {
  throw new Error(
    'UX_SCREENS=1 needs DEMO_BASE_URL (e.g. http://127.0.0.1:8080): it never starts servers',
  );
}

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: UX_SCREENS
    ? [
        {
          name: 'ux-screens',
          testMatch: '**/ux-screens.spec.ts',
          use: { ...devices['Desktop Chrome'], baseURL: REMOTE, serviceWorkers: 'allow' },
        },
      ]
    : REMOTE
      ? [
          {
            name: 'demo-remote',
            testMatch: '**/m5-demo-offline.spec.ts',
            use: { ...devices['Desktop Chrome'], baseURL: REMOTE, serviceWorkers: 'allow' },
          },
        ]
      : [
          {
            name: 'chromium',
            testIgnore: ['**/m*-offline.spec.ts', '**/ux-screens.spec.ts'],
            use: { ...devices['Desktop Chrome'] },
          },
          {
            // Service-worker / offline specs run against the production build (secure context = localhost).
            name: 'pwa',
            testMatch: '**/m*-offline.spec.ts',
            use: {
              ...devices['Desktop Chrome'],
              baseURL: `http://localhost:${PREVIEW_PORT}`,
              serviceWorkers: 'allow',
            },
          },
        ],
  webServer:
    REMOTE || UX_SCREENS
      ? undefined
      : [
          {
            // Prepares an isolated DB, then starts the API against it.
            command: 'npx tsx e2e/prepare-db.ts && npx tsx apps/api/src/server.ts',
            url: `http://localhost:${API_PORT}/api/v1/health`,
            timeout: 120_000,
            reuseExistingServer: false,
            env: {
              NODE_ENV: 'development',
              DATABASE_URL: DB,
              E2E_DATABASE_URL: DB,
              API_PORT: String(API_PORT),
              JWT_SECRET: 'e2e-only-jwt-secret-0123456789-abcdefghij',
              LOG_LEVEL: 'warn',
              LOGIN_RATE_LIMIT: '1000',
              // M16: the fake provider, a test-only master key (so a platform key can be stored), no ask throttle
              AI_MASTER_KEYS: `e2e:${Buffer.alloc(32, 9).toString('base64')}`,
              AI_MASTER_KEY_ACTIVE: 'e2e',
              AI_ASK_RATE_LIMIT: '1000',
              PLATFORM_LOGIN_RATE_LIMIT: '1000',
              UPLOAD_DIR,
            },
          },
          {
            command: `npm run dev -w @diyaf/web -- --port ${WEB_PORT} --strictPort`,
            url: `http://localhost:${WEB_PORT}`,
            timeout: 120_000,
            reuseExistingServer: false,
            env: { VITE_PROXY_TARGET: `http://localhost:${API_PORT}` },
          },
          {
            command: `npm run build -w @diyaf/web && npm run preview -w @diyaf/web -- --port ${PREVIEW_PORT} --strictPort --host localhost`,
            url: `http://localhost:${PREVIEW_PORT}`,
            timeout: 180_000,
            reuseExistingServer: false,
            env: { VITE_PROXY_TARGET: `http://localhost:${API_PORT}` },
          },
        ],
});
