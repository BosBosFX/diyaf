import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const duration = z.string().regex(/^\d+[smhd]$/, 'use e.g. 15m, 12h');
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

/**
 * Repo root = nearest ancestor of `from` (inclusive) whose package.json has a `workspaces` field;
 * falls back to `from`. Lets seed, demo reset and api agree on a relative UPLOAD_DIR from any cwd.
 */
export function findRepoRoot(from: string = process.cwd()): string {
  let dir = path.resolve(from);
  for (;;) {
    const pkg = path.join(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        if ((JSON.parse(readFileSync(pkg, 'utf8')) as { workspaces?: unknown }).workspaces)
          return dir;
      } catch {
        // unreadable package.json: keep walking up
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(from);
    dir = parent;
  }
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1).default('postgres://diyaf:diyaf@localhost:5432/diyaf'),
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().positive().default(3000),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL: duration.default('15m'),
  PIN_TOKEN_TTL: duration.default('12h'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: bool.default(false),
  /** false | true | hop count | comma-separated CIDRs/names (e.g. `loopback`). See .env.example. */
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((v): boolean | number | string => {
      if (v === 'false') return false;
      if (v === 'true') return true;
      return /^\d+$/.test(v) ? Number(v) : v;
    }),
  /** `POST /auth/login` requests per minute per client IP. */
  LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).max(100000).default(10),
  CORS_ORIGIN: z.string().default(''),
  LOG_LEVEL: z.string().default('info'),
  RUN_MIGRATIONS: bool.default(false),
  /** Returned absolute: a relative value resolves against the repo root (see parseEnv). */
  UPLOAD_DIR: z.string().default('./data/uploads'),
  UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(2097152),
  SEED_OWNER_EMAIL: z.string().email().default('owner@diyaf.demo'),
  SEED_OWNER_PASSWORD: z.string().min(8).default('Diyaf@2026'),
  SEED_MANAGER_PASSWORD: z.string().min(8).default('Manager@2026'),
  SEED_MANAGER_PIN: z
    .string()
    .regex(/^\d{4,6}$/)
    .default('2468'),
  SEED_CASHIER_PIN: z
    .string()
    .regex(/^\d{4,6}$/)
    .default('1234'),
  SEED_KITCHEN_PIN: z
    .string()
    .regex(/^\d{4,6}$/)
    .default('5678'),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Treat empty strings as unset so `CORS_ORIGIN=` and friends fall back to defaults.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const msg = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${msg}`);
  }
  const env = result.data;
  if (env.NODE_ENV === 'production') {
    if (env.JWT_SECRET.includes('dev-only'))
      throw new Error('Invalid environment: JWT_SECRET is a dev placeholder');
    if (!env.COOKIE_SECURE)
      throw new Error('Invalid environment: COOKIE_SECURE must be true in production');
    if (!path.isAbsolute(env.UPLOAD_DIR))
      throw new Error('Invalid environment: UPLOAD_DIR must be absolute in production');
  }
  if (!path.isAbsolute(env.UPLOAD_DIR))
    env.UPLOAD_DIR = path.resolve(findRepoRoot(), env.UPLOAD_DIR);
  return env;
}

/** Seconds for a duration like `15m`, `12h`, `30d`. */
export function durationToSeconds(d: string): number {
  const n = Number(d.slice(0, -1));
  const unit = d.slice(-1);
  const mult = unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400;
  return n * mult;
}

export const DEFAULT_SEED_OWNER_PASSWORD = 'Diyaf@2026';
export const DEFAULT_SEED_MANAGER_PASSWORD = 'Manager@2026';

/** Production seed guard (CLI wrappers only): the demo is on a public URL, so default passwords are refused. */
export function assertSeedPasswordsSafe(env: Env): void {
  if (
    env.NODE_ENV === 'production' &&
    (env.SEED_OWNER_PASSWORD === DEFAULT_SEED_OWNER_PASSWORD ||
      env.SEED_MANAGER_PASSWORD === DEFAULT_SEED_MANAGER_PASSWORD)
  )
    throw new Error('Invalid environment: SEED_*_PASSWORD must be changed in production');
}
