import { newId } from '@diyaf/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { platformAdmins } from '../src/db/schema';
import type { Db } from '../src/db/client';
import { hashPassword } from '../src/lib/passwords';
import { bearer } from './helpers';
import { api } from './m1-helpers';

export const PLATFORM_COOKIE = 'diyaf_prt';
export const ADMIN_PASSWORD = 'Platform-Pass-123';
let n = 0;

export async function createAdmin(db: Db, over: Partial<typeof platformAdmins.$inferInsert> = {}) {
  const email = `admin-${Date.now().toString(36)}${n++}@platform.test`;
  const id = newId();
  await db.insert(platformAdmins).values({
    id,
    email,
    name: 'Admin',
    passwordHash: await hashPassword(ADMIN_PASSWORD),
    ...over,
  });
  return { id, email, password: ADMIN_PASSWORD };
}

export const platformLogin = (app: FastifyInstance, email: string, password = ADMIN_PASSWORD) =>
  app.inject({ method: 'POST', url: `${api}/platform/auth/login`, payload: { email, password } });

export const cookieOf = (res: { cookies: { name: string; value: string }[] }) =>
  res.cookies.find((c) => c.name === PLATFORM_COOKIE);

export async function adminToken(app: FastifyInstance, db: Db) {
  const a = await createAdmin(db);
  const res = await platformLogin(app, a.email);
  return { ...a, res, token: (res.json() as { accessToken: string }).accessToken };
}

export const pcall = (
  app: FastifyInstance,
  token: string,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: unknown,
) =>
  app.inject({
    method,
    url: `${api}/platform${url}`,
    headers: bearer(token),
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

export const newTenantBody = (over: Record<string, unknown> = {}) => {
  const tag = `${Date.now().toString(36)}${n++}`;
  return {
    slug: `shop-${tag}`,
    nameAr: 'مطعم الاختبار',
    nameEn: `Test Shop ${tag}`,
    vatNumber: '300000000000003',
    branch: { nameAr: 'الفرع الرئيسي', nameEn: 'Main' },
    owner: { nameAr: 'مالك', nameEn: 'Owner', email: `owner-${tag}@shop.test` },
    ...over,
  };
};

export const adminRow = async (db: Db, id: string) =>
  (await db.select().from(platformAdmins).where(eq(platformAdmins.id, id)))[0];
