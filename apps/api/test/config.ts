import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Each vitest run gets its own database so concurrent runs cannot drop each other's DB.
 * The name is generated once (in the main process, when the config loads) and shared through
 * process.env, which globalSetup and the workers inherit. Base DB comes from TEST_DATABASE_URL.
 */
const baseUrl = new URL(
  process.env.TEST_DATABASE_URL ?? 'postgres://diyaf:diyaf@localhost:5432/diyaf_test',
);
if (!process.env.DIYAF_TEST_DB_NAME) {
  const base = baseUrl.pathname.slice(1).replace(/_test$/, '');
  process.env.DIYAF_TEST_DB_NAME = `${base}_${process.pid}_${randomBytes(3).toString('hex')}_test`;
}
export const TEST_DB_NAME = process.env.DIYAF_TEST_DB_NAME;
const dbUrl = new URL(baseUrl);
dbUrl.pathname = `/${TEST_DB_NAME}`;
export const TEST_DATABASE_URL = dbUrl.toString();

/** Per-run upload directory (removed in global teardown). */
export const TEST_UPLOAD_DIR = path.join(tmpdir(), `diyaf-uploads-${TEST_DB_NAME}`);
