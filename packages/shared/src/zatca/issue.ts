import { DEFAULT_PIH, type InvoiceType } from '../constants';
import { isHalalas } from '../money';
import type { InvoiceDto, OrderAggregate, PaymentDto } from '../schemas/sales';
import { computeInvoiceHash, HASH_SCHEME_JSON_V1 } from './hash';
import { formatInvoiceNumber } from './invoice-number';
import { buildQrTlv, formatZatcaTimestamp } from './qr';

/*
 * Invoice issuing (M2.1, owner: accounting-zatca-specialist). The ONLY place that assigns a
 * counter, number, previousHash, hash and QR. Called by the web sales repo inside the Dexie
 * settle/refund transaction (it is synchronous and pure).
 */

/** The device's chain (Dexie meta.invoiceChain; server mirror: invoice_counters). */
export type InvoiceChainState = { lastCounter: number; lastHash: string };

export type IssueInvoiceInput = {
  /** New UUIDv7 = the ZATCA invoice UUID; payments reference it, so the caller creates it first. */
  id: string;
  type: InvoiceType;
  device: { id: string; code: string };
  branchId: string;
  /** The device's CURRENT open shift (for a credit note too). */
  shiftId: string;
  /** That shift's businessDate. */
  businessDate: string;
  /** Device clock; normalised with formatZatcaTimestamp (whole seconds, UTC 'Z'). */
  issuedAt: string | Date;
  /** name = tenant.nameAr, vatNumber = tenant.vatNumber (must be set; the repo checks first). */
  seller: { name: string; vatNumber: string };
  /**
   * The order (status already 'paid' for a sale / 'refunded' for a credit note). Totals are
   * copied from aggregate.order; lines go into the hash.
   */
  aggregate: OrderAggregate;
  /** This document's payments (kind 'payment' for a sale, 'refund' for a credit note). */
  payments: ReadonlyArray<Pick<PaymentDto, 'id' | 'method' | 'amount'>>;
  /** User who took the payment / processed the refund. */
  receivedBy: string;
  /** Required iff type = 'credit_note'. */
  credit: { originalInvoiceId: string; reason: string; approvedBy: string } | null;
};

export type IssueInvoiceResult = {
  invoice: InvoiceDto;
  /** { lastCounter: invoice.counter, lastHash: invoice.hash } — write it in the same transaction. */
  nextChainState: InvoiceChainState;
};

const SELLER_VAT_PATTERN = /^3[0-9]{13}3$/;
/** base64 of a raw 32-byte SHA-256 digest. */
const SHA256_BASE64 = /^[A-Za-z0-9+/]{43}=$/;

function assertChain(chain: InvoiceChainState): void {
  if (!chain || !Number.isSafeInteger(chain.lastCounter) || chain.lastCounter < 0) {
    throw new RangeError(`Malformed invoice chain: lastCounter ${String(chain?.lastCounter)}`);
  }
  if (chain.lastCounter === 0) {
    if (chain.lastHash !== DEFAULT_PIH) {
      throw new RangeError('Malformed invoice chain: an empty chain must start from DEFAULT_PIH');
    }
  } else if (typeof chain.lastHash !== 'string' || !SHA256_BASE64.test(chain.lastHash)) {
    throw new RangeError('Malformed invoice chain: lastHash is not a base64 SHA-256 digest');
  }
}

/**
 * Issues one simplified invoice or credit note on the device chain:
 *   counter = chain.lastCounter + 1; invoiceNumber = formatInvoiceNumber(device.code, counter);
 *   previousHash = chain.lastHash; issuedAt = formatZatcaTimestamp(input.issuedAt);
 *   totals = aggregate.order totals; hashScheme 'json-v1';
 *   hash = computeInvoiceHash({ invoice, lines: aggregate.lines, payments });
 *   qrBase64 = buildQrTlv({ sellerName: seller.name, sellerVatNumber: seller.vatNumber, issuedAt,
 *              total, vatTotal }).
 * The result satisfies invoiceDtoSchema. Pure: same input → same output.
 * @throws RangeError when `credit` does not match `type`, the seller VAT number is invalid,
 *         Σ payments ≠ total, or the chain state is malformed.
 */
export function issueInvoice(
  chain: InvoiceChainState,
  input: IssueInvoiceInput,
): IssueInvoiceResult {
  assertChain(chain);
  const isCredit = input.type === 'credit_note';
  if (isCredit !== (input.credit !== null)) {
    throw new RangeError(
      `issueInvoice: 'credit' is required iff type is credit_note (type ${input.type})`,
    );
  }
  if (input.credit && input.credit.originalInvoiceId === input.id) {
    throw new RangeError('issueInvoice: a credit note cannot reference itself');
  }
  if (!SELLER_VAT_PATTERN.test(input.seller.vatNumber)) {
    throw new RangeError(
      'issueInvoice: seller VAT number must be 15 digits starting and ending with 3',
    );
  }
  const o = input.aggregate.order;
  let paid = 0;
  for (const p of input.payments) {
    if (!isHalalas(p.amount) || p.amount <= 0) {
      throw new RangeError(`issueInvoice: payment ${p.id} amount must be a positive integer`);
    }
    paid += p.amount;
  }
  if (paid !== o.total) {
    throw new RangeError(`issueInvoice: payments sum ${paid} ≠ order total ${o.total}`);
  }

  const counter = chain.lastCounter + 1;
  const issuedAt = formatZatcaTimestamp(input.issuedAt);
  const unhashed = {
    id: input.id,
    branchId: input.branchId,
    deviceId: input.device.id,
    shiftId: input.shiftId,
    orderId: o.id,
    type: input.type,
    originalInvoiceId: input.credit?.originalInvoiceId ?? null,
    creditReason: input.credit?.reason ?? null,
    approvedBy: input.credit?.approvedBy ?? null,
    counter,
    invoiceNumber: formatInvoiceNumber(input.device.code, counter),
    issuedAt,
    businessDate: input.businessDate,
    sellerName: input.seller.name,
    sellerVatNumber: input.seller.vatNumber,
    grossTotal: o.grossTotal,
    discountTotal: o.discountTotal,
    total: o.total,
    vatTotal: o.vatTotal,
    netTotal: o.netTotal,
    previousHash: chain.lastHash,
  };
  const hash = computeInvoiceHash({
    invoice: unhashed,
    lines: input.aggregate.lines,
    payments: input.payments,
  });
  const qrBase64 = buildQrTlv({
    sellerName: input.seller.name,
    sellerVatNumber: input.seller.vatNumber,
    issuedAt,
    total: o.total,
    vatTotal: o.vatTotal,
  });
  const invoice: InvoiceDto = {
    ...unhashed,
    hash,
    hashScheme: HASH_SCHEME_JSON_V1,
    qrBase64,
    receivedBy: input.receivedBy,
  };
  return { invoice, nextChainState: { lastCounter: counter, lastHash: hash } };
}
