import { newId } from '@diyaf/shared';
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { createDb, type Db } from '../src/db/client';
import { branches, tenants, users } from '../src/db/schema';
import { parseEnv } from '../src/env';
import { hashPassword, hashPin } from '../src/lib/passwords';
import { seedChartOfAccounts } from '../src/seed/chart-of-accounts';

export interface TestCtx {
  app: FastifyInstance;
  db: Db;
  close: () => Promise<void>;
}

/** Builds the app against the test DB. Rate limits are lifted unless overridden. */
export async function createTestApp(
  rateLimit: { login?: number; pin?: number; platformLogin?: number } = {
    login: 1000,
    pin: 1000,
    platformLogin: 1000,
  },
  envOverrides: Record<string, string> = {},
): Promise<TestCtx> {
  // M16: a fixed test master key so provider keys can be stored; overrides win ('' clears a var).
  const env = parseEnv({
    ...process.env,
    AI_MASTER_KEYS: `t1:${Buffer.alloc(32, 7).toString('base64')}`,
    AI_MASTER_KEY_ACTIVE: 't1',
    ...envOverrides,
  });
  const { db, pool } = createDb(env.DATABASE_URL);
  const app = await buildApp({ env, db, logger: false, rateLimit });
  await app.ready();
  guardResponses(app);
  return {
    app,
    db,
    close: async () => {
      await app.close();
      await pool.end();
    },
  };
}

export interface TestTenant {
  tenantId: string;
  branchId: string;
  ownerEmail: string;
  ownerPassword: string;
  ownerId: string;
  cashierId: string;
  cashierPin: string;
  kitchenId: string;
}

