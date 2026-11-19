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

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      testIgnore: '**/m*-offline.spec.ts',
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
  webServer: [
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
