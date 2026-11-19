import { describe, expect, it } from 'vitest';
import { cashChange, planPayments, planRefundPayments, suggestCashTenders } from './payments';

describe('planPayments', () => {
  it('worked example: card 20.00 + cash 20.00 on 37.80 → cash applied 17.80, change 2.20', () => {
    expect(
      planPayments(3780, [
        { method: 'card', amount: 2000, reference: ' 4242 ' },
        { method: 'cash', amount: 2000 },
      ]),
    ).toEqual({
      payments: [
        { method: 'card', amount: 2000, tendered: null, changeGiven: null, reference: '4242' },
        { method: 'cash', amount: 1780, tendered: 2000, changeGiven: 220, reference: null },
      ],
      applied: 3780,
      remaining: 0,
      change: 220,
      complete: true,
      issues: [],
    });
  });

  it('cards are applied first even when cash was entered first', () => {
    const p = planPayments(3780, [
      { method: 'cash', amount: 5000 },
      { method: 'card', amount: 3000 },
    ]);
    expect(p.payments.map((x) => [x.method, x.amount, x.changeGiven])).toEqual([
      ['card', 3000, null],
      ['cash', 780, 4220],
    ]);
    expect(p.complete).toBe(true);
  });

  it('exact cash → no change; all-card split → no change', () => {
    expect(planPayments(1000, [{ method: 'cash', amount: 1000 }])).toMatchObject({
      change: 0,
      complete: true,
    });
    const cards = planPayments(1000, [
      { method: 'card', amount: 400 },
      { method: 'card', amount: 600, reference: '' },
    ]);
    expect(cards).toMatchObject({ change: 0, complete: true, remaining: 0 });
    expect(cards.payments[1]?.reference).toBeNull();
  });

  it('short tenders → incomplete with the remaining amount', () => {
    expect(
      planPayments(3780, [
        { method: 'card', amount: 1000 },
        { method: 'cash', amount: 500 },
      ]),
    ).toMatchObject({
      applied: 1500,
      remaining: 2280,
      change: 0,
      complete: false,
      issues: [],
    });
    expect(planPayments(3780, [])).toMatchObject({
      remaining: 3780,
      complete: false,
      payments: [],
    });
  });

  it('zero total (100 % discount) with no tenders → complete with no payments', () => {
    expect(planPayments(0, [])).toEqual({
      payments: [],
      applied: 0,
      remaining: 0,
      change: 0,
      complete: true,
      issues: [],
    });
  });

  it('zero total with a tender → nothing_due, incomplete', () => {
    expect(planPayments(0, [{ method: 'cash', amount: 100 }])).toMatchObject({
      payments: [],
      complete: false,
      issues: ['nothing_due'],
    });
  });

  it('a card larger than what is due → card_exceeds_due, skipped (change only from cash)', () => {
    const p = planPayments(1000, [{ method: 'card', amount: 1500 }]);
    expect(p).toMatchObject({
      payments: [],
      remaining: 1000,
      complete: false,
      issues: ['card_exceeds_due'],
    });
    // second card exceeds what the first left
    const q = planPayments(1000, [
      { method: 'card', amount: 800 },
      { method: 'card', amount: 300 },
    ]);
    expect(q).toMatchObject({ applied: 800, issues: ['card_exceeds_due'], complete: false });
  });

  it('cash after cards already cover the total → nothing_due', () => {
    expect(
      planPayments(1000, [
        { method: 'card', amount: 1000 },
        { method: 'cash', amount: 500 },
      ]),
    ).toMatchObject({
      applied: 1000,
      remaining: 0,
      complete: false,
      issues: ['nothing_due'],
    });
  });

  it('two cash tenders → multiple_cash (the first one is used)', () => {
    const p = planPayments(1000, [
      { method: 'cash', amount: 500 },
      { method: 'cash', amount: 600 },
    ]);
    expect(p.issues).toEqual(['multiple_cash']);
    expect(p.payments).toHaveLength(1);
    expect(p.complete).toBe(false);
  });

  it('non-positive or fractional tenders → amount_not_positive, never thrown', () => {
    for (const amount of [0, -100, 10.5, Number.NaN]) {
      expect(planPayments(1000, [{ method: 'card', amount }]).issues).toEqual([
        'amount_not_positive',
      ]);
      expect(planPayments(1000, [{ method: 'cash', amount }]).issues).toEqual([
        'amount_not_positive',
      ]);
    }
  });

  it('more than MAX_ORDER_PAYMENTS tenders → too_many_payments', () => {
    const tenders = Array.from({ length: 11 }, () => ({ method: 'card' as const, amount: 1 }));
    const p = planPayments(100, tenders);
    expect(p.issues).toContain('too_many_payments');
    expect(p.complete).toBe(false);
  });

  it('invariants: Σ amounts = applied ≤ total; cash tendered = amount + change', () => {
    const p = planPayments(12345, [
      { method: 'card', amount: 2345 },
      { method: 'card', amount: 5000 },
      { method: 'cash', amount: 10000 },
    ]);
    expect(p.payments.reduce((s, x) => s + x.amount, 0)).toBe(12345);
    const cash = p.payments.find((x) => x.method === 'cash');
    expect(cash && (cash.tendered ?? 0) - cash.amount).toBe(cash?.changeGiven);
    expect(p.change).toBe(5000);
  });

  it('rejects an invalid total (programmer error)', () => {
    expect(() => planPayments(-1, [])).toThrow(RangeError);
    expect(() => planPayments(1.5, [])).toThrow(RangeError);
  });
});

describe('cashChange', () => {
  it('tendered − due', () => {
    expect(cashChange(1780, 2000)).toBe(220);
    expect(cashChange(1780, 1780)).toBe(0);
  });
  it('throws when tendered < due or inputs are not halalas', () => {
    expect(() => cashChange(1780, 1779)).toThrow(RangeError);
    expect(() => cashChange(1.5, 2)).toThrow(RangeError);
  });
});

describe('suggestCashTenders', () => {
  it.each([
    [3780, [3780, 4000, 5000, 10000, 50000]],
    [4000, [4000, 5000, 10000, 50000]],
    [50000, [50000]],
    [1, [1, 500, 1000, 5000, 10000]],
    [12345, [12345, 12500, 13000, 15000, 20000]],
    [0, []],
  ])('due %i → %j', (due, expected) => expect(suggestCashTenders(due)).toEqual(expected));
});

describe('planRefundPayments', () => {
  it('mirrors payment rows (applied amounts, original order), ignores refunds', () => {
    expect(
      planRefundPayments([
        { kind: 'payment', method: 'card', amount: 2000 },
        { kind: 'payment', method: 'cash', amount: 1780 },
        { kind: 'refund', method: 'cash', amount: 1780 },
      ]),
    ).toEqual([
      { method: 'card', amount: 2000 },
      { method: 'cash', amount: 1780 },
    ]);
    expect(planRefundPayments([])).toEqual([]);
  });
});
