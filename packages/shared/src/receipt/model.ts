import type { InvoiceType, PaymentMethod } from '../constants';
import { formatHalalas, type Halalas } from '../money';
import { formatTicketLabel } from '../order/ticket';
import type { InvoiceDto, OrderAggregate, PaymentDto } from '../schemas/sales';
import type { BranchDto, TenantDto } from '../schemas/settings';
import { localDateTimeParts, localDateTimeParts12, type DayPeriod } from '../time';
import {
  RECEIPT_LABELS,
  RECEIPT_ORDER_TYPES,
  RECEIPT_PAYMENT_METHODS,
  RECEIPT_TITLES,
  type Bilingual,
} from './labels';

/*
 * 80 mm receipt model (M2.1, owner: accounting-zatca-specialist). Pure. The UI component
 * (apps/web/src/print/Receipt80mm.tsx) only lays this out: no arithmetic, no formatting of
 * money or dates, no label wording. ARCHITECTURE §11.4.
 */

/** A money value: `text` = formatHalalas(halalas) with Latin digits, no currency ('1,250.00'). */
export type ReceiptAmount = { halalas: Halalas; text: string };

export type ReceiptLine = {
  qty: number;
  nameAr: string;
  nameEn: string;
  /** Modifiers in line order; priceDelta null when 0 (print the name only). */
  modifiers: Array<{ nameAr: string; nameEn: string; priceDelta: ReceiptAmount | null }>;
  /** unitPrice + modifiersUnitTotal (per unit, incl. VAT). */
  unitPrice: ReceiptAmount;
  /** Line gross (qty × unit, incl. VAT, before discounts). */
  amount: ReceiptAmount;
  /** The line's own discount (not the order-discount share); null when 0. */
  discount: ReceiptAmount | null;
  note: string | null;
};

export type ReceiptTotals = {
  /** Σ line gross (incl. VAT, before discounts). */
  subtotal: ReceiptAmount;
  /** discountTotal (line + order), null when 0. Printed with a leading '-'. */
  discount: ReceiptAmount | null;
  /** netTotal. */
  totalExclVat: ReceiptAmount;
  /** vatTotal. */
  vat: ReceiptAmount;
  /** '15%' when all lines share one rate, else ''. */
  vatRateLabel: string;
  /** total (incl. VAT): the emphasised row. */
  totalInclVat: ReceiptAmount;
};

export type ReceiptPayment = {
  method: PaymentMethod;
  label: Bilingual;
  amount: ReceiptAmount;
  /** Cash payments only. */
  tendered: ReceiptAmount | null;
  change: ReceiptAmount | null;
  reference: string | null;
};

export type ReceiptModel = {
  kind: InvoiceType;
  /** RECEIPT_TITLES[kind]. */
  title: Bilingual;
  /** Reprints: RECEIPT_LABELS.copy, else null. */
  copyLabel: Bilingual | null;
  seller: {
    nameAr: string;
    nameEn: string;
    /** invoice.sellerVatNumber (the snapshot, not the current tenant value). */
    vatNumber: string;
    /**
     * #153 (supersedes the CR part of #148): the tenant's CR (trimmed; blank → null), the same on
     * every branch. Printed under the RECEIPT_LABELS.crNumber label. Not part of the QR or the hash.
     */
    crNumber: string | null;
    logoUrl: string | null;
    branchNameAr: string;
    branchNameEn: string;
    /** Arabic address line: 'buildingNo street، district، city postalCode' (null parts skipped); null if empty. */
    address: string | null;
    phone: string | null;
  };
  invoiceNumber: string;
  /** issuedAt in the tenant timezone (Asia/Riyadh): 'YYYY-MM-DD' and 'HH:mm:ss'. */
  issuedDate: string;
  /** 24 h with seconds; kept for compatibility and tests, NOT printed (M6, #136). */
  issuedTime: string;
  /**
   * Printed time (M6, §15.1.4): 12-hour 'h:mm', no seconds, no leading zero ('3:04', '12:05'),
   * followed by DAY_PERIOD_LABELS[issuedPeriod] (ص / AM, م / PM). Same instant as issuedTime,
   * seconds truncated. The QR (tag 3) and the json-v1 hash keep the exact UTC timestamp.
   */
  issuedTime12: string;
  issuedPeriod: DayPeriod;
  /** formatTicketLabel(deviceCode, ticketNo), e.g. 'P01-7'. */
  orderNumber: string;
  orderType: Bilingual;
  tableName: string | null;
  guests: number | null;
  /** Delivery only. */
  customer: { name: string | null; phone: string | null } | null;
  cashier: Bilingual | null;
  /** Credit notes only. */
  creditNote: { originalInvoiceNumber: string; originalIssuedDate: string; reason: string } | null;
  lines: ReceiptLine[];
  totals: ReceiptTotals;
  /** Payments (sale) or refunds (credit note), in createdAt order. */
  payments: ReceiptPayment[];
  /** Σ change given, null when 0. */
  changeTotal: ReceiptAmount | null;
  /** invoice.qrBase64; render as a QR symbol (≥ 30 mm) encoding this exact text. */
  qrPayload: string;
  footer: { ar: string | null; en: string | null };
};

