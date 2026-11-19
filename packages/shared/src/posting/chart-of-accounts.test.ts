import { describe, expect, it } from 'vitest';
import { ACCOUNT_TYPES } from '../constants';
import {
  ACCOUNT_KEYS,
  CHART_OF_ACCOUNTS,
  PNL_SECTION_HEADER_KEYS,
  POSTING_ACCOUNT_KEYS,
  SYSTEM_ONLY_EXPENSE_KEYS,
  isExpenseCategory,
  type CoaAccountSeed,
} from './chart-of-accounts';

/* Structural checks of the seeded chart (ARCHITECTURE §13.1, decision #96). */

const byKey = new Map<string, CoaAccountSeed>(CHART_OF_ACCOUNTS.map((a) => [a.key, a]));
const get = (k: string) => byKey.get(k) as CoaAccountSeed;
const ARABIC = /[؀-ۿ]/;
/** Saudi-style first digit per account type. */
const TYPE_DIGIT = { asset: '1', liability: '2', equity: '3', revenue: '4', expense: '5' } as const;

describe('CHART_OF_ACCOUNTS structure', () => {
  it('has exactly one row per ACCOUNT_KEYS entry, in the same order', () => {
    expect(CHART_OF_ACCOUNTS.map((a) => a.key).sort()).toEqual([...ACCOUNT_KEYS].sort());
    expect(CHART_OF_ACCOUNTS).toHaveLength(ACCOUNT_KEYS.length);
  });

  it('keys and codes are unique; codes are 4 digits', () => {
    expect(new Set(CHART_OF_ACCOUNTS.map((a) => a.key)).size).toBe(CHART_OF_ACCOUNTS.length);
    expect(new Set(CHART_OF_ACCOUNTS.map((a) => a.code)).size).toBe(CHART_OF_ACCOUNTS.length);
    for (const a of CHART_OF_ACCOUNTS) expect(a.code, a.key).toMatch(/^\d{4}$/);
  });

  it('every parent precedes its children and is a header (not postable)', () => {
    const seen = new Set<string>();
    for (const a of CHART_OF_ACCOUNTS) {
      if (a.parentKey !== null) {
        expect(seen.has(a.parentKey), `${a.key} before its parent ${a.parentKey}`).toBe(true);
        expect(get(a.parentKey).isPostable, `${a.parentKey} must be a header`).toBe(false);
      }
      seen.add(a.key);
    }
  });

  it('roots are exactly the five type headers', () => {
    const roots = CHART_OF_ACCOUNTS.filter((a) => a.parentKey === null);
    expect(roots.map((a) => a.type).sort()).toEqual([...ACCOUNT_TYPES].sort());
    for (const r of roots) expect(r.isPostable).toBe(false);
  });

  it('a child has its parent’s type; the code’s first digit matches the type', () => {
    for (const a of CHART_OF_ACCOUNTS) {
      expect(ACCOUNT_TYPES).toContain(a.type);
      expect(a.code[0], a.key).toBe(TYPE_DIGIT[a.type]);
      if (a.parentKey !== null) expect(a.type, a.key).toBe(get(a.parentKey).type);
    }
  });

  it('a child’s code sorts after its parent’s and shares its first digit', () => {
    for (const a of CHART_OF_ACCOUNTS) {
      if (a.parentKey === null) continue;
      const p = get(a.parentKey);
      expect(a.code > p.code, `${a.key} ${a.code} vs ${p.code}`).toBe(true);
      expect(a.code[0]).toBe(p.code[0]);
    }
  });

  it('headers are exactly the accounts with children; leaves are postable', () => {
    const parents = new Set(CHART_OF_ACCOUNTS.map((a) => a.parentKey).filter((k) => k !== null));
    for (const a of CHART_OF_ACCOUNTS) expect(a.isPostable, a.key).toBe(!parents.has(a.key));
  });

  it('Arabic and English names are present (Arabic script in nameAr, Latin in nameEn)', () => {
    for (const a of CHART_OF_ACCOUNTS) {
      expect(a.nameAr.trim().length, a.key).toBeGreaterThan(0);
      expect(a.nameEn.trim().length, a.key).toBeGreaterThan(0);
      expect(a.nameAr, a.key).toMatch(ARABIC);
      expect(a.nameEn, a.key).toMatch(/^[A-Za-z][A-Za-z0-9 ,()/&-]*$/);
      expect(a.nameAr.length).toBeLessThanOrEqual(80);
      expect(a.nameEn.length).toBeLessThanOrEqual(80);
    }
    expect(new Set(CHART_OF_ACCOUNTS.map((a) => a.nameAr)).size).toBe(CHART_OF_ACCOUNTS.length);
    expect(new Set(CHART_OF_ACCOUNTS.map((a) => a.nameEn)).size).toBe(CHART_OF_ACCOUNTS.length);
  });
});

