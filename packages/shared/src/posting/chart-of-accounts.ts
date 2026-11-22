import type { AccountType } from '../constants';

/*
 * Chart of accounts (M4.0 contract, ARCHITECTURE §13.1). Saudi-style, bilingual, 4-digit codes.
 * One copy per TENANT (accounts.tenant_id), inserted by apps/api/src/seed/chart-of-accounts.ts
 * (`seedChartOfAccounts(tx, tenantId)`: inserts missing keys only, never renames or re-parents an
 * existing row) from the demo seed, the backfill script and, post-MVP, tenant signup.
 * Every seeded row carries its `key` in accounts.system_key, so posting resolves accounts by key.
 * Header rows (isPostable false) only group the reports; posting never touches them.
 * Data, not math: the accounting-zatca-specialist may refine names/codes with the master's OK.
 */

export const ACCOUNT_KEYS = [
  // headers
  'assets',
  'current_assets',
  'liabilities',
  'current_liabilities',
  'equity',
  'revenue',
  'expenses',
  'cost_of_sales',
  'operating_expenses',
  'other_expenses',
  // assets
  'cash_on_hand',
  'petty_cash',
  'card_clearing',
  'bank',
  'vat_input',
  'other_receivables',
  // liabilities
  'vat_output',
  'other_payables',
  // equity
  'opening_equity',
  'retained_earnings',
  // revenue
  'sales_revenue',
  'sales_discounts',
  'sales_returns',
  // cost of sales (expense categories)
  'exp_food_purchases',
  'exp_packaging',
  // operating expenses (expense categories)
  'exp_salaries',
  'exp_rent',
  'exp_utilities',
  'exp_telecom',
  'exp_maintenance',
  'exp_cleaning',
  'exp_marketing',
  'exp_delivery_commissions',
  'exp_bank_fees',
  'exp_government_fees',
  'exp_other',
  // other (system-only)
  'cash_over_short',
] as const;
export type AccountKey = (typeof ACCOUNT_KEYS)[number];

/** Accounts the posting rules reference by key (all postable). */
export const POSTING_ACCOUNT_KEYS = [
  'cash_on_hand',
  'petty_cash',
  'card_clearing',
  'bank',
  'vat_input',
  'vat_output',
  'sales_revenue',
  'sales_discounts',
  'sales_returns',
  'cash_over_short',
  'opening_equity',
] as const satisfies readonly AccountKey[];
export type PostingAccountKey = (typeof POSTING_ACCOUNT_KEYS)[number];

/** Expense-type postable accounts that are NOT offered as expense categories (posted by rules only). */
export const SYSTEM_ONLY_EXPENSE_KEYS = [
  'cash_over_short',
] as const satisfies readonly AccountKey[];

/** P&L sections are chosen by the nearest header ancestor's key (shared buildProfitLoss). */
export const PNL_SECTION_HEADER_KEYS = {
  costOfSales: 'cost_of_sales',
  operatingExpenses: 'operating_expenses',
} as const satisfies Record<string, AccountKey>;

export type CoaAccountSeed = {
  key: AccountKey;
  /** accounts.code, unique per tenant. */
  code: string;
  nameAr: string;
  nameEn: string;
  type: AccountType;
  /** Parent header key (seeded before its children; same type as the child). */
  parentKey: AccountKey | null;
  isPostable: boolean;
};

const H = (
  key: AccountKey,
  code: string,
  nameAr: string,
  nameEn: string,
  type: AccountType,
  parentKey: AccountKey | null,
): CoaAccountSeed => ({ key, code, nameAr, nameEn, type, parentKey, isPostable: false });
const A = (
  key: AccountKey,
  code: string,
  nameAr: string,
  nameEn: string,
  type: AccountType,
  parentKey: AccountKey,
): CoaAccountSeed => ({ key, code, nameAr, nameEn, type, parentKey, isPostable: true });

