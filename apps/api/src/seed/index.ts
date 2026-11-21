import { pathToFileURL } from 'node:url';
import { businessDateOf, newId } from '@diyaf/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../db/change-seq';
import { createDb, type Db } from '../db/client';
import { branches, tenants, users } from '../db/schema';
import { parseEnv, type Env } from '../env';
import { hashPassword, hashPin } from '../lib/passwords';
import { backfillPostings } from '../scripts/backfill-postings';
import { seedChartOfAccounts } from './chart-of-accounts';
import { seedDemoExpenses } from './demo-expenses';
import { seedDemoHistory } from './demo-history';
import { seedDemoMenu } from './demo-menu';
import { seedOpeningBalances } from './opening-balances';

export const DEMO_SLUG = 'demo';
/** 15 digits, starts and ends with 3 (PRD). */
export const DEMO_VAT_NUMBER = '300000000000003';

interface SeedUser {
  nameAr: string;
  nameEn: string;
  /** Previous seeded English name, so renamed staff are still matched (no duplicates). */
  legacyNameEn?: string;
  role: 'owner' | 'manager' | 'cashier' | 'kitchen';
  email?: string;
  password?: string;
  pin?: string;
}

export interface SeedResult {
  tenantId: string;
  branchId: string;
  created: string[];
  credentials: { role: string; name: string; email?: string; password?: string; pin?: string }[];
}

/** Idempotent: existing rows are left untouched, only missing ones are created. */
export async function seedDemo(db: Db, env: Env): Promise<SeedResult> {
  const staff: SeedUser[] = [
    {
      nameAr: 'مالك المطعم',
      nameEn: 'Demo Owner',
      role: 'owner',
      email: env.SEED_OWNER_EMAIL,
      password: env.SEED_OWNER_PASSWORD,
    },
    {
      nameAr: 'فهد الشمري',
      nameEn: 'Fahad Alshammari',
      role: 'manager',
      email: 'manager@diyaf.demo',
      password: env.SEED_MANAGER_PASSWORD,
      pin: env.SEED_MANAGER_PIN,
    },
    {
      nameAr: 'أحمد الحربي',
      nameEn: 'Ahmed Alharbi',
      legacyNameEn: 'Ahmed Cashier',
      role: 'cashier',
      pin: env.SEED_CASHIER_PIN,
    },
    {
      nameAr: 'سارة القحطاني',
      nameEn: 'Sara Alqahtani',
      legacyNameEn: 'Sara Cashier',
      role: 'cashier',
      pin: env.SEED_CASHIER_PIN,
    },
    {
      nameAr: 'خالد العتيبي',
      nameEn: 'Khalid Alotaibi',
      legacyNameEn: 'Khalid Kitchen',
      role: 'kitchen',
      pin: env.SEED_KITCHEN_PIN,
    },
  ];

  // Hash outside the transaction (slow, pure JS).
  const hashed = await Promise.all(
    staff.map(async (u) => ({
      u,
      passwordHash: u.password ? await hashPassword(u.password) : null,
      pinHash: u.pin ? await hashPin(u.pin) : null,
    })),
  );

  const result = await db.transaction(async (tx) => {
    const created: string[] = [];
    const changeSeq = await nextChangeSeq(tx, await ensureTenant(tx, created));
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.slug, DEMO_SLUG)).limit(1);
    if (!tenant) throw new Error('tenant missing after insert');
    if (created.includes('tenant demo')) {
      await tx.update(tenants).set({ changeSeq }).where(eq(tenants.id, tenant.id));
    }

    let [branch] = await tx
      .select()
      .from(branches)
      .where(and(eq(branches.tenantId, tenant.id), eq(branches.code, 'B01')))
      .limit(1);
    if (!branch) {
      [branch] = await tx
        .insert(branches)
        .values({
          id: newId(),
          tenantId: tenant.id,
          changeSeq,
          code: 'B01',
          nameAr: 'الفرع الرئيسي',
          nameEn: 'Main Branch',
          city: 'الرياض',
          district: 'العليا',
          street: 'طريق الملك فهد',
          phone: '0500000000',
        })
        .returning();
      created.push('branch B01');
    }
    if (!branch) throw new Error('branch missing after insert');

    for (const { u, passwordHash, pinHash } of hashed) {
      const existing = u.email
        ? await tx
            .select({ id: users.id, nameAr: users.nameAr, nameEn: users.nameEn })
            .from(users)
            .where(
              and(eq(users.tenantId, tenant.id), eq(users.email, u.email), isNull(users.deletedAt)),
            )
            .limit(1)
        : await tx
            .select({ id: users.id, nameAr: users.nameAr, nameEn: users.nameEn })
            .from(users)
            .where(
              and(
                eq(users.tenantId, tenant.id),
                inArray(users.nameEn, [u.nameEn, ...(u.legacyNameEn ? [u.legacyNameEn] : [])]),
                isNull(users.deletedAt),
              ),
            )
            .limit(1);
      const found = existing[0];
      if (found) {
        if (found.nameAr !== u.nameAr || found.nameEn !== u.nameEn) {
          await tx
            .update(users)
            .set({
              nameAr: u.nameAr,
              nameEn: u.nameEn,
              changeSeq,
              version: sql`${users.version} + 1`,
            })
            .where(and(eq(users.tenantId, tenant.id), eq(users.id, found.id)));
          created.push(`renamed ${u.role} ${u.nameEn}`);
        }
        continue;
      }
      await tx.insert(users).values({
        id: newId(),
        tenantId: tenant.id,
        changeSeq,
        branchId: u.role === 'owner' ? null : branch.id,
        nameAr: u.nameAr,
        nameEn: u.nameEn,
        email: u.email ?? null,
        passwordHash,
        pinHash,
        role: u.role,
      });
      created.push(`${u.role} ${u.nameEn}`);
    }

    const menu = await seedDemoMenu(tx, env, tenant.id, branch.id, changeSeq);
    created.push(`menu: ${menu.summary}`);

    const coa = await seedChartOfAccounts(tx, tenant.id);
    if (coa.created > 0) created.push(`chart of accounts: ${coa.created} accounts`);
    const owner = await ownerId(tx, tenant.id);
    const today = businessDateOf(new Date(), tenant.timezone);
    // Order (§15.6): history -> demo expenses -> opening balances last (dated before the earliest row).
    const history = await seedDemoHistory(tx, { tenantId: tenant.id, branchId: branch.id, today });
    if (history)
      created.push(
        `demo history: ${history.days} days, ${history.invoices} invoices, ${history.creditNotes} credit notes`,
      );
    const demoExpenses = await seedDemoExpenses(tx, {
      tenantId: tenant.id,
      branchId: branch.id,
      createdBy: owner,
      today,
    });
    if (demoExpenses > 0) created.push(`demo expenses: ${demoExpenses}`);
    if (await seedOpeningBalances(tx, { tenantId: tenant.id, branchId: branch.id, today }))
      created.push('opening balances');

    return {
      tenantId: tenant.id,
      branchId: branch.id,
      created,
      credentials: staff.map((u) => ({
        role: u.role,
        name: u.nameEn,
        email: u.email,
        password: u.password,
        pin: u.pin,
      })),
    };
  });
  // Post anything that predates posting (M2/M3 demo sales) now that the chart exists (#108).
  const backfill = await backfillPostings(db, { tenantId: result.tenantId });
  if (backfill.posted > 0) result.created.push(`journal entries backfilled: ${backfill.posted}`);
  return result;
}