export type ReceiptInput = {
  tenant: Pick<
    TenantDto,
    | 'nameAr'
    | 'nameEn'
    | 'crNumber'
    | 'logoUrl'
    | 'receiptFooterAr'
    | 'receiptFooterEn'
    | 'timezone'
  >;
  /**
   * The device's branch (Dexie `branches`): name, address and phone only. No CR (#153): the CR is
   * the tenant's. A Dexie row pulled during M13 development may still carry a stray `crNumber`; it
   * is ignored.
   */
  branch: Pick<
    BranchDto,
    'nameAr' | 'nameEn' | 'street' | 'buildingNo' | 'district' | 'city' | 'postalCode' | 'phone'
  >;
  deviceCode: string;
  invoice: InvoiceDto;
  /** Credit notes: the original invoice; null for a simplified invoice. */
  originalInvoice: Pick<InvoiceDto, 'invoiceNumber' | 'issuedAt'> | null;
  /** The order (for a credit note: the refunded order; same lines and amounts). */
  aggregate: OrderAggregate;
  /** Payments of THIS document (invoiceId = invoice.id). */
  payments: readonly PaymentDto[];
  tableName: string | null;
  /** The user in invoice.receivedBy; null if unknown locally. */
  cashier: { nameAr: string; nameEn: string } | null;
  /** True for a reprint (prints the COPY label). */
  isCopy: boolean;
};

/**
 * Builds everything the 80 mm receipt prints. Money is taken from the stored invoice/lines (never
 * recomputed), dates via localDateTimeParts(invoice.issuedAt, tenant.timezone).
 * @throws RangeError if the payments do not belong to the invoice.
 */
