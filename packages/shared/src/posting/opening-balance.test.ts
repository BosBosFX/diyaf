import { describe, expect, it } from 'vitest';
import { rng, uid } from '../internal/fixtures';
import {
  isOpeningBalanceAccount,
  openingBalanceNormalSide,
  OPENING_BALANCE_ACCOUNT_TYPES,
  OPENING_BALANCE_EXCLUDED_KEYS,
  summarizeOpeningBalance,
} from './opening-balance';
import { CHART_OF_ACCOUNTS } from './chart-of-accounts';
import { buildJournalEntry, type OpeningBalancePostingInput } from './rules';

/*
 * M14.2 opening-balance helpers (ARCHITECTURE §20.5, decisions #161, #162). Amounts in halalas.
 */

type Acc = Parameters<typeof isOpeningBalanceAccount>[0];
const acc = (o: Partial<Acc> = {}): Acc => ({
  type: 'asset',
  isPostable: true,
  isActive: true,
  systemKey: null,
  deletedAt: null,
  ...o,
});

describe('isOpeningBalanceAccount (#162)', () => {
  it.each<[string, Partial<Acc>, boolean]>([
    ['a live asset without systemKey (owner-added)', {}, true],
    ['petty_cash (main cash box)', { systemKey: 'petty_cash' }, true],
    ['bank', { systemKey: 'bank' }, true],
    ['card_clearing', { systemKey: 'card_clearing' }, true],
    ['other_receivables 1106 (asset)', { systemKey: 'other_receivables' }, true],
    ['other_payables 2105 (liability)', { type: 'liability', systemKey: 'other_payables' }, true],
    ['vat_input (excluded, M14.6)', { systemKey: 'vat_input' }, false],
    ['a liability', { type: 'liability' }, true],
    ['vat_output (excluded, M14.6)', { type: 'liability', systemKey: 'vat_output' }, false],
    ['an equity account', { type: 'equity' }, true],
    ['retained_earnings', { type: 'equity', systemKey: 'retained_earnings' }, true],
    ['deletedAt omitted', { deletedAt: undefined }, true],
    ['revenue', { type: 'revenue' }, false],
    ['sales_discounts (contra revenue)', { type: 'revenue', systemKey: 'sales_discounts' }, false],
    ['expense', { type: 'expense' }, false],
    ['an unknown type', { type: 'memo' }, false],
    ['a header (not postable)', { isPostable: false, systemKey: 'current_assets' }, false],
    ['inactive', { isActive: false }, false],
    ['soft-deleted (Date)', { deletedAt: new Date('2026-11-01T00:00:00Z') }, false],
    ['soft-deleted (ISO string)', { deletedAt: '2026-11-01T00:00:00.000Z' }, false],
    ['cash_on_hand (POS drawers, #99)', { systemKey: 'cash_on_hand' }, false],
    ['opening_equity (the rule adds it)', { type: 'equity', systemKey: 'opening_equity' }, false],
  ])('%s → %s', (_n, o, want) => {
    expect(isOpeningBalanceAccount(acc(o))).toBe(want);
  });

  it('every excluded key is rejected whatever the other flags', () => {
    for (const k of OPENING_BALANCE_EXCLUDED_KEYS) {
      for (const type of OPENING_BALANCE_ACCOUNT_TYPES) {
        expect(isOpeningBalanceAccount(acc({ type, systemKey: k }))).toBe(false);
      }
    }
  });
});

describe('openingBalanceNormalSide', () => {
  it('asset → debit; liability, equity → credit', () => {
    expect(openingBalanceNormalSide('asset')).toBe('debit');
    expect(openingBalanceNormalSide('liability')).toBe('credit');
    expect(openingBalanceNormalSide('equity')).toBe('credit');
  });

  it.each(['revenue', 'expense', '', 'ASSET'])('throws RangeError for %j', (t) => {
    expect(() => openingBalanceNormalSide(t)).toThrow(RangeError);
  });
});

