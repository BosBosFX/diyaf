import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PIH } from '../constants';
import { WORKED, uid, workedLine, workedOrder, workedPayments } from '../internal/fixtures';
import { bytesToBase64 } from '../internal/bytes';
import { recomputeOrder } from '../order/totals';
import type { OrderLineWithModifiers } from '../schemas/sales';
import { canonicalInvoiceJson, computeInvoiceHash, type CanonicalInvoiceInput } from './hash';

function workedInput(): CanonicalInvoiceInput {
  const agg = recomputeOrder(workedOrder(), [workedLine()]);
  return {
    invoice: {
      id: WORKED.invoiceId,
      type: 'simplified',
      invoiceNumber: 'P01-000001',
      counter: 1,
      issuedAt: WORKED.issuedAt,
      businessDate: '2026-11-19',
      sellerName: WORKED.sellerName,
      sellerVatNumber: WORKED.sellerVatNumber,
      orderId: WORKED.orderId,
      originalInvoiceId: null,
      creditReason: null,
      grossTotal: agg.order.grossTotal,
      discountTotal: agg.order.discountTotal,
      netTotal: agg.order.netTotal,
      vatTotal: agg.order.vatTotal,
      total: agg.order.total,
      previousHash: DEFAULT_PIH,
    },
    lines: agg.lines,
    payments: workedPayments(),
  };
}

describe('DEFAULT_PIH', () => {
  it("is base64 of the hex SHA-256 of '0' (ZATCA's first PIH)", () => {
    expect(bytesToBase64(utf8ToBytes(bytesToHex(sha256(utf8ToBytes('0')))))).toBe(DEFAULT_PIH);
  });
});

describe('canonicalInvoiceJson: ARCHITECTURE §9.1 worked example', () => {
  it('produces exactly the documented string', () => {
    expect(canonicalInvoiceJson(workedInput())).toBe(WORKED.canonical);
  });

  it('hashes to the documented value (44-char base64 of the raw digest)', () => {
    const hash = computeInvoiceHash(workedInput());
    expect(hash).toBe(WORKED.hash);
    expect(hash).toHaveLength(44);
    expect(hash).toBe(bytesToBase64(sha256(utf8ToBytes(WORKED.canonical))));
  });
});

describe('canonicalInvoiceJson: determinism', () => {
  it('does not depend on the key order of the input objects', () => {
    const a = workedInput();
    const reorderedInvoice = Object.fromEntries(
      Object.entries(a.invoice).reverse(),
    ) as CanonicalInvoiceInput['invoice'];
    const reorderedLines = a.lines.map(
      (l) => Object.fromEntries(Object.entries(l).reverse()) as unknown as OrderLineWithModifiers,
    );
    expect(canonicalInvoiceJson({ ...a, invoice: reorderedInvoice, lines: reorderedLines })).toBe(
      WORKED.canonical,
    );
  });

  it('sorts lines by lineNo, modifiers by modifierId and payments by id, whatever the input order', () => {
    const base = workedInput();
    const second: OrderLineWithModifiers = {
      ...(base.lines[0] as OrderLineWithModifiers),
      id: uid(77),
      lineNo: 2,
      modifiers: [
        {
          id: uid(80),
          orderLineId: uid(77),
          modifierId: uid(0xb),
          groupId: uid(90),
          nameAr: 'ب',
          nameEn: 'B',
          priceDelta: 0,
          qty: 1,
        },
        {
          id: uid(81),
          orderLineId: uid(77),
          modifierId: uid(0xa),
          groupId: uid(90),
          nameAr: 'أ',
          nameEn: 'A',
          priceDelta: 0,
          qty: 1,
        },
      ],
    };
    const forward = { ...base, lines: [base.lines[0] as OrderLineWithModifiers, second] };
    const backward = {
      ...base,
      lines: [
        { ...second, modifiers: [...second.modifiers].reverse() },
        base.lines[0] as OrderLineWithModifiers,
      ],
      payments: [...base.payments].reverse(),
    };
    const json = canonicalInvoiceJson(forward);
    expect(canonicalInvoiceJson(backward)).toBe(json);
    const parsed = JSON.parse(json) as {
      lines: Array<{ lineNo: number; modifiers: Array<{ modifierId: string }> }>;
    };
    expect(parsed.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(parsed.lines[1]?.modifiers.map((m) => m.modifierId)).toEqual([uid(0xa), uid(0xb)]);
  });

  it('does not mutate its input arrays', () => {
    const input = workedInput();
    const payments = [...input.payments].reverse();
    const before = payments.map((p) => p.id);
    canonicalInvoiceJson({ ...input, payments });
    expect(payments.map((p) => p.id)).toEqual(before);
  });

  it('is sensitive to every hashed field (a 1-halala change changes the hash)', () => {
    const a = workedInput();
    const h = computeInvoiceHash(a);
    expect(computeInvoiceHash({ ...a, invoice: { ...a.invoice, vatTotal: 494 } })).not.toBe(h);
    expect(
      computeInvoiceHash({ ...a, invoice: { ...a.invoice, previousHash: WORKED.hash } }),
    ).not.toBe(h);
    expect(computeInvoiceHash({ ...a, payments: [] })).not.toBe(h);
  });

  it('ignores sub-second precision of issuedAt (normalised like QR tag 3)', () => {
    const a = workedInput();
    expect(
      computeInvoiceHash({ ...a, invoice: { ...a.invoice, issuedAt: '2026-11-19T15:04:05Z' } }),
    ).toBe(WORKED.hash);
  });

  it('applies no Unicode normalisation (NFC and NFD names hash differently)', () => {
    const a = workedInput();
    const nfc = `Caf${String.fromCharCode(0xe9)}`;
    const nfd = `Cafe${String.fromCharCode(0x301)}`;
    expect(nfc.normalize('NFD')).toBe(nfd);
    const h1 = computeInvoiceHash({ ...a, invoice: { ...a.invoice, sellerName: nfc } });
    const h2 = computeInvoiceHash({ ...a, invoice: { ...a.invoice, sellerName: nfd } });
    expect(h1).not.toBe(h2);
  });

  it('keeps Arabic text as raw UTF-8 (no \\u escapes) and escapes quotes/control chars per JSON', () => {
    const a = workedInput();
    const json = canonicalInvoiceJson({
      ...a,
      invoice: { ...a.invoice, sellerName: 'مطعم "ضياف"\n' },
    });
    expect(json).toContain('"sellerName":"مطعم \\"ضياف\\"\\n"');
  });

  it('rejects non-integer money (NaN would otherwise hash as null)', () => {
    const a = workedInput();
    expect(() =>
      canonicalInvoiceJson({ ...a, invoice: { ...a.invoice, total: Number.NaN } }),
    ).toThrow(RangeError);
    expect(() =>
      canonicalInvoiceJson({ ...a, payments: [{ id: uid(1), method: 'cash', amount: 1.5 }] }),
    ).toThrow(RangeError);
  });

  it('writes credit-note fields and nulls explicitly', () => {
    const a = workedInput();
    const credit = canonicalInvoiceJson({
      ...a,
      invoice: {
        ...a.invoice,
        type: 'credit_note',
        originalInvoiceId: uid(55),
        creditReason: 'wrong order',
      },
    });
    expect(credit).toContain(`"type":"credit_note"`);
    expect(credit).toContain(`"originalInvoiceId":"${uid(55)}","creditReason":"wrong order"`);
    expect(canonicalInvoiceJson(a)).toContain('"originalInvoiceId":null,"creditReason":null');
  });
});
