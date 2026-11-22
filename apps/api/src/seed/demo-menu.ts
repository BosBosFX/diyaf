import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newId } from '@diyaf/shared';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db/client';
import {
  areas,
  branches,
  categories,
  itemModifierGroups,
  items,
  kitchenStations,
  modifierGroups,
  modifiers,
  tables,
  tenants,
} from '../db/schema';
import type { Env } from '../env';

/**
 * Demo menu, floor and settings for a Saudi family restaurant.
 * Idempotent: rows are looked up by their English name (scoped to the tenant); missing rows are
 * inserted, rows whose seeded values differ are updated (version + change_seq bumped), identical
 * rows are left alone. Prices are integer halalas, VAT-inclusive.
 */

const ASSET_DIR = fileURLToPath(new URL('./assets/menu/', import.meta.url));

type Row = Record<string, unknown>;

interface Ctx {
  tx: Tx;
  tenantId: string;
  changeSeq: number;
  counts: Record<string, number>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any;

/** Finds the live row matching `where`; inserts it, or updates it when seeded values changed. */
async function upsert(ctx: Ctx, table: AnyTable, where: SQL, values: Row, label: string) {
  const [existing] = (await ctx.tx
    .select()
    .from(table)
    .where(and(eq(table.tenantId, ctx.tenantId), isNull(table.deletedAt), where))
    .limit(1)) as Row[];
  if (!existing) {
    const id = newId();
    await ctx.tx
      .insert(table)
      .values({ id, tenantId: ctx.tenantId, changeSeq: ctx.changeSeq, ...values });
    ctx.counts[`${label}+`] = (ctx.counts[`${label}+`] ?? 0) + 1;
    return id;
  }
  const changed = Object.entries(values).some(([k, v]) => (existing[k] ?? null) !== (v ?? null));
  if (changed) {
    await ctx.tx
      .update(table)
      .set({ ...values, changeSeq: ctx.changeSeq, version: sql`${table.version} + 1` })
      .where(eq(table.id, existing.id as string));
    ctx.counts[`${label}~`] = (ctx.counts[`${label}~`] ?? 0) + 1;
  }
  return existing.id as string;
}

// --------------------------------------------------------------------------------------------
// Data
// --------------------------------------------------------------------------------------------

const STATIONS = [
  { key: 'grill', ar: 'المشويات', en: 'Grill' },
  { key: 'kitchen', ar: 'المطبخ', en: 'Kitchen' },
  { key: 'cold', ar: 'البارد والسلطات', en: 'Cold & Salads' },
  { key: 'bar', ar: 'المشروبات', en: 'Drinks Bar' },
] as const;
type StationKey = (typeof STATIONS)[number]['key'];

const CATEGORIES = [
  {
    key: 'main',
    ar: 'الأطباق الرئيسية',
    en: 'Main Dishes',
    color: '#0B6653',
    image: 'chicken_mandi',
  },
  { key: 'grills', ar: 'المشويات', en: 'Grills', color: '#B4532A', image: 'mixed_grill' },
  { key: 'family', ar: 'وجبات عائلية', en: 'Family Meals', color: '#7A5C3E', image: 'lamb_mandi' },
  {
    key: 'starters',
    ar: 'المقبلات والسلطات',
    en: 'Starters & Salads',
    color: '#4F8A5B',
    image: 'hummus',
  },
  {
    key: 'pastry',
    ar: 'المطبق والسندويتشات',
    en: 'Pastries & Sandwiches',
    color: '#C28E2F',
    image: 'meat_mutabbaq',
  },
  { key: 'desserts', ar: 'الحلويات', en: 'Desserts', color: '#A8576B', image: 'kunafa' },
  {
    key: 'drinks',
    ar: 'المشروبات',
    en: 'Beverages',
    color: '#2C7DA0',
    image: 'arabic_coffee_dallah',
  },
] as const;
type CategoryKey = (typeof CATEGORIES)[number]['key'];

interface ModifierDef {
  ar: string;
  en: string;
  delta?: number;
  isDefault?: boolean;
}
interface GroupDef {
  key: string;
  ar: string;
  en: string;
  selection: 'single' | 'multi';
  min: number;
  max: number;
  modifiers: ModifierDef[];
}

const GROUPS: GroupDef[] = [
  {
    key: 'portion_chicken',
    ar: 'الحصة',
    en: 'Portion',
    selection: 'single',
    min: 1,
    max: 1,
    modifiers: [
      { ar: 'ربع', en: 'Quarter', delta: 0, isDefault: true },
      { ar: 'نص', en: 'Half', delta: 1800 },
      { ar: 'حبة', en: 'Whole', delta: 4200 },
    ],
  },
  {
    key: 'portion_lamb',
    ar: 'حصة اللحم',
    en: 'Lamb Portion',
    selection: 'single',
    min: 1,
    max: 1,
    modifiers: [
      { ar: 'ربع', en: 'Quarter', delta: 0, isDefault: true },
      { ar: 'نص', en: 'Half', delta: 2700 },
      { ar: 'حبة', en: 'Whole', delta: 9500 },
    ],
  },
  {
    key: 'rice',
    ar: 'نوع الرز',
    en: 'Rice Type',
    selection: 'single',
    min: 1,
    max: 1,
    modifiers: [
      { ar: 'كبسة', en: 'Kabsa', isDefault: true },
      { ar: 'مندي', en: 'Mandi' },
      { ar: 'بخاري', en: 'Bukhari' },
    ],
  },
  {
    key: 'extras',
    ar: 'الإضافات',
    en: 'Extras',
    selection: 'multi',
    min: 0,
    max: 5,
    modifiers: [
      { ar: 'رز إضافي', en: 'Extra Rice', delta: 800 },
      { ar: 'صلصة دقوس', en: 'Extra Daqqus Sauce', delta: 200 },
      { ar: 'خبز إضافي', en: 'Extra Bread', delta: 100 },
      { ar: 'سلطة جانبية', en: 'Side Salad', delta: 500 },
      { ar: 'لبن زبادي', en: 'Yoghurt', delta: 300 },
    ],
  },
  {
    key: 'without',
    ar: 'بدون',
    en: 'Without',
    selection: 'multi',
    min: 0,
    max: 4,
    modifiers: [
      { ar: 'بدون بصل', en: 'No Onion' },
      { ar: 'بدون طماطم', en: 'No Tomato' },
      { ar: 'بدون حار', en: 'Not Spicy' },
      { ar: 'بدون ثوم', en: 'No Garlic' },
    ],
  },
  {
    key: 'drink_size',
    ar: 'حجم المشروب',
    en: 'Drink Size',
    selection: 'single',
    min: 1,
    max: 1,
    modifiers: [
      { ar: 'صغير', en: 'Small', delta: 0, isDefault: true },
      { ar: 'وسط', en: 'Medium', delta: 300 },
      { ar: 'كبير', en: 'Large', delta: 600 },
    ],
  },
  {
    key: 'sugar',
    ar: 'السكر',
    en: 'Sugar',
    selection: 'single',
    min: 1,
    max: 1,
    modifiers: [
      { ar: 'سادة', en: 'No Sugar' },
      { ar: 'سكر خفيف', en: 'Light Sugar' },
      { ar: 'سكر وسط', en: 'Medium Sugar', isDefault: true },
      { ar: 'سكر زيادة', en: 'Extra Sugar' },
    ],
  },
];

interface ItemDef {
  /** English name doubles as the idempotency key. Also the image key unless `image` is given. */
  key: string;
  cat: CategoryKey;
  station: StationKey;
  ar: string;
  en: string;
  descAr: string;
  descEn: string;
  price: number;
  groups: string[];
  /** Image key, or null for no image. Defaults to `key`. */
  image?: string | null;
}

const ITEMS: ItemDef[] = [
  // Main dishes
  {
    key: 'chicken_kabsa',
    cat: 'main',
    station: 'kitchen',
    ar: 'كبسة دجاج',
    en: 'Chicken Kabsa',
    descAr: 'رز بسمتي بالبهارات السعودية مع دجاج طري وصلصة دقوس',
    descEn: 'Spiced basmati rice with tender chicken and daqqus sauce',
    price: 3500,
    groups: ['portion_chicken', 'extras', 'without'],
  },
  {
    key: 'lamb_kabsa',
    cat: 'main',
    station: 'kitchen',
    ar: 'كبسة لحم',
    en: 'Lamb Kabsa',
    descAr: 'لحم غنم نعيمي مطهو ببطء فوق رز الكبسة',
    descEn: 'Slow-cooked lamb served over fragrant kabsa rice',
    price: 3600,
    groups: ['portion_lamb', 'extras', 'without'],
  },
  {
    key: 'chicken_mandi',
    cat: 'main',
    station: 'kitchen',
    ar: 'مندي دجاج',
    en: 'Chicken Mandi',
    descAr: 'دجاج مدخّن على الطريقة اليمنية مع رز المندي',
    descEn: 'Smoky Yemeni-style chicken on mandi rice',
    price: 3600,
    groups: ['portion_chicken', 'extras', 'without'],
  },
  {
    key: 'lamb_mandi',
    cat: 'main',
    station: 'kitchen',
    ar: 'مندي لحم',
    en: 'Lamb Mandi',
    descAr: 'لحم غنم ينضج في التنور حتى يذوب مع رز المندي',
    descEn: 'Tandoor-cooked lamb that falls off the bone, on mandi rice',
    price: 3800,
    groups: ['portion_lamb', 'extras', 'without'],
  },
  {
    key: 'chicken_mathbi',
    cat: 'main',
    station: 'grill',
    ar: 'مظبي دجاج',
    en: 'Chicken Mathbi',
    descAr: 'دجاج مشوي على الحجر الساخن مع الرز والسلطة',
    descEn: 'Hot-stone grilled chicken with rice and salad',
    price: 4200,
    groups: ['portion_chicken', 'rice', 'extras', 'without'],
  },
  {
    key: 'plain_mandi_rice',
    cat: 'main',
    station: 'kitchen',
    ar: 'رز مندي',
    en: 'Mandi Rice',
    descAr: 'طبق رز مندي جانبي',
    descEn: 'Side dish of mandi rice',
    price: 1200,
    groups: ['extras'],
  },
  // Grills
  {
    key: 'mixed_grill',
    cat: 'grills',
    station: 'grill',
    ar: 'مشاوي مشكلة',
    en: 'Mixed Grill',
    descAr: 'تشكيلة من الكباب والشيش طاووق وريش الغنم مع الرز',
    descEn: 'Kebab, shish tawook and lamb ribs with rice',
    price: 7900,
    groups: ['rice', 'extras', 'without'],
  },
  {
    key: 'shish_tawook',
    cat: 'grills',
    station: 'grill',
    ar: 'شيش طاووق',
    en: 'Shish Tawook',
    descAr: 'أسياخ دجاج متبلة بالثوم والليمون مشوية على الفحم',
    descEn: 'Charcoal-grilled chicken skewers marinated in garlic and lemon',
    price: 3900,
    groups: ['rice', 'extras', 'without'],
  },
  {
    key: 'kofta_kebab',
    cat: 'grills',
    station: 'grill',
    ar: 'كباب لحم',
    en: 'Lamb Kebab',
    descAr: 'لحم مفروم متبل مشوي على الفحم مع الطماطم المشوية',
    descEn: 'Spiced minced lamb grilled on charcoal with grilled tomato',
    price: 4200,
    groups: ['rice', 'extras', 'without'],
    image: 'kofta_kebab',
  },
  {
    key: 'lamb_chops',
    cat: 'grills',
    station: 'grill',
    ar: 'ريش غنم',
    en: 'Lamb Chops',
    descAr: 'ريش غنم طازجة مشوية بتتبيلة الأعشاب',
    descEn: 'Fresh lamb chops grilled with herb marinade',
    price: 6800,
    groups: ['rice', 'extras', 'without'],
  },
  // Family meals
  {
    key: 'family_kabsa',
    cat: 'family',
    station: 'kitchen',
    ar: 'وجبة كبسة عائلية',
    en: 'Family Kabsa Platter',
    descAr: 'صينية كبسة لحم تكفي ٤ إلى ٥ أشخاص مع سلطة وصلصة',
    descEn: 'Lamb kabsa platter for 4 to 5 people with salad and sauce',
    price: 11900,
    groups: ['extras', 'without'],
    image: 'lamb_kabsa',
  },
  {
    key: 'family_grill',
    cat: 'family',
    station: 'grill',
    ar: 'وجبة مشاوي عائلية',
    en: 'Family Grill Platter',
    descAr: 'مشاوي مشكلة مع رز وخبز وسلطات تكفي ٤ أشخاص',
    descEn: 'Mixed grill with rice, bread and salads for 4 people',
    price: 18900,
    groups: ['rice', 'extras'],
    image: 'mixed_grill',
  },
  // Starters & salads
  {
    key: 'hummus',
    cat: 'starters',
    station: 'cold',
    ar: 'حمص',
    en: 'Hummus',
    descAr: 'حمص بالطحينة وزيت الزيتون',
    descEn: 'Chickpea dip with tahini and olive oil',
    price: 1400,
    groups: ['extras', 'without'],
  },
  {
    key: 'mutabbal',
    cat: 'starters',
    station: 'cold',
    ar: 'متبل',
    en: 'Mutabbal',
    descAr: 'باذنجان مشوي بالطحينة والثوم',
    descEn: 'Smoky roasted eggplant with tahini and garlic',
    price: 1500,
    groups: ['extras', 'without'],
  },
  {
    key: 'fattoush',
    cat: 'starters',
    station: 'cold',
    ar: 'فتوش',
    en: 'Fattoush',
    descAr: 'خضار طازجة مع الخبز المحمص ودبس الرمان',
    descEn: 'Fresh vegetables with crispy bread and pomegranate molasses',
    price: 1800,
    groups: ['without'],
  },
  {
    key: 'tabbouleh',
    cat: 'starters',
    station: 'cold',
    ar: 'تبولة',
    en: 'Tabbouleh',
    descAr: 'بقدونس وطماطم وبرغل بعصير الليمون',
    descEn: 'Parsley, tomato and bulgur with lemon juice',
    price: 1800,
    groups: ['without'],
  },
  {
    key: 'green_salad',
    cat: 'starters',
    station: 'cold',
    ar: 'سلطة خضراء',
    en: 'Green Salad',
    descAr: 'خس وخيار وطماطم وجزر',
    descEn: 'Lettuce, cucumber, tomato and carrot',
    price: 1200,
    groups: ['without'],
  },
  {
    key: 'sambusa',
    cat: 'starters',
    station: 'kitchen',
    ar: 'سمبوسة',
    en: 'Sambusa',
    descAr: 'أربع قطع سمبوسة مقرمشة بالجبن أو اللحم',
    descEn: 'Four crispy sambusa with cheese or meat filling',
    price: 1300,
    groups: ['without'],
  },
  // Pastries & sandwiches
  {
    key: 'meat_mutabbaq',
    cat: 'pastry',
    station: 'kitchen',
    ar: 'مطبق لحم',
    en: 'Meat Mutabbaq',
    descAr: 'عجينة مقرمشة محشوة باللحم والبصل والبيض',
    descEn: 'Crispy pastry stuffed with minced meat, onion and egg',
    price: 1800,
    groups: ['without'],
  },
  {
    key: 'chicken_shawarma_wrap',
    cat: 'pastry',
    station: 'grill',
    ar: 'شاورما دجاج',
    en: 'Chicken Shawarma',
    descAr: 'شاورما دجاج مع الثوم والمخلل في خبز صاج',
    descEn: 'Chicken shawarma with garlic sauce and pickles in saj bread',
    price: 1500,
    groups: ['extras', 'without'],
  },
  {
    key: 'falafel_sandwich',
    cat: 'pastry',
    station: 'kitchen',
    ar: 'ساندويتش فلافل',
    en: 'Falafel Sandwich',
    descAr: 'فلافل طازجة مع الطحينة والخضار',
    descEn: 'Fresh falafel with tahini and vegetables',
    price: 1000,
    groups: ['without'],
  },
  // Desserts
  {
    key: 'kunafa',
    cat: 'desserts',
    station: 'kitchen',
    ar: 'كنافة بالجبن',
    en: 'Cheese Kunafa',
    descAr: 'كنافة ناعمة بالجبن الساخن والقطر',
    descEn: 'Warm kunafa filled with melted cheese and syrup',
    price: 2200,
    groups: [],
  },
  {
    key: 'umm_ali',
    cat: 'desserts',
    station: 'kitchen',
    ar: 'أم علي',
    en: 'Umm Ali',
    descAr: 'حلى ساخن بالحليب والمكسرات والقشطة',
    descEn: 'Warm milk pudding with nuts and cream',
    price: 1800,
    groups: [],
  },
  {
    key: 'luqaimat',
    cat: 'desserts',
    station: 'kitchen',
    ar: 'لقيمات',
    en: 'Luqaimat',
    descAr: 'كرات عجين مقلية مع دبس التمر',
    descEn: 'Fried dough balls drizzled with date syrup',
    price: 1500,
    groups: [],
  },
  {
    key: 'basbousa',
    cat: 'desserts',
    station: 'kitchen',
    ar: 'بسبوسة',
    en: 'Basbousa',
    descAr: 'كيك سميد بالقطر واللوز',
    descEn: 'Semolina cake soaked in syrup, topped with almond',
    price: 1400,
    groups: [],
  },
  // Beverages
  {
    key: 'arabic_coffee_dallah',
    cat: 'drinks',
    station: 'bar',
    ar: 'قهوة سعودية دلة',
    en: 'Saudi Coffee (Dallah)',
    descAr: 'دلة قهوة سعودية بالهيل تكفي شخصين إلى ثلاثة',
    descEn: 'Dallah of cardamom Saudi coffee for 2 to 3 people',
    price: 2500,
    groups: ['sugar'],
  },
  {
    key: 'coffee_with_dates',
    cat: 'drinks',
    station: 'bar',
    ar: 'قهوة مع تمر',
    en: 'Coffee with Dates',
    descAr: 'فنجان قهوة سعودية مع تمر سكري',
    descEn: 'Saudi coffee cup served with sukkari dates',
    price: 1200,
    groups: ['sugar'],
  },
  {
    key: 'mint_tea',
    cat: 'drinks',
    station: 'bar',
    ar: 'شاي بالنعناع',
    en: 'Mint Tea',
    descAr: 'شاي أخضر بالنعناع الطازج',
    descEn: 'Green tea with fresh mint',
    price: 800,
    groups: ['sugar'],
  },
  {
    key: 'karak',
    cat: 'drinks',
    station: 'bar',
    ar: 'شاي كرك',
    en: 'Karak Tea',
    descAr: 'شاي بالحليب والهيل',
    descEn: 'Milk tea with cardamom',
    price: 500,
    groups: ['sugar'],
    image: null,
  },
  {
    key: 'fresh_orange_juice',
    cat: 'drinks',
    station: 'bar',
    ar: 'عصير برتقال طازج',
    en: 'Fresh Orange Juice',
    descAr: 'برتقال طازج معصور عند الطلب',
    descEn: 'Freshly squeezed orange juice',
    price: 1400,
    groups: ['drink_size'],
  },
  {
    key: 'lemon_mint_juice',
    cat: 'drinks',
    station: 'bar',
    ar: 'ليمون بالنعناع',
    en: 'Lemon Mint',
    descAr: 'عصير ليمون منعش مع النعناع',
    descEn: 'Refreshing lemon juice blended with mint',
    price: 1300,
    groups: ['drink_size'],
  },
  {
    key: 'laban',
    cat: 'drinks',
    station: 'bar',
    ar: 'لبن',
    en: 'Laban',
    descAr: 'لبن بارد منعش',
    descEn: 'Chilled salted yoghurt drink',
    price: 600,
    groups: ['drink_size'],
  },
  {
    key: 'soft_drink',
    cat: 'drinks',
    station: 'bar',
    ar: 'مشروب غازي',
    en: 'Soft Drink',
    descAr: 'مشروب غازي بارد',
    descEn: 'Chilled soft drink',
    price: 400,
    groups: ['drink_size'],
    image: null,
  },
  {
    key: 'water',
    cat: 'drinks',
    station: 'bar',
    ar: 'مياه',
    en: 'Water',
    descAr: 'مياه معدنية',
    descEn: 'Mineral water',
    price: 200,
    groups: [],
    image: null,
  },
];

const AREAS = [
  {
    ar: 'الصالة الرئيسية',
    en: 'Main Hall',
    tables: [
      ['T1', 2],
      ['T2', 2],
      ['T3', 4],
      ['T4', 4],
      ['T5', 4],
      ['T6', 6],
    ],
  },
  {
    ar: 'الجلسات العائلية',
    en: 'Family Section',
    tables: [
      ['F1', 6],
      ['F2', 6],
      ['F3', 8],
      ['F4', 8],
    ],
  },
  {
    ar: 'الجلسات الخارجية',
    en: 'Outdoor',
    tables: [
      ['O1', 2],
      ['O2', 4],
      ['O3', 4],
      ['O4', 6],
    ],
  },
] as const;

/** M13 (#151): the Jeddah branch's own floor. */
export const AREAS_BRANCH2 = [
  {
    ar: 'الصالة',
    en: 'Main Hall',
    tables: [
      ['J1', 4],
      ['J2', 4],
      ['J3', 4],
      ['J4', 4],
      ['J5', 4],
      ['J6', 4],
    ],
  },
  {
    ar: 'قسم العائلات',
    en: 'Family Section',
    tables: [
      ['J7', 6],
      ['J8', 6],
      ['J9', 6],
      ['J10', 6],
    ],
  },
] as const;

/** Seeds one branch's areas and tables (idempotent, like the main branch's floor). */
export async function seedBranchFloor(
  tx: Tx,
  tenantId: string,
  branchId: string,
  changeSeq: number,
  floor: readonly {
    ar: string;
    en: string;
    tables: readonly (readonly [string, number])[];
  }[],
): Promise<Record<string, number>> {
  const ctx: Ctx = { tx, tenantId, changeSeq, counts: {} };
  await seedFloor(ctx, branchId, floor);
  return ctx.counts;
}

async function seedFloor(
  ctx: Ctx,
  branchId: string,
  floor: readonly { ar: string; en: string; tables: readonly (readonly [string, number])[] }[],
) {
  for (const [i, a] of floor.entries()) {
    const areaId = await upsert(
      ctx,
      areas,
      and(eq(areas.branchId, branchId), eq(areas.nameEn, a.en)) as SQL,
      { branchId, nameAr: a.ar, nameEn: a.en, sortOrder: i * 10 },
      'areas',
    );
    for (const [j, [name, capacity]] of a.tables.entries()) {
      await upsert(
        ctx,
        tables,
        and(eq(tables.branchId, branchId), eq(tables.name, name)) as SQL,
        { branchId, areaId, name, capacity, sortOrder: j * 10, isActive: true },
        'tables',
      );
    }
  }
}

// --------------------------------------------------------------------------------------------
// Seeding
// --------------------------------------------------------------------------------------------

export async function seedDemoMenu(
  tx: Tx,
  env: Env,
  tenantId: string,
  branchId: string,
  changeSeq: number,
): Promise<{ summary: string }> {
  const ctx: Ctx = { tx, tenantId, changeSeq, counts: {} };

  // Tenant settings, only when still empty.
  const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (tenant) {
    const patch: Row = {};
    if (!tenant.vatNumber) patch.vatNumber = '300000000000003';
    if (!tenant.crNumber) patch.crNumber = '1010000000';
    if (!tenant.receiptFooterAr) patch.receiptFooterAr = 'شكراً لزيارتكم';
    if (!tenant.receiptFooterEn) patch.receiptFooterEn = 'Thank you for visiting';
    if (Object.keys(patch).length > 0 || tenant.changeSeq === 0) {
      await tx
        .update(tenants)
        .set({ ...patch, changeSeq, version: sql`${tenants.version} + 1` })
        .where(eq(tenants.id, tenantId));
    }
  }

  // Branch address, only fields that are still empty.
  const [branch] = await tx.select().from(branches).where(eq(branches.id, branchId)).limit(1);
  if (branch) {
    const patch: Row = {};
    const addr = {
      city: 'الرياض',
      district: 'العليا',
      street: 'طريق الملك فهد',
      buildingNo: '8228',
      postalCode: '12211',
      additionalNo: '2323',
    } as const;
    for (const [k, v] of Object.entries(addr)) {
      if (!branch[k as keyof typeof addr]) patch[k] = v;
    }
    if (Object.keys(patch).length > 0) {
      await tx
        .update(branches)
        .set({ ...patch, changeSeq, version: sql`${branches.version} + 1` })
        .where(eq(branches.id, branchId));
    }
  }

  // Images: copy to UPLOAD_DIR/<tenantId>/seed-<key>.webp on every run (repairs a wiped volume).
  const uploadDir = path.resolve(env.UPLOAD_DIR, tenantId);
  await mkdir(uploadDir, { recursive: true });
  const imageUrl = async (key: string | null | undefined): Promise<string | null> => {
    if (!key) return null;
    const src = path.join(ASSET_DIR, `${key}.webp`);
    const hash = createHash('sha256')
      .update(await readFile(src))
      .digest('hex')
      .slice(0, 8);
    const file = `seed-${key}-${hash}.webp`;
    await copyFile(src, path.join(uploadDir, file));
    // Remove stale copies of this image (old hash, or the legacy unhashed name).
    for (const f of await readdir(uploadDir)) {
      if (
        f !== file &&
        (f === `seed-${key}.webp` ||
          (/^seed-.+-[0-9a-f]{8}\.webp$/.test(f) && f.slice(0, -14) === `seed-${key}`))
      ) {
        await unlink(path.join(uploadDir, f));
      }
    }
    return `/uploads/${tenantId}/${file}`;
  };

  // Kitchen stations
  const stationIds = new Map<string, string>();
  for (const [i, s] of STATIONS.entries()) {
    stationIds.set(
      s.key,
      await upsert(
        ctx,
        kitchenStations,
        eq(kitchenStations.nameEn, s.en),
        { nameAr: s.ar, nameEn: s.en, sortOrder: i * 10 },
        'stations',
      ),
    );
  }

  // Categories
  const categoryIds = new Map<string, string>();
  for (const [i, c] of CATEGORIES.entries()) {
    categoryIds.set(
      c.key,
      await upsert(
        ctx,
        categories,
        eq(categories.nameEn, c.en),
        {
          nameAr: c.ar,
          nameEn: c.en,
          color: c.color,
          imageUrl: await imageUrl(c.image),
          sortOrder: i * 10,
          isActive: true,
        },
        'categories',
      ),
    );
  }

  // Modifier groups and modifiers
  const groupIds = new Map<string, string>();
  for (const [i, g] of GROUPS.entries()) {
    const groupId = await upsert(
      ctx,
      modifierGroups,
      eq(modifierGroups.nameEn, g.en),
      {
        nameAr: g.ar,
        nameEn: g.en,
        selection: g.selection,
        minSelect: g.min,
        maxSelect: g.max,
        sortOrder: i * 10,
      },
      'modifierGroups',
    );
    groupIds.set(g.key, groupId);
    for (const [j, m] of g.modifiers.entries()) {
      await upsert(
        ctx,
        modifiers,
        and(eq(modifiers.groupId, groupId), eq(modifiers.nameEn, m.en)) as SQL,
        {
          groupId,
          nameAr: m.ar,
          nameEn: m.en,
          priceDelta: m.delta ?? 0,
          isDefault: m.isDefault ?? false,
          isActive: true,
          sortOrder: j * 10,
        },
        'modifiers',
      );
    }
  }

  // Items and their modifier groups
  for (const [i, it] of ITEMS.entries()) {
    const itemId = await upsert(
      ctx,
      items,
      eq(items.nameEn, it.en),
      {
        categoryId: categoryIds.get(it.cat),
        nameAr: it.ar,
        nameEn: it.en,
        descriptionAr: it.descAr,
        descriptionEn: it.descEn,
        price: it.price,
        vatRateBp: 1500,
        imageUrl: await imageUrl(it.image === undefined ? it.key : it.image),
        stationId: stationIds.get(it.station),
        sortOrder: i * 10,
        isActive: true,
      },
      'items',
    );
    for (const [j, gk] of it.groups.entries()) {
      const groupId = groupIds.get(gk);
      if (!groupId) throw new Error(`unknown modifier group ${gk}`);
      await upsert(
        ctx,
        itemModifierGroups,
        and(eq(itemModifierGroups.itemId, itemId), eq(itemModifierGroups.groupId, groupId)) as SQL,
        { itemId, groupId, sortOrder: j * 10 },
        'itemModifierGroups',
      );
    }
  }

  // Floor
  await seedFloor(ctx, branchId, AREAS);

  const summary = Object.entries(ctx.counts)
    .map(([k, v]) => `${k}${v}`)
    .join(', ');
  return { summary: summary || 'menu already up to date' };
}