/** In insertion order: every parent precedes its children. One row per ACCOUNT_KEYS entry. */
export const CHART_OF_ACCOUNTS: readonly CoaAccountSeed[] = [
  H('assets', '1000', 'الأصول', 'Assets', 'asset', null),
  H('current_assets', '1100', 'الأصول المتداولة', 'Current assets', 'asset', 'assets'),
  A(
    'cash_on_hand',
    '1101',
    'نقدية أدراج نقاط البيع',
    'POS cash drawers',
    'asset',
    'current_assets',
  ),
  A('petty_cash', '1102', 'الصندوق الرئيسي', 'Main cash box', 'asset', 'current_assets'),
  A(
    'card_clearing',
    '1103',
    'مستحقات الشبكة (مدى والبطاقات)',
    'Card settlements receivable (mada/cards)',
    'asset',
    'current_assets',
  ),
  A('bank', '1104', 'البنك', 'Bank', 'asset', 'current_assets'),
  A(
    'vat_input',
    '1105',
    'ضريبة القيمة المضافة - المدخلات',
    'VAT input (recoverable)',
    'asset',
    'current_assets',
  ),
  // M14 (user decision 2026-11-22): balances carried over from before Diyaf that no rule posts,
  // e.g. a VAT refund due from ZATCA for a period before the opening date (opening balances only).
  A('other_receivables', '1106', 'ذمم مدينة أخرى', 'Other receivables', 'asset', 'current_assets'),

  H('liabilities', '2000', 'الخصوم', 'Liabilities', 'liability', null),
  H(
    'current_liabilities',
    '2100',
    'الخصوم المتداولة',
    'Current liabilities',
    'liability',
    'liabilities',
  ),
  A(
    'vat_output',
    '2101',
    'ضريبة القيمة المضافة - المخرجات',
    'VAT output (payable)',
    'liability',
    'current_liabilities',
  ),
  // M14 (user decision 2026-11-22): e.g. VAT owed to ZATCA for a period before the opening date.
  A(
    'other_payables',
    '2105',
    'ذمم دائنة أخرى',
    'Other payables',
    'liability',
    'current_liabilities',
  ),

  H('equity', '3000', 'حقوق الملكية', 'Equity', 'equity', null),
  A(
    'opening_equity',
    '3101',
    'رأس المال والأرصدة الافتتاحية',
    'Capital and opening balances',
    'equity',
    'equity',
  ),
  A('retained_earnings', '3102', 'الأرباح المبقاة', 'Retained earnings', 'equity', 'equity'),

  H('revenue', '4000', 'الإيرادات', 'Revenue', 'revenue', null),
  A('sales_revenue', '4101', 'إيرادات المبيعات', 'Sales revenue', 'revenue', 'revenue'),
  A('sales_discounts', '4102', 'خصومات المبيعات', 'Sales discounts', 'revenue', 'revenue'),
  A('sales_returns', '4103', 'مردودات المبيعات', 'Sales returns', 'revenue', 'revenue'),

  H('expenses', '5000', 'المصروفات', 'Expenses', 'expense', null),
  H('cost_of_sales', '5100', 'تكلفة المبيعات', 'Cost of sales', 'expense', 'expenses'),
  A(
    'exp_food_purchases',
    '5101',
    'مشتريات المواد الغذائية',
    'Food and ingredient purchases',
    'expense',
    'cost_of_sales',
  ),
  A(
    'exp_packaging',
    '5102',
    'مواد التغليف والتقديم',
    'Packaging and disposables',
    'expense',
    'cost_of_sales',
  ),
  H(
    'operating_expenses',
    '5200',
    'المصروفات التشغيلية',
    'Operating expenses',
    'expense',
    'expenses',
  ),
  A(
    'exp_salaries',
    '5201',
    'الرواتب والأجور',
    'Salaries and wages',
    'expense',
    'operating_expenses',
  ),
  A('exp_rent', '5202', 'الإيجار', 'Rent', 'expense', 'operating_expenses'),
  A(
    'exp_utilities',
    '5203',
    'الكهرباء والمياه',
    'Electricity and water',
    'expense',
    'operating_expenses',
  ),
  A(
    'exp_telecom',
    '5204',
    'الاتصالات والإنترنت',
    'Telecom and internet',
    'expense',
    'operating_expenses',
  ),
  A(
    'exp_maintenance',
    '5205',
    'الصيانة والإصلاح',
    'Maintenance and repairs',
    'expense',
    'operating_expenses',
  ),
  A(
    'exp_cleaning',
    '5206',
    'النظافة والمستلزمات',
    'Cleaning and supplies',
    'expense',
    'operating_expenses',
  ),
  A(
    'exp_marketing',
    '5207',
    'التسويق والإعلان',
    'Marketing and advertising',
    'expense',
    'operating_expenses',
  ),
  A(
    'exp_delivery_commissions',
    '5208',
    'عمولات تطبيقات التوصيل',
    'Delivery app commissions',
    'expense',
    'operating_expenses',
  ),
  A(
    'exp_bank_fees',
    '5209',
    'الرسوم البنكية وعمولات الشبكة',
    'Bank and card fees',
    'expense',
    'operating_expenses',
  ),
  A(
    'exp_government_fees',
    '5210',
    'الرسوم الحكومية',
    'Government fees',
    'expense',
    'operating_expenses',
  ),
  A('exp_other', '5299', 'مصروفات أخرى', 'Other expenses', 'expense', 'operating_expenses'),
  H('other_expenses', '5900', 'فروقات وبنود أخرى', 'Other items', 'expense', 'expenses'),
  A(
    'cash_over_short',
    '5901',
    'عجز وزيادة النقدية',
    'Cash over and short',
    'expense',
    'other_expenses',
  ),
];

/**
 * An expense category = an active, postable, live expense-type account that is not system-only
 * (`SYSTEM_ONLY_EXPENSE_KEYS`). Accounts added later without a system_key qualify too.
 * Used by GET /accounts?expenseCategory=true and by POST /expenses (400 not_expense_category).
 */
export function isExpenseCategory(a: {
  type: AccountType | string;
  isPostable: boolean;
  isActive: boolean;
  systemKey: string | null;
}): boolean {
  return (
    a.type === 'expense' &&
    a.isPostable &&
    a.isActive &&
    !(SYSTEM_ONLY_EXPENSE_KEYS as readonly string[]).includes(a.systemKey ?? '')
  );
}
