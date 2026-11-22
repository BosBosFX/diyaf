import type { AccountType } from '../constants';
import type { Halalas } from '../money';
import type { AccountKey } from './chart-of-accounts';

/*
 * M14 opening balances helpers (ARCHITECTURE §20.5, decisions #161, #162). Pure; used by the API
 * (validation of `{ id }` lines before postEvent) and the web form (account list, live preview).
 * Implemented in M14.2 (tests in
 * opening-balance.test.ts). The posting itself stays in rules.ts (`opening_balance`, `reversal`).
 */

/**
 * System accounts an opening line may never use: the POS drawers (they net to zero per closed
 * shift, #99), the balancing equity account (the rule adds that line itself) and the two VAT
 * accounts (M14.6 review: the VAT return is built from documents and nothing settles these
 * accounts, so an opening amount would stay forever; a carried-over VAT balance is not entered here).
 */
export const OPENING_BALANCE_EXCLUDED_KEYS = [
  'cash_on_hand',
  'opening_equity',
  'vat_input',
  'vat_output',
] as const satisfies readonly AccountKey[];

/** Balance-sheet types only: revenue/expense accounts never carry an opening balance. */
export const OPENING_BALANCE_ACCOUNT_TYPES = [
  'asset',
  'liability',
  'equity',
] as const satisfies readonly AccountType[];

/**
 * True when the account may carry an opening line: type in OPENING_BALANCE_ACCOUNT_TYPES, postable,
 * active, live (deletedAt null when given), and systemKey not in OPENING_BALANCE_EXCLUDED_KEYS.
 * Accounts without a systemKey (added later) qualify when the rest holds.
 */
export function isOpeningBalanceAccount(a: {
  type: AccountType | string;
  isPostable: boolean;
  isActive: boolean;
  systemKey: string | null;
  deletedAt?: Date | string | null;
}): boolean {
  if (!(OPENING_BALANCE_ACCOUNT_TYPES as readonly string[]).includes(a.type)) return false;
  if (a.isPostable !== true || a.isActive !== true) return false;
  // Live = deletedAt absent or null; any Date or timestamp string means soft-deleted.
  if (a.deletedAt !== undefined && a.deletedAt !== null) return false;
  if (
    a.systemKey !== null &&
    (OPENING_BALANCE_EXCLUDED_KEYS as readonly string[]).includes(a.systemKey)
  ) {
    return false;
  }
  return true;
}

/** asset → 'debit'; liability, equity → 'credit'. Any other type throws RangeError. */
export function openingBalanceNormalSide(type: AccountType | string): 'debit' | 'credit' {
  switch (type) {
    case 'asset':
      return 'debit';
    case 'liability':
    case 'equity':
      return 'credit';
    default:
      throw new RangeError(
        `openingBalanceNormalSide: '${String(type)}' is not a balance-sheet type`,
      );
  }
}

function checkedAmount(v: unknown, label: string): Halalas {
  if (!Number.isSafeInteger(v) || (v as number) < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer, got ${String(v)}`);
  }
  return v as Halalas;
}

function checkedSum(a: Halalas, b: Halalas, label: string): Halalas {
  const s = a + b;
  if (!Number.isSafeInteger(s)) throw new RangeError(`${label} exceeds the safe integer range`);
  return s;
}

/**
 * Live preview of what the rule will post (same math as rules.ts `opening_balance`):
 * totals of the input lines and the balancing opening_equity leg.
 *   d = Σ debit − Σ credit; d > 0 → equity { credit: d }; d < 0 → equity { debit: |d| }; 0 → both 0.
 * `entryTotal` = Σ debits of the resulting entry (0 when everything is 0 = "clear").
 * Throws RangeError on a non-safe or negative amount, or a line with both sides > 0.
 */
export function summarizeOpeningBalance(lines: readonly { debit: Halalas; credit: Halalas }[]): {
  totalDebit: Halalas;
  totalCredit: Halalas;
  equity: { debit: Halalas; credit: Halalas };
  entryTotal: Halalas;
} {
  let totalDebit = 0;
  let totalCredit = 0;
  lines.forEach((l, i) => {
    const d = checkedAmount(l.debit, `lines[${i}].debit`);
    const c = checkedAmount(l.credit, `lines[${i}].credit`);
    if (d > 0 && c > 0) throw new RangeError(`lines[${i}] has both debit and credit set`);
    totalDebit = checkedSum(totalDebit, d, 'Σ debit');
    totalCredit = checkedSum(totalCredit, c, 'Σ credit');
  });
  // Same balancing leg as rules.ts postOpeningBalance: equity takes the net, on the other side.
  const diff = totalDebit - totalCredit;
  const equity = { debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0 };
  // Σ debits of the resulting entry = Σ credits = max(Σ debit, Σ credit).
  const entryTotal = totalDebit + equity.debit;
  return { totalDebit, totalCredit, equity, entryTotal };
}
