import { describe, expect, it } from 'vitest';
import { DEFAULT_PIH } from '../constants';
import {
  IDS,
  WORKED,
  uid,
  workedLine,
  workedOrder,
  workedPayments,
  payment,
} from '../internal/fixtures';
import { planRefundPayments } from '../order/payments';
import { recomputeOrder } from '../order/totals';
import { invoiceDtoSchema, type OrderAggregate } from '../schemas/sales';
import { orderSettlePayloadSchema } from '../schemas/sync';
import { computeInvoiceHash } from './hash';
import { formatInvoiceNumber, parseInvoiceNumber } from './invoice-number';
import { issueInvoice, type InvoiceChainState, type IssueInvoiceInput } from './issue';
import { parseQrTlv } from './qr';

const EMPTY_CHAIN: InvoiceChainState = { lastCounter: 0, lastHash: DEFAULT_PIH };

function paidAggregate(): OrderAggregate {
  return recomputeOrder(workedOrder({ status: 'paid', paidAt: '2026-11-19T15:04:05.000Z' }), [
    workedLine(),
  ]);
}

function saleInput(overrides: Partial<IssueInvoiceInput> = {}): IssueInvoiceInput {
  return {
    id: WORKED.invoiceId,
    type: 'simplified',
    device: { id: IDS.device, code: 'P01' },
    branchId: IDS.branch,
    shiftId: IDS.shift,
    businessDate: '2026-11-19',
    issuedAt: WORKED.issuedAt,
    seller: { name: WORKED.sellerName, vatNumber: WORKED.sellerVatNumber },
    aggregate: paidAggregate(),
    payments: workedPayments(),
    receivedBy: IDS.user,
    credit: null,
    ...overrides,
  };
}

describe('issueInvoice: first invoice (worked example)', () => {
  const { invoice, nextChainState } = issueInvoice(EMPTY_CHAIN, saleInput());

  it('assigns counter 1, P01-000001, DEFAULT_PIH and the documented hash', () => {
    expect(invoice.counter).toBe(1);
    expect(invoice.invoiceNumber).toBe('P01-000001');
    expect(invoice.previousHash).toBe(DEFAULT_PIH);
    expect(invoice.issuedAt).toBe('2026-11-19T15:04:05Z');
    expect(invoice.hashScheme).toBe('json-v1');
    expect(invoice.hash).toBe(WORKED.hash);
    expect(nextChainState).toEqual({ lastCounter: 1, lastHash: WORKED.hash });
  });

  it('copies the order totals and builds the QR from them', () => {
    expect(invoice).toMatchObject({
      grossTotal: 4200,
      discountTotal: 420,
      total: 3780,
      vatTotal: 493,
      netTotal: 3287,
    });
    expect(parseQrTlv(invoice.qrBase64)).toEqual({
      sellerName: 'مطعم ضياف',
      vatNumber: '300000000000003',
      timestamp: '2026-11-19T15:04:05Z',
      total: '37.80',
      vatTotal: '4.93',
    });
  });

  it('satisfies invoiceDtoSchema and the order.settle payload schema', () => {
    expect(invoiceDtoSchema.safeParse(invoice).success).toBe(true);
    const agg = paidAggregate();
    const res = orderSettlePayloadSchema.safeParse({ ...agg, payments: workedPayments(), invoice });
    expect(res.success, JSON.stringify(res.error?.issues)).toBe(true);
  });

  it('is pure (same input → same output)', () => {
    expect(issueInvoice(EMPTY_CHAIN, saleInput())).toEqual(issueInvoice(EMPTY_CHAIN, saleInput()));
  });
});