export function buildReceiptModel(input: ReceiptInput): ReceiptModel {
  const { invoice, aggregate, tenant } = input;
  for (const p of input.payments) {
    if (p.invoiceId !== invoice.id) {
      throw new RangeError(`Payment ${p.id} belongs to invoice ${p.invoiceId}, not ${invoice.id}`);
    }
  }
  // Guard against printing another order's lines on a fiscal document.
  if (aggregate.order.id !== invoice.orderId) {
    throw new RangeError(`Order ${aggregate.order.id} is not the order of invoice ${invoice.id}`);
  }
  const isCredit = invoice.type === 'credit_note';
  if (isCredit && (input.originalInvoice === null || invoice.creditReason === null)) {
    throw new RangeError('A credit note receipt needs the original invoice and the credit reason');
  }

  const issued = localDateTimeParts(invoice.issuedAt, tenant.timezone);
  const issued12 = localDateTimeParts12(invoice.issuedAt, tenant.timezone);
  const order = aggregate.order;
  const lines = [...aggregate.lines].sort((a, b) => a.lineNo - b.lineNo);
  const rates = new Set(lines.map((l) => l.vatRateBp));
  const onlyRate = rates.size === 1 ? [...rates][0] : undefined;

  const payments = [...input.payments]
    .sort((a, b) => cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id))
    .map((p): ReceiptPayment => {
      const cashPayment = p.method === 'cash' && p.kind === 'payment';
      return {
        method: p.method,
        label: RECEIPT_PAYMENT_METHODS[p.method],
        amount: amount(p.amount),
        tendered: cashPayment && p.tendered !== null ? amount(p.tendered) : null,
        change: cashPayment && p.changeGiven !== null ? amount(p.changeGiven) : null,
        reference: p.reference,
      };
    });
  const changeTotal = input.payments.reduce((s, p) => s + (p.changeGiven ?? 0), 0);

  return {
    kind: invoice.type,
    title: RECEIPT_TITLES[invoice.type],
    copyLabel: input.isCopy ? RECEIPT_LABELS.copy : null,
    seller: {
      // The Arabic name is the invoice snapshot (it is what QR tag 1 encodes), not today's name.
      nameAr: invoice.sellerName,
      nameEn: tenant.nameEn,
      vatNumber: invoice.sellerVatNumber,
      // #153: one CR per business (tenant), printed on every branch's receipt.
      crNumber: trimmedOrNull(tenant.crNumber),
      logoUrl: tenant.logoUrl,
      branchNameAr: input.branch.nameAr,
      branchNameEn: input.branch.nameEn,
      address: formatAddress(input.branch),
      phone: input.branch.phone,
    },
    invoiceNumber: invoice.invoiceNumber,
    issuedDate: issued.date,
    issuedTime: issued.time,
    issuedTime12: issued12.time,
    issuedPeriod: issued12.period,
    orderNumber: formatTicketLabel(input.deviceCode, order.ticketNo),
    orderType: RECEIPT_ORDER_TYPES[order.type],
    tableName: input.tableName,
    guests: order.guests,
    customer:
      order.type === 'delivery' ? { name: order.customerName, phone: order.customerPhone } : null,
    cashier: input.cashier ? { ar: input.cashier.nameAr, en: input.cashier.nameEn } : null,
    creditNote:
      isCredit && input.originalInvoice
        ? {
            originalInvoiceNumber: input.originalInvoice.invoiceNumber,
            originalIssuedDate: localDateTimeParts(input.originalInvoice.issuedAt, tenant.timezone)
              .date,
            reason: invoice.creditReason ?? '',
          }
        : null,
    lines: lines.map((l): ReceiptLine => ({
      qty: l.qty,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
      modifiers: l.modifiers.map((m) => ({
        nameAr: m.nameAr,
        nameEn: m.nameEn,
        priceDelta: m.priceDelta === 0 ? null : amount(m.priceDelta),
      })),
      unitPrice: amount(l.unitPrice + l.modifiersUnitTotal),
      amount: amount(l.gross),
      discount: l.lineDiscount === 0 ? null : amount(l.lineDiscount),
      note: l.note,
    })),
    totals: {
      subtotal: amount(invoice.grossTotal),
      discount: invoice.discountTotal === 0 ? null : amount(invoice.discountTotal),
      totalExclVat: amount(invoice.netTotal),
      vat: amount(invoice.vatTotal),
      vatRateLabel: onlyRate === undefined ? '' : formatRateBp(onlyRate),
      totalInclVat: amount(invoice.total),
    },
    payments,
    changeTotal: changeTotal === 0 ? null : amount(changeTotal),
    qrPayload: invoice.qrBase64,
    footer: { ar: tenant.receiptFooterAr, en: tenant.receiptFooterEn },
  };
}

/** #153: the tenant CR, trimmed; blank or missing → null. Never part of the QR or the hash. */
function trimmedOrNull(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
}

function amount(h: Halalas): ReceiptAmount {
  return { halalas: h, text: formatHalalas(h) };
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 1500 → '15%', 1250 → '12.5%', 1525 → '15.25%'. */
function formatRateBp(bp: number): string {
  const whole = Math.trunc(bp / 100);
  const frac = String(bp % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return frac === '' ? `${whole}%` : `${whole}.${frac}%`;
}

/** 'buildingNo street، district، city postalCode'; blank parts skipped; null if nothing is left. */
function formatAddress(
  b: Pick<BranchDto, 'street' | 'buildingNo' | 'district' | 'city' | 'postalCode'>,
): string | null {
  const join = (parts: Array<string | null>, sep: string) =>
    parts
      .map((p) => (p ?? '').trim())
      .filter((p) => p !== '')
      .join(sep);
  const out = join(
    [
      join([b.buildingNo, b.street], ' '),
      join([b.district], ' '),
      join([b.city, b.postalCode], ' '),
    ],
    '، ',
  );
  return out === '' ? null : out;
}