describe('accounts the posting rules use', () => {
  it('every POSTING_ACCOUNT_KEYS entry exists and is postable', () => {
    for (const k of POSTING_ACCOUNT_KEYS) {
      expect(byKey.has(k), k).toBe(true);
      expect(get(k).isPostable, k).toBe(true);
    }
  });

  it.each([
    ['cash_on_hand', 'asset', '1101'],
    ['petty_cash', 'asset', '1102'],
    ['card_clearing', 'asset', '1103'],
    ['bank', 'asset', '1104'],
    ['vat_input', 'asset', '1105'],
    ['vat_output', 'liability', '2101'],
    ['sales_revenue', 'revenue', '4101'],
    ['sales_discounts', 'revenue', '4102'],
    ['sales_returns', 'revenue', '4103'],
    ['cash_over_short', 'expense', '5901'],
    ['opening_equity', 'equity', '3101'],
  ])('%s is a %s account with code %s', (k, type, code) => {
    expect(get(k)).toMatchObject({ type, code, isPostable: true });
  });

  it('P&L section headers exist and are expense headers under "expenses"', () => {
    for (const k of Object.values(PNL_SECTION_HEADER_KEYS)) {
      expect(get(k)).toMatchObject({ type: 'expense', isPostable: false, parentKey: 'expenses' });
    }
  });

  it('system-only expense keys are postable expense accounts outside the P&L sections', () => {
    for (const k of SYSTEM_ONLY_EXPENSE_KEYS) {
      expect(get(k)).toMatchObject({ type: 'expense', isPostable: true });
      expect(Object.values(PNL_SECTION_HEADER_KEYS)).not.toContain(get(k).parentKey);
    }
  });
});

describe('isExpenseCategory', () => {
  const row = (
    a: CoaAccountSeed,
    o: Partial<{ isActive: boolean; systemKey: string | null }> = {},
  ) => ({
    type: a.type,
    isPostable: a.isPostable,
    isActive: true,
    systemKey: a.key as string | null,
    ...o,
  });

  it('the seeded categories are the postable expense accounts except cash_over_short', () => {
    const cats = CHART_OF_ACCOUNTS.filter((a) => isExpenseCategory(row(a))).map((a) => a.key);
    expect(cats).toEqual([
      'exp_food_purchases',
      'exp_packaging',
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
    ]);
    for (const k of cats) expect(k.startsWith('exp_')).toBe(true);
  });

  it('inactive, header, non-expense and system-only accounts are not categories', () => {
    expect(isExpenseCategory(row(get('exp_rent'), { isActive: false }))).toBe(false);
    expect(isExpenseCategory(row(get('operating_expenses')))).toBe(false);
    expect(isExpenseCategory(row(get('bank')))).toBe(false);
    expect(isExpenseCategory(row(get('cash_over_short')))).toBe(false);
  });

  it('a tenant-added expense account (no system key) qualifies', () => {
    expect(isExpenseCategory(row(get('exp_rent'), { systemKey: null }))).toBe(true);
  });
});