async function ownerId(tx: Tx, tenantId: string): Promise<string> {
  const [o] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, 'owner'), isNull(users.deletedAt)))
    .orderBy(asc(users.createdAt), asc(users.id))
    .limit(1);
  if (!o) throw new Error('demo owner missing');
  return o.id;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function ensureTenant(tx: Tx, created: string[]): Promise<string> {
  const [existing] = await tx
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, DEMO_SLUG))
    .limit(1);
  if (existing) return existing.id;
  const id = newId();
  await tx.insert(tenants).values({
    id,
    slug: DEMO_SLUG,
    nameAr: 'مطعم ضياف التجريبي',
    nameEn: 'Diyaf Demo Restaurant',
    vatNumber: DEMO_VAT_NUMBER,
    crNumber: '1010000000',
    receiptFooterAr: 'شكراً لزيارتكم',
    receiptFooterEn: 'Thank you for visiting',
  });
  created.push('tenant demo');
  return id;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = parseEnv();
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    const res = await seedDemo(db, env);
    console.log(
      res.created.length
        ? `Created: ${res.created.join(', ')}`
        : 'Nothing to create (already seeded)',
    );
    console.log('\nDemo credentials');
    console.log('----------------');
    for (const c of res.credentials) {
      const parts = [
        c.email && `email: ${c.email}`,
        c.password && `password: ${c.password}`,
        c.pin && `PIN: ${c.pin}`,
      ];
      console.log(`${c.role.padEnd(8)} ${c.name.padEnd(16)} ${parts.filter(Boolean).join('  ')}`);
    }
  } finally {
    await pool.end();
  }
}