describe('issueInvoice: the chain', () => {
  it('counter n uses hash(n−1) as PIH; invoices and credit notes share one counter', () => {
    let chain = EMPTY_CHAIN;
    const docs = [];
    for (let i = 0; i < 3; i++) {
      const r = issueInvoice(
        chain,
        saleInput({ id: uid(0x700 + i), payments: workedPayments(uid(0x700 + i)) }),
      );
      docs.push(r.invoice);
      chain = r.nextChainState;
    }
    // full refund of the 2nd sale, on the same device chain
    const original = docs[1];
    if (!original) throw new Error('missing');
    const creditId = uid(0x7ff);
    const refundAgg = recomputeOrder(
      workedOrder({ status: 'refunded', paidAt: '2026-11-19T15:04:05.000Z', version: 3 }),
      [workedLine()],
    );
    const refunds = planRefundPayments(workedPayments()).map((p, i) =>
      payment({ ...p, id: uid(0x800 + i), kind: 'refund', invoiceId: creditId }),
    );
    const credit = issueInvoice(
      chain,
      saleInput({
        id: creditId,
        type: 'credit_note',
        issuedAt: '2026-11-20T09:00:00.000Z',
        businessDate: '2026-11-20',
        aggregate: refundAgg,
        payments: refunds,
        credit: { originalInvoiceId: original.id, reason: 'wrong order', approvedBy: IDS.manager },
      }),
    );
    docs.push(credit.invoice);

    expect(docs.map((d) => d.counter)).toEqual([1, 2, 3, 4]);
    expect(docs.map((d) => d.invoiceNumber)).toEqual([
      'P01-000001',
      'P01-000002',
      'P01-000003',
      'P01-000004',
    ]);
    expect(docs[0]?.previousHash).toBe(DEFAULT_PIH);
    for (let i = 1; i < docs.length; i++) expect(docs[i]?.previousHash).toBe(docs[i - 1]?.hash);
    expect(new Set(docs.map((d) => d.hash)).size).toBe(4);
    expect(credit.nextChainState).toEqual({ lastCounter: 4, lastHash: credit.invoice.hash });

    const cn = credit.invoice;
    expect(cn).toMatchObject({
      type: 'credit_note',
      originalInvoiceId: original.id,
      creditReason: 'wrong order',
      approvedBy: IDS.manager,
      businessDate: '2026-11-20',
      total: 3780,
      vatTotal: 493,
    });
    expect(invoiceDtoSchema.safeParse(cn).success).toBe(true);
    // refunds mirror the applied amounts (cash 17.80, not the 20.00 tendered)
    expect(refunds.map((r) => [r.method, r.amount])).toEqual([
      ['card', 2000],
      ['cash', 1780],
    ]);
    // the hash is recomputable from the stored fields
    expect(computeInvoiceHash({ invoice: cn, lines: refundAgg.lines, payments: refunds })).toBe(
      cn.hash,
    );
    expect(parseQrTlv(cn.qrBase64).total).toBe('37.80');
  });

  it('continues an existing chain from the server mirror', () => {
    const r = issueInvoice({ lastCounter: 41, lastHash: WORKED.hash }, saleInput());
    expect(r.invoice.counter).toBe(42);
    expect(r.invoice.invoiceNumber).toBe('P01-000042');
    expect(r.invoice.previousHash).toBe(WORKED.hash);
  });

  it('issues a zero-total invoice (100 % discount) with no payments', () => {
    const agg = recomputeOrder(
      workedOrder({ status: 'paid', paidAt: '2026-11-19T15:04:05.000Z', discountValue: 10000 }),
      [workedLine()],
    );
    expect(agg.order.total).toBe(0);
    const { invoice } = issueInvoice(EMPTY_CHAIN, saleInput({ aggregate: agg, payments: [] }));
    expect(invoice).toMatchObject({ total: 0, vatTotal: 0, netTotal: 0, discountTotal: 4200 });
    expect(parseQrTlv(invoice.qrBase64)).toMatchObject({ total: '0.00', vatTotal: '0.00' });
    expect(invoiceDtoSchema.safeParse(invoice).success).toBe(true);
  });
});

describe('issueInvoice: guards', () => {
  it.each([
    [{ lastCounter: -1, lastHash: DEFAULT_PIH }],
    [{ lastCounter: 1.5, lastHash: WORKED.hash }],
    [{ lastCounter: 0, lastHash: WORKED.hash }], // empty chain must start at DEFAULT_PIH
    [{ lastCounter: 3, lastHash: DEFAULT_PIH }], // not a SHA-256 digest
    [{ lastCounter: 3, lastHash: 'abc' }],
  ])('rejects a malformed chain %j', (chain) => {
    expect(() => issueInvoice(chain, saleInput())).toThrow(RangeError);
  });

  it('rejects credit/type mismatches and self references', () => {
    expect(() =>
      issueInvoice(
        EMPTY_CHAIN,
        saleInput({ credit: { originalInvoiceId: uid(1), reason: 'x', approvedBy: IDS.manager } }),
      ),
    ).toThrow(RangeError);
    expect(() => issueInvoice(EMPTY_CHAIN, saleInput({ type: 'credit_note' }))).toThrow(RangeError);
    expect(() =>
      issueInvoice(
        EMPTY_CHAIN,
        saleInput({
          type: 'credit_note',
          credit: { originalInvoiceId: WORKED.invoiceId, reason: 'x', approvedBy: IDS.manager },
        }),
      ),
    ).toThrow(RangeError);
  });

  it('rejects an invalid seller VAT number', () => {
    for (const vat of ['', '123456789012345', '30000000000000', '300000000000004']) {
      expect(() =>
        issueInvoice(EMPTY_CHAIN, saleInput({ seller: { name: 'x', vatNumber: vat } })),
      ).toThrow(RangeError);
    }
  });

  it('rejects payments that do not sum to the total', () => {
    const short = workedPayments().slice(0, 1);
    expect(() => issueInvoice(EMPTY_CHAIN, saleInput({ payments: short }))).toThrow(RangeError);
    expect(() => issueInvoice(EMPTY_CHAIN, saleInput({ payments: [] }))).toThrow(RangeError);
  });

  it('rejects an invalid device code', () => {
    expect(() =>
      issueInvoice(EMPTY_CHAIN, saleInput({ device: { id: IDS.device, code: 'p1' } })),
    ).toThrow(RangeError);
  });
});

describe('formatInvoiceNumber / parseInvoiceNumber', () => {
  it.each([
    ['P01', 1, 'P01-000001'],
    ['P01', 42, 'P01-000042'],
    ['P02', 999999, 'P02-999999'],
    ['P01', 1000000, 'P01-1000000'],
    ['K123', 7, 'K123-000007'],
  ])('(%s, %i) → %s and back', (code, counter, num) => {
    expect(formatInvoiceNumber(code, counter)).toBe(num);
    expect(parseInvoiceNumber(num)).toEqual({ deviceCode: code, counter });
  });

  it('throws on a bad counter or device code', () => {
    for (const c of [0, -1, 1.5, Number.NaN])
      expect(() => formatInvoiceNumber('P01', c)).toThrow(RangeError);
    for (const d of ['', 'P1', 'p01', '01', 'P0A'])
      expect(() => formatInvoiceNumber(d, 1)).toThrow(RangeError);
  });

  it('parses only canonical numbers', () => {
    for (const s of [
      'P01-42',
      'P01-000000',
      'P01-0000042',
      'p01-000001',
      'P01000001',
      'P01-00001a',
    ]) {
      expect(parseInvoiceNumber(s), s).toBeNull();
    }
  });
});