describe('summarizeOpeningBalance', () => {
  it('demo seed figures: Dr 60,000.00 → Cr capital 60,000.00', () => {
    expect(
      summarizeOpeningBalance([
        { debit: 1_000_000, credit: 0 },
        { debit: 5_000_000, credit: 0 },
      ]),
    ).toEqual({
      totalDebit: 6_000_000,
      totalCredit: 0,
      equity: { debit: 0, credit: 6_000_000 },
      entryTotal: 6_000_000,
    });
  });

  it('net credit (overdraft + loan) → equity debited; entryTotal = Σ credits', () => {
    expect(
      summarizeOpeningBalance([
        { debit: 100_000, credit: 0 },
        { debit: 0, credit: 250_000 },
        { debit: 0, credit: 1_000_000 },
      ]),
    ).toEqual({
      totalDebit: 100_000,
      totalCredit: 1_250_000,
      equity: { debit: 1_150_000, credit: 0 },
      entryTotal: 1_250_000,
    });
  });

  it('balanced input → no equity; empty / all-zero → all 0 ("clear")', () => {
    expect(
      summarizeOpeningBalance([
        { debit: 70_000, credit: 0 },
        { debit: 0, credit: 70_000 },
      ]),
    ).toEqual({
      totalDebit: 70_000,
      totalCredit: 70_000,
      equity: { debit: 0, credit: 0 },
      entryTotal: 70_000,
    });
    const zero = { totalDebit: 0, totalCredit: 0, equity: { debit: 0, credit: 0 }, entryTotal: 0 };
    expect(summarizeOpeningBalance([])).toEqual(zero);
    expect(summarizeOpeningBalance([{ debit: 0, credit: 0 }])).toEqual(zero);
  });

  it.each<[string, { debit: number; credit: number }[]]>([
    ['both sides', [{ debit: 1, credit: 1 }]],
    ['negative debit', [{ debit: -1, credit: 0 }]],
    ['negative credit', [{ debit: 0, credit: -1 }]],
    ['fractional', [{ debit: 0.5, credit: 0 }]],
    ['NaN', [{ debit: Number.NaN, credit: 0 }]],
    ['unsafe', [{ debit: Number.MAX_SAFE_INTEGER + 1, credit: 0 }]],
    [
      'Σ beyond the safe range',
      [
        { debit: Number.MAX_SAFE_INTEGER, credit: 0 },
        { debit: 1, credit: 0 },
      ],
    ],
  ])('throws RangeError on %s', (_n, lines) => {
    expect(() => summarizeOpeningBalance(lines)).toThrow(RangeError);
  });

  it('equals the posting rule’s equity line and total for random inputs (property)', () => {
    const r = rng(2211202614);
    for (let n = 0; n < 500; n++) {
      const count = r(8);
      const lines = Array.from({ length: count }, (_, i) => {
        const a = r(5) === 0 ? 0 : 1 + r(20_000_000);
        const debitSide = r(2) === 0;
        return {
          account: { id: uid(9000 + i) },
          debit: debitSide ? a : 0,
          credit: debitSide ? 0 : a,
        };
      });
      const input: OpeningBalancePostingInput = {
        id: uid(9900 + n),
        branchId: uid(2),
        entryDate: '2026-11-01',
        memo: null,
        lines,
      };
      const s = summarizeOpeningBalance(lines);
      const draft = buildJournalEntry({ sourceType: 'opening_balance', openingBalance: input });
      if (draft === null) {
        expect(s.entryTotal).toBe(0);
        expect(s.equity).toEqual({ debit: 0, credit: 0 });
        continue;
      }
      const eq = draft.lines.filter(
        (l) => 'key' in l.account && l.account.key === 'opening_equity',
      );
      expect(eq.length).toBeLessThanOrEqual(1);
      expect({ debit: eq[0]?.debit ?? 0, credit: eq[0]?.credit ?? 0 }).toEqual(s.equity);
      expect(draft.total).toBe(s.entryTotal);
      const inputLines = draft.lines.filter((l) => 'id' in l.account);
      expect(inputLines.reduce((t, l) => t + l.debit, 0)).toBe(s.totalDebit);
      expect(inputLines.reduce((t, l) => t + l.credit, 0)).toBe(s.totalCredit);
    }
  });
});

describe('the seeded chart on the opening-balances screen', () => {
  it('offers exactly 1102, 1103, 1104, 1106, 2105 and 3102', () => {
    const offered = CHART_OF_ACCOUNTS.filter((a) =>
      isOpeningBalanceAccount({
        type: a.type,
        isPostable: a.isPostable,
        isActive: true,
        systemKey: a.key,
      }),
    ).map((a) => `${a.code} ${a.key} ${openingBalanceNormalSide(a.type)}`);
    expect(offered).toEqual([
      '1102 petty_cash debit',
      '1103 card_clearing debit',
      '1104 bank debit',
      '1106 other_receivables debit',
      '2105 other_payables credit',
      '3102 retained_earnings credit',
    ]);
  });
});
