import { pathToFileURL } from 'node:url';
import { businessDateOf, newId } from '@diyaf/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { nextChangeSeq } from '../db/change-seq';
import { createDb, type Db } from '../db/client';
import { branches, categories, items, tenants, users } from '../db/schema';
import { parseEnv, type Env } from '../env';
import { hashPassword, hashPin } from '../lib/passwords';
import { bootstrapPlatformAdmin } from '../scripts/platform-bootstrap';
import { backfillPostings } from '../scripts/backfill-postings';
import { seedAiPlatform, seedDemoAiConfig } from './ai';
import { seedChartOfAccounts } from './chart-of-accounts';
import { applyAvailabilityChanges, loadAvailability } from '../routes/menu-availability/service';
import { DEMO_EXPENSES_BRANCH2, seedDemoExpenses } from './demo-expenses';
import { seedDemoHistory } from './demo-history';
import {
  DEMO_BRANCH2_HISTORY_DAYS,
  DEMO_BRANCH2_HISTORY_SEED,
  DEMO_BRANCH2_VOLUME_BP,
  DEMO_HISTORY_BRANCH2_DEVICE_CODE,
} from './demo-history-plan';
import { AREAS_BRANCH2, seedBranchFloor, seedDemoMenu } from './demo-menu';
import { OPENING_BALANCES_BRANCH2, seedOpeningBalances } from './opening-balances';

export const DEMO_SLUG = 'demo';
/** 15 digits, starts and ends with 3 (PRD). */
export const DEMO_VAT_NUMBER = '300000000000003';

interface SeedUser {
  nameAr: string;
  nameEn: string;
  /** Previous seeded English name, so renamed staff are still matched (no duplicates). */
  legacyNameEn?: string;
  role: 'owner' | 'admin' | 'manager' | 'cashier' | 'kitchen';
  /** Branch code the user is bound to (default B01; the owner is tenant-wide). */
  branch?: 'B01' | 'B02';
  email?: string;
  password?: string;
  pin?: string;
}

