import { defineConfig } from 'vitest/config';

import { TEST_DATABASE_URL, TEST_UPLOAD_DIR } from './test/config.ts';

export default defineConfig({
  test: {
    name: 'api',
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      JWT_SECRET: 'test-only-jwt-secret-0123456789-abcdefghij',
      PLATFORM_JWT_SECRET: 'test-only-platform-jwt-secret-0123456789-abcdef',
      LOG_LEVEL: 'silent',
      UPLOAD_DIR: TEST_UPLOAD_DIR,
    },
  },
});
