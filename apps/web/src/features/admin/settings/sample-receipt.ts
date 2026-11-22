import {
  buildReceiptModel,
  issueInvoice,
  recomputeOrder,
  DEFAULT_PIH,
  type InvoiceDto,
  type OrderAggregate,
  type OrderBase,
  type OrderLineDraft,
  type PaymentDto,
  type ReceiptModel,
} from '@diyaf/shared';
import i18n from '../../../i18n';

/*
 * Fixed sample order for the settings preview (M15-SPEC C19). All money goes through the shared
 * helpers (recomputeOrder → splitVatInclusive per line, issueInvoice), never typed by hand. The
 * invoice is cached per mount time; only the seller/footer/branch fields change per keystroke.
 */

const uid = (n: number) => `01936a4e-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const IDS = {
  tenant: uid(1),
  branch: uid(2),
  device: uid(3),
  shift: uid(4),
  user: uid(5),
  order: uid(100),
  invoice: uid(101),
  payment: uid(102),
} as const;

export const SAMPLE_DEVICE_CODE = 'P00';
/** Plain text, not a ZATCA TLV: a scan shows it is a preview. */
const SAMPLE_QR = btoa('DIYAF-PREVIEW');
/** A structurally valid VAT number, used only to issue the fixture invoice. */
const FIXTURE_VAT = '300000000000003';

export interface SampleReceiptInput {
  nameAr: string;
  nameEn: string;
  vatNumber: string;
  crNumber: string;
  logoUrl: string | null;
  footerAr: string;
  footerEn: string;
  timezone: string;
  branch: {
    nameAr: string;
    nameEn: string;
    street: string | null;
    buildingNo: string | null;
    district: string | null;
    city: string | null;
    postalCode: string | null;
    phone: string | null;
  } | null;
  cashier: { nameAr: string; nameEn: string } | null;
  /** Whole-second mount time. */
  issuedAt: Date;
}

interface Base {
  aggregate: OrderAggregate;
  invoice: InvoiceDto;
  payments: PaymentDto[];
}
let cache: { key: number; base: Base } | null = null;

function makeLine(
  lineNo: number,
  names: { ar: string; en: string },
  qty: number,
  unitPrice: number,
  modifier?: { ar: string; en: string; priceDelta: number },
): OrderLineDraft {
  const id = uid(200 + lineNo);
  return {
    id,
    lineNo,
    itemId: uid(300 + lineNo),
    nameAr: names.ar,
    nameEn: names.en,
    stationId: null,
    qty,
    unitPrice,
    discountType: null,
    discountValue: null,
    discountReason: null,
    vatRateBp: 1500,
    note: null,
    kitchenStatus: 'pending',
    sentAt: null,
    preparingAt: null,
    readyAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    modifiers: modifier
      ? [
          {
            id: uid(400 + lineNo),
            orderLineId: id,
            modifierId: uid(500 + lineNo),
            groupId: uid(600),
            nameAr: modifier.ar,
            nameEn: modifier.en,
            priceDelta: modifier.priceDelta,
            qty: 1,
          },
        ]
      : [],
  };
}

function buildBase(issuedAt: Date): Base {
  const ar = i18n.getFixedT('ar');
  const en = i18n.getFixedT('en');
  const name = (k: string) => ({ ar: ar(`settings.sample.${k}`), en: en(`settings.sample.${k}`) });
  const order: OrderBase = {
    id: IDS.order,
    branchId: IDS.branch,
    deviceId: IDS.device,
    shiftId: IDS.shift,
    ticketNo: 1,
    type: 'takeaway',
    status: 'paid',
    tableId: null,
    guests: null,
    customerName: null,
    customerPhone: null,
    note: null,
    createdBy: IDS.user,
    discountType: null,
    discountValue: null,
    discountReason: null,
    discountApprovedBy: null,
    sentAt: null,
    billedAt: null,
    paidAt: issuedAt.toISOString(),
    cancelledAt: null,
    cancelReason: null,
    cancelApprovedBy: null,
    businessDate: issuedAt.toISOString().slice(0, 10),
    createdAt: issuedAt.toISOString(),
    version: 1,
  };
  const aggregate = recomputeOrder(order, [
    makeLine(1, name('shawarma'), 2, 1800, { ...name('cheese'), priceDelta: 200 }),
    makeLine(2, name('coffee'), 1, 1200),
    makeLine(3, name('kunafa'), 1, 1800),
  ]);
  const total = aggregate.order.total;
  const payment: PaymentDto = {
    id: IDS.payment,
    branchId: IDS.branch,
    deviceId: IDS.device,
    shiftId: IDS.shift,
    orderId: IDS.order,
    invoiceId: IDS.invoice,
    method: 'cash',
    kind: 'payment',
    amount: total,
    tendered: 10000,
    changeGiven: 10000 - total,
    reference: null,
    receivedBy: IDS.user,
    businessDate: order.businessDate,
    createdAt: issuedAt.toISOString(),
  };
  const { invoice } = issueInvoice(
    { lastCounter: 0, lastHash: DEFAULT_PIH },
    {
      id: IDS.invoice,
      type: 'simplified',
      device: { id: IDS.device, code: SAMPLE_DEVICE_CODE },
      branchId: IDS.branch,
      shiftId: IDS.shift,
      businessDate: order.businessDate,
      issuedAt,
      seller: { name: 'preview', vatNumber: FIXTURE_VAT },
      aggregate,
      payments: [payment],
      receivedBy: IDS.user,
      credit: null,
    },
  );
  return { aggregate, invoice, payments: [payment] };
}

export function buildSampleReceipt(input: SampleReceiptInput): ReceiptModel {
  const key = input.issuedAt.getTime();
  if (!cache || cache.key !== key) cache = { key, base: buildBase(input.issuedAt) };
  const { aggregate, invoice, payments } = cache.base;
  const dash = '—';
  return buildReceiptModel({
    tenant: {
      nameAr: input.nameAr || dash,
      nameEn: input.nameEn || dash,
      crNumber: input.crNumber,
      logoUrl: input.logoUrl,
      receiptFooterAr: input.footerAr || null,
      receiptFooterEn: input.footerEn || null,
      timezone: input.timezone,
    },
    branch: input.branch ?? {
      nameAr: dash,
      nameEn: dash,
      street: null,
      buildingNo: null,
      district: null,
      city: null,
      postalCode: null,
      phone: null,
    },
    deviceCode: SAMPLE_DEVICE_CODE,
    invoice: {
      ...invoice,
      sellerName: input.nameAr || dash,
      sellerVatNumber: input.vatNumber || dash,
      qrBase64: SAMPLE_QR,
    },
    originalInvoice: null,
    aggregate,
    payments,
    tableName: null,
    cashier: input.cashier,
    isCopy: false,
  });
}
