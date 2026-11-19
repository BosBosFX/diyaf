import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { CURRENCY } from '../constants';
import { bytesToBase64 } from '../internal/bytes';
import { assertHalalas } from '../money';
import type { InvoiceDto, OrderLineWithModifiers, PaymentDto } from '../schemas/sales';
import { formatZatcaTimestamp } from './qr';

/*
 * Invoice hash, scheme 'json-v1' (M2.1, owner: accounting-zatca-specialist).
 * The canonical payload is specified field by field in ARCHITECTURE §9.1 (with a worked example);
 * this file must match it exactly. hash = base64(SHA-256(UTF-8(canonicalInvoiceJson(input)))),
 * using @noble/hashes/sha2 `sha256` (synchronous; works on non-HTTPS origins).
 */

export const HASH_SCHEME_JSON_V1 = 'json-v1';

/** Everything the hash covers. `invoice.hash` and `invoice.qrBase64` are not inputs. */
export type CanonicalInvoiceInput = {
  invoice: Pick<
    InvoiceDto,
    | 'id'
    | 'type'
    | 'invoiceNumber'
    | 'counter'
    | 'issuedAt'
    | 'businessDate'
    | 'sellerName'
    | 'sellerVatNumber'
    | 'orderId'
    | 'originalInvoiceId'
    | 'creditReason'
    | 'grossTotal'
    | 'discountTotal'
    | 'netTotal'
    | 'vatTotal'
    | 'total'
    | 'previousHash'
  >;
  /** The order's live lines (a credit note uses the refunded order's lines). Any order. */
  lines: readonly OrderLineWithModifiers[];
  /** This document's payments (refunds for a credit note). Any order. */
  payments: ReadonlyArray<Pick<PaymentDto, 'id' | 'method' | 'amount'>>;
};

/** Code-unit order (not locale order): deterministic on every engine. */
function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Integers only: JSON.stringify(NaN) would silently become `null` and still hash. */
function int(v: number, label: string): number {
  assertHalalas(v, `json-v1 ${label}`);
  return v;
}

/**
 * The canonical json-v1 string (ARCHITECTURE §9.1): fixed key order, no whitespace, integers for
 * money/counts, issuedAt via formatZatcaTimestamp, lines by lineNo, modifiers by modifierId,
 * payments by id, strings via JSON.stringify escaping, no Unicode normalisation.
 */
export function canonicalInvoiceJson(input: CanonicalInvoiceInput): string {
  const v = input.invoice;
  const lines = [...input.lines]
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((l, i) => ({
      lineNo: int(l.lineNo, `lines[${i}].lineNo`),
      itemId: l.itemId,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
      qty: int(l.qty, `lines[${i}].qty`),
      unitPrice: int(l.unitPrice, `lines[${i}].unitPrice`),
      modifiersUnitTotal: int(l.modifiersUnitTotal, `lines[${i}].modifiersUnitTotal`),
      modifiers: [...l.modifiers]
        .sort((a, b) => byString(a.modifierId, b.modifierId))
        .map((m, j) => ({
          modifierId: m.modifierId,
          nameAr: m.nameAr,
          nameEn: m.nameEn,
          priceDelta: int(m.priceDelta, `lines[${i}].modifiers[${j}].priceDelta`),
          qty: int(m.qty, `lines[${i}].modifiers[${j}].qty`),
        })),
      gross: int(l.gross, `lines[${i}].gross`),
      lineDiscount: int(l.lineDiscount, `lines[${i}].lineDiscount`),
      orderDiscountShare: int(l.orderDiscountShare, `lines[${i}].orderDiscountShare`),
      vatRateBp: int(l.vatRateBp, `lines[${i}].vatRateBp`),
      net: int(l.net, `lines[${i}].net`),
      vat: int(l.vat, `lines[${i}].vat`),
      total: int(l.total, `lines[${i}].total`),
    }));
  const payments = [...input.payments]
    .sort((a, b) => byString(a.id, b.id))
    .map((p, i) => ({ method: p.method, amount: int(p.amount, `payments[${i}].amount`) }));
  const payload = {
    scheme: HASH_SCHEME_JSON_V1,
    id: v.id,
    type: v.type,
    invoiceNumber: v.invoiceNumber,
    counter: int(v.counter, 'counter'),
    issuedAt: formatZatcaTimestamp(v.issuedAt),
    businessDate: v.businessDate,
    sellerName: v.sellerName,
    sellerVatNumber: v.sellerVatNumber,
    orderId: v.orderId,
    originalInvoiceId: v.originalInvoiceId ?? null,
    creditReason: v.creditReason ?? null,
    currency: CURRENCY,
    grossTotal: int(v.grossTotal, 'grossTotal'),
    discountTotal: int(v.discountTotal, 'discountTotal'),
    netTotal: int(v.netTotal, 'netTotal'),
    vatTotal: int(v.vatTotal, 'vatTotal'),
    total: int(v.total, 'total'),
    lines,
    payments,
    previousHash: v.previousHash,
  };
  return JSON.stringify(payload);
}

/** base64(SHA-256(UTF-8(canonicalInvoiceJson(input)))) — 44 characters. */
export function computeInvoiceHash(input: CanonicalInvoiceInput): string {
  return bytesToBase64(sha256(utf8ToBytes(canonicalInvoiceJson(input))));
}