let counter = 0;
const rand = () =>
  `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Inserts an isolated tenant + branch + owner (password) + cashier and kitchen user (PIN). */
export async function createTestTenant(db: Db, label = 'T'): Promise<TestTenant> {
  const tag = rand();
  const tenantId = newId();
  const branchId = newId();
  const ownerId = newId();
  const cashierId = newId();
  const kitchenId = newId();
  const ownerEmail = `owner-${tag}@test.local`;
  const ownerPassword = 'Passw0rd!test';
  const cashierPin = '1234';
  const [passwordHash, pinHash] = await Promise.all([
    hashPassword(ownerPassword),
    hashPin(cashierPin),
  ]);
  await db.transaction(async (tx) => {
    await tx.insert(tenants).values({
      id: tenantId,
      slug: `t-${tag}`,
      nameAr: `مطعم ${label}`,
      nameEn: `Restaurant ${label}`,
      vatNumber: '300000000000003',
    });
    await tx.insert(branches).values({
      id: branchId,
      tenantId,
      changeSeq: 0,
      code: 'B01',
      nameAr: 'الفرع',
      nameEn: 'Branch',
    });
    await tx.insert(users).values([
      {
        id: ownerId,
        tenantId,
        changeSeq: 0,
        nameAr: 'مالك',
        nameEn: 'Owner',
        email: ownerEmail,
        passwordHash,
        role: 'owner',
      },
      {
        id: cashierId,
        tenantId,
        changeSeq: 0,
        branchId,
        nameAr: 'كاشير',
        nameEn: 'Cashier',
        pinHash,
        role: 'cashier',
      },
      {
        id: kitchenId,
        tenantId,
        changeSeq: 0,
        branchId,
        nameAr: 'مطبخ',
        nameEn: 'Kitchen',
        pinHash,
        role: 'kitchen',
      },
    ]);
    await seedChartOfAccounts(tx, tenantId);
  });
  return {
    tenantId,
    branchId,
    ownerEmail,
    ownerPassword,
    ownerId,
    cashierId,
    cashierPin,
    kitchenId,
  };
}

export async function loginOwner(app: FastifyInstance, t: TestTenant) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: t.ownerEmail, password: t.ownerPassword },
  });
  return { res, token: (res.json() as { accessToken: string }).accessToken };
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export async function registerDevice(
  app: FastifyInstance,
  adminToken: string,
  type: 'pos' | 'kds' = 'pos',
  name = 'Counter',
) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/devices',
    headers: bearer(adminToken),
    payload: { name, type },
  });
  return { res, body: res.json() as { device: { id: string; code: string }; deviceToken: string } };
}

/** Keys that must never be serialised to a client. `lastHash` (invoice chain) is legitimate. */
const SECRET_KEY = /^(hash|tokenhash|passwordhash|pinhash|password|pin)$/i;
const BCRYPT = /\$2[aby]\$\d\d\$/;

/** Returns a path to the first leaked secret in a JSON value, or null. */
export function findSecretLeak(value: unknown, path = '$', allowHash = false): string | null {
  if (typeof value === 'string') return BCRYPT.test(value) ? `${path} (bcrypt string)` : null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const r = findSecretLeak(value[i], `${path}[${i}]`, allowHash);
      if (r) return r;
    }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      // `hash` is the fiscal invoice hash (ZATCA chain) on invoice payloads, not a credential.
      if (SECRET_KEY.test(k) && !(allowHash && k === 'hash')) return `${path}.${k}`;
      const r = findSecretLeak(v, `${path}.${k}`, allowHash);
      if (r) return r;
    }
  }
  return null;
}

/** Every response the suite produces is scanned for password/PIN/token hashes; a leak throws. */
function guardResponses(app: FastifyInstance) {
  const original = app.inject.bind(app) as (...a: unknown[]) => Promise<{
    body: string;
    headers: Record<string, unknown>;
  }>;
  (app as unknown as { inject: unknown }).inject = async (...args: unknown[]) => {
    const res = await original(...args);
    // /sync/pull legitimately carries users[].pinHash (offline PIN login, §4); pull.test asserts its own shape.
    const url =
      typeof args[0] === 'string' ? args[0] : String((args[0] as { url?: string })?.url ?? '');
    if (
      !url.includes('/sync/pull') &&
      String(res.headers['content-type'] ?? '').includes('json') &&
      res.body
    ) {
      const leak = findSecretLeak(
        JSON.parse(res.body),
        '$',
        /\/(invoices|orders)(\/|\?|$)/.test(url),
      );
      if (leak) throw new Error(`secret leaked in response at ${leak}`);
    }
    return res;
  };
}

const b64u = (o: unknown) =>
  Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
export const TEST_JWT_SECRET = 'test-only-jwt-secret-0123456789-abcdefghij';

/** Hand-builds a JWT so tests can forge alg/exp/claims variants. */
export function forgeJwt(
  claims: Record<string, unknown>,
  opts: { alg?: string; secret?: string; signature?: string } = {},
) {
  const alg = opts.alg ?? 'HS256';
  const head = b64u({ alg, typ: 'JWT' });
  const body = b64u(claims);
  const data = `${head}.${body}`;
  if (alg === 'none') return `${data}.`;
  const hmacAlg = alg === 'HS512' ? 'sha512' : alg === 'HS384' ? 'sha384' : 'sha256';
  const sig =
    opts.signature ??
    createHmac(hmacAlg, opts.secret ?? TEST_JWT_SECRET)
      .update(data)
      .digest('base64url');
  return `${data}.${sig}`;
}

export function claimsFor(t: TestTenant, over: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: t.ownerId,
    tid: t.tenantId,
    bid: null,
    role: 'owner',
    did: null,
    amr: 'pwd',
    iat: now,
    exp: now + 600,
    ...over,
  };
}

export function cookieOf(res: { cookies: { name: string; value: string }[] }) {
  return res.cookies.find((c) => c.name === 'diyaf_rt');
}

/** A second branch in the tenant plus a branch-bound cashier (PIN 1234) and a branch-null manager. */
export async function addBranch(db: Db, t: TestTenant) {
  const branchId = newId();
  const cashierId = newId();
  const floatingId = newId();
  const pinHash = await hashPin('1234');
  await db.insert(branches).values({
    id: branchId,
    tenantId: t.tenantId,
    changeSeq: 0,
    code: 'B02',
    nameAr: 'فرع ٢',
    nameEn: 'Branch 2',
  });
  await db.insert(users).values([
    {
      id: cashierId,
      tenantId: t.tenantId,
      changeSeq: 0,
      branchId,
      nameAr: 'كاشير٢',
      nameEn: 'Cashier B2',
      pinHash,
      role: 'cashier',
    },
    {
      id: floatingId,
      tenantId: t.tenantId,
      changeSeq: 0,
      branchId: null,
      nameAr: 'مدير',
      nameEn: 'Floating Manager',
      pinHash,
      role: 'manager',
    },
  ]);
  return { branchId, cashierId, floatingId };
}