export interface SeedResult {
  tenantId: string;
  branchId: string;
  /** M13: the Jeddah branch (B02). */
  branch2Id: string;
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
    // M13 (#151): the Jeddah branch, an admin bound to B02 (full back office of that branch).
    {
      nameAr: 'ماجد الغامدي',
      nameEn: 'Majed Alghamdi',
      role: 'admin',
      branch: 'B02',
      email: 'jeddah@diyaf.demo',
      password: env.SEED_MANAGER_PASSWORD,
      pin: env.SEED_MANAGER_PIN,
    },
    {
      nameAr: 'نورة الزهراني',
      nameEn: 'Noura Alzahrani',
      role: 'cashier',
      branch: 'B02',
      pin: env.SEED_CASHIER_PIN,
    },
    {
      nameAr: 'عبدالله المالكي',
      nameEn: 'Abdullah Almalki',
      role: 'cashier',
      branch: 'B02',
      pin: env.SEED_CASHIER_PIN,
    },
    {
      nameAr: 'يوسف الحارثي',
      nameEn: 'Yousef Alharthi',
      role: 'kitchen',
      branch: 'B02',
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

    // B01 (Riyadh): fresh seeds use the final names; a row still named "Main Branch" is renamed once.
    const branch = await ensureBranch(tx, tenant.id, changeSeq, created, {
      code: 'B01',
      nameAr: 'فرع الرياض',
      nameEn: 'Riyadh Branch',
      legacyNameEn: 'Main Branch',
      city: 'الرياض',
      district: 'العليا',
      street: 'طريق الملك فهد',
      phone: '0500000000',
    });
    // B02 (Jeddah, #151): no branch CR (#153); CR and VAT stay on the tenant.
    const branch2 = await ensureBranch(tx, tenant.id, changeSeq, created, {
      code: 'B02',
      nameAr: 'فرع جدة',
      nameEn: 'Jeddah Branch',
      city: 'جدة',
      district: 'الروضة',
      street: 'شارع الأمير سلطان',
      buildingNo: '7421',
      postalCode: '23435',
      phone: '0122000000',
    });
    const branchOf = { B01: branch.id, B02: branch2.id };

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
        branchId: u.role === 'owner' ? null : branchOf[u.branch ?? 'B01'],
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

    // B02 floor and menu availability (one code path with PUT /menu-availability).
    const floor2 = await seedBranchFloor(tx, tenant.id, branch2.id, changeSeq, AREAS_BRANCH2);
    if (Object.keys(floor2).length > 0) created.push(`B02 floor: ${JSON.stringify(floor2)}`);
    if (await seedBranch2Availability(tx, tenant.id, branch2.id, changeSeq))
      created.push('B02 availability');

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

    // Jeddah (B02): H02 history, expenses and its own opening balances (#151).
    const history2 = await seedDemoHistory(tx, {
      tenantId: tenant.id,
      branchId: branch2.id,
      today,
      deviceCode: DEMO_HISTORY_BRANCH2_DEVICE_CODE,
      deviceName: 'سجل مبيعات فرع جدة',
      days: DEMO_BRANCH2_HISTORY_DAYS,
      prngSeed: DEMO_BRANCH2_HISTORY_SEED,
      volumeBp: DEMO_BRANCH2_VOLUME_BP,
    });
    if (history2)
      created.push(
        `B02 demo history: ${history2.days} days, ${history2.invoices} invoices, ${history2.creditNotes} credit notes`,
      );
    const expenses2 = await seedDemoExpenses(tx, {
      tenantId: tenant.id,
      branchId: branch2.id,
      createdBy: owner,
      today,
      list: DEMO_EXPENSES_BRANCH2,
    });
    if (expenses2 > 0) created.push(`B02 demo expenses: ${expenses2}`);
    if (
      await seedOpeningBalances(tx, {
        tenantId: tenant.id,
        branchId: branch2.id,
        today,
        amounts: OPENING_BALANCES_BRANCH2,
      })
    )
      created.push('B02 opening balances');

    return {
      tenantId: tenant.id,
      branchId: branch.id,
      branch2Id: branch2.id,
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
  // A freshly seeded database has no planner statistics until autovacuum runs, and the report
  // aggregates (also used by the AI tools under a 5 s timeout) crawl without them (8 s vs 12 ms).
  await db.execute(sql`analyze`);
  // M16 (§21.10): platform AI configuration (idempotent) + the demo tenant on the fake model.
  const ai = await seedAiPlatform(db, { includeFake: env.DEPLOY_ENV !== 'production' });
  if (await seedDemoAiConfig(db, result.tenantId, ai.fakeModelId))
    result.created.push('AI: demo tenant on the demo model');
  return result;
}

interface BranchSeed {
  code: string;
  nameAr: string;
  nameEn: string;
  /** Previous seeded English name: a row still carrying it is renamed once. */
  legacyNameEn?: string;
  city: string;
  district: string;
  street: string;
  buildingNo?: string;
  postalCode?: string;
  phone: string;
}

/** Finds the branch by code or creates it; renames a legacy-named row once (version + 1, change_seq). */
async function ensureBranch(
  tx: Tx,
  tenantId: string,
  changeSeq: number,
  created: string[],
  d: BranchSeed,
): Promise<typeof branches.$inferSelect> {
  const [existing] = await tx
    .select()
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.code, d.code)))
    .limit(1);
  if (!existing) {
    const [row] = await tx
      .insert(branches)
      .values({
        id: newId(),
        tenantId,
        changeSeq,
        code: d.code,
        nameAr: d.nameAr,
        nameEn: d.nameEn,
        city: d.city,
        district: d.district,
        street: d.street,
        buildingNo: d.buildingNo ?? null,
        postalCode: d.postalCode ?? null,
        phone: d.phone,
      })
      .returning();
    if (!row) throw new Error(`branch ${d.code} missing after insert`);
    created.push(`branch ${d.code}`);
    return row;
  }
  if (d.legacyNameEn && existing.nameEn === d.legacyNameEn) {
    const [row] = await tx
      .update(branches)
      .set({
        nameAr: d.nameAr,
        nameEn: d.nameEn,
        changeSeq,
        version: sql`${branches.version} + 1`,
      })
      .where(and(eq(branches.tenantId, tenantId), eq(branches.id, existing.id)))
      .returning();
    created.push(`renamed branch ${d.code}`);
    return row ?? existing;
  }
  return existing;
}

/** Jeddah does not serve the "Family Meals" category or "Lamb Chops" (#151). Returns true when written. */
async function seedBranch2Availability(
  tx: Tx,
  tenantId: string,
  branchId: string,
  changeSeq: number,
): Promise<boolean> {
  const [cat] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.tenantId, tenantId),
        eq(categories.nameEn, 'Family Meals'),
        isNull(categories.deletedAt),
      ),
    )
    .limit(1);
  const [item] = await tx
    .select({ id: items.id })
    .from(items)
    .where(
      and(eq(items.tenantId, tenantId), eq(items.nameEn, 'Lamb Chops'), isNull(items.deletedAt)),
    )
    .limit(1);
  const off = await loadAvailability(tx, tenantId, branchId);
  const changes = [
    ...(cat && !off.unavailableCategoryIds.includes(cat.id)
      ? [{ categoryId: cat.id, isAvailable: false }]
      : []),
    ...(item && !off.unavailableItemIds.includes(item.id)
      ? [{ itemId: item.id, isAvailable: false }]
      : []),
  ];
  if (changes.length === 0) return false;
  await applyAvailabilityChanges(tx, tenantId, branchId, changeSeq, changes);
  return true;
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
  if (env.DEPLOY_ENV === 'production') {
    console.error('seed refused: DEPLOY_ENV=production never contains the demo tenant');
    process.exit(1);
  }
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    const res = await seedDemo(db, env);
    const admin = await bootstrapPlatformAdmin(db, env);
    if (admin !== 'skipped') console.log(`platform admin: ${admin}`);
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
