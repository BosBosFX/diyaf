/*
 * Test fixtures for order/zatca/receipt tests (internal; not exported from the barrel).
 * Deterministic ids and the ARCHITECTURE §9.1 worked example.
 */
import type { DiscountType } from '../constants';
import type { OrderBase, OrderLineDraft } from '../order/types';
import type { OrderLineModifierDto, PaymentDto } from '../schemas/sales';

/** Deterministic lower-case UUIDv7-shaped id: uid(1) → '01936a4e-0000-7000-8000-000000000001'. */
export function uid(n: number, prefix = '01936a4e-0000-7000-8000'): string {
  return `${prefix}-${n.toString(16).padStart(12, '0')}`;
}

/** A counter-based id factory (for buildOrderLineDraft's newId). */
export function idFactory(start = 1000): () => string {
  let n = start;
  return () => uid(n++);
}

export const IDS = {
  tenant: uid(1),
  branch: uid(2),
  device: uid(3),
  shift: uid(4),
  user: uid(5),
  manager: uid(6),
  table: uid(7),
} as const;

export function orderBase(overrides: Partial<OrderBase> = {}): OrderBase {
  return {
    id: uid(100),
    branchId: IDS.branch,
    deviceId: IDS.device,
    shiftId: IDS.shift,
    ticketNo: 7,
    type: 'takeaway',
    status: 'open',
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
    paidAt: null,
    cancelledAt: null,
    cancelReason: null,
    cancelApprovedBy: null,
    businessDate: '2026-11-19',
    createdAt: '2026-11-19T15:00:00.000Z',
    version: 1,
    ...overrides,
  };
}

export type LineSpec = {
  lineNo: number;
  unitPrice: number;
  qty?: number;
  /** priceDelta of each modifier (qty 1), or full specs. */
  modifiers?: Array<number | { priceDelta: number; qty: number }>;
  discount?: { type: DiscountType; value: number } | null;
  vatRateBp?: number;
  id?: string;
};

export function line(spec: LineSpec): OrderLineDraft {
  const id = spec.id ?? uid(200 + spec.lineNo);
  const modifiers: OrderLineModifierDto[] = (spec.modifiers ?? []).map((m, j) => {
    const { priceDelta, qty } = typeof m === 'number' ? { priceDelta: m, qty: 1 } : m;
    return {
      id: uid(10_000 + spec.lineNo * 100 + j),
      orderLineId: id,
      modifierId: uid(5000 + j),
      groupId: uid(4000),
      nameAr: `إضافة ${j + 1}`,
      nameEn: `Extra ${j + 1}`,
      priceDelta,
      qty,
    };
  });
  return {
    id,
    lineNo: spec.lineNo,
    itemId: uid(300 + spec.lineNo),
    nameAr: `صنف ${spec.lineNo}`,
    nameEn: `Item ${spec.lineNo}`,
    stationId: null,
    qty: spec.qty ?? 1,
    unitPrice: spec.unitPrice,
    discountType: spec.discount?.type ?? null,
    discountValue: spec.discount?.value ?? null,
    discountReason: spec.discount ? 'promo' : null,
    vatRateBp: spec.vatRateBp ?? 1500,
    note: null,
    kitchenStatus: 'pending',
    sentAt: null,
    preparingAt: null,
    readyAt: null,
    createdAt: '2026-11-19T15:00:00.000Z',
    modifiers,
  };
}

// ───────────── ARCHITECTURE §9.1 worked example ─────────────

export const WORKED = {
  invoiceId: '01936a4e-8f00-7c3a-9b2e-5d1f0a7c4e21',
  orderId: '01936a4d-1a20-7e11-8c40-2b7d9e3f6a10',
  lineId: '01936a4d-1a20-7e11-8c40-2b7d9e3f6a11',
  itemId: '01935f00-0000-7000-8000-000000000101',
  modifierId: '01935f00-0000-7000-8000-000000000201',
  cardPaymentId: '01936a4e-8f00-7c3a-9b2e-000000000001',
  cashPaymentId: '01936a4e-8f00-7c3a-9b2e-000000000002',
  issuedAt: '2026-11-19T15:04:05.678Z',
  sellerName: 'مطعم ضياف',
  sellerVatNumber: '300000000000003',
  /** The canonical string of §9.1, on one line. */
  canonical:
    '{"scheme":"json-v1","id":"01936a4e-8f00-7c3a-9b2e-5d1f0a7c4e21","type":"simplified","invoiceNumber":"P01-000001",' +
    '"counter":1,"issuedAt":"2026-11-19T15:04:05Z","businessDate":"2026-11-19","sellerName":"مطعم ضياف",' +
    '"sellerVatNumber":"300000000000003","orderId":"01936a4d-1a20-7e11-8c40-2b7d9e3f6a10","originalInvoiceId":null,' +
    '"creditReason":null,"currency":"SAR","grossTotal":4200,"discountTotal":420,"netTotal":3287,"vatTotal":493,"total":3780,' +
    '"lines":[{"lineNo":1,"itemId":"01935f00-0000-7000-8000-000000000101","nameAr":"شاورما دجاج","nameEn":"Chicken Shawarma",' +
    '"qty":2,"unitPrice":1800,"modifiersUnitTotal":300,"modifiers":[{"modifierId":"01935f00-0000-7000-8000-000000000201",' +
    '"nameAr":"جبنة إضافية","nameEn":"Extra cheese","priceDelta":300,"qty":1}],"gross":4200,"lineDiscount":0,' +
    '"orderDiscountShare":420,"vatRateBp":1500,"net":3287,"vat":493,"total":3780}],' +
    '"payments":[{"method":"card","amount":2000},{"method":"cash","amount":1780}],' +
    '"previousHash":"NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ=="}',
  /** SHA-256 of `canonical`, cross-checked with `openssl dgst -sha256 -binary | base64`. */
  hash: '+rV73Q7QyNlansZSxu9PfnloGcV0bTMnLhv3jl/KdYM=',
} as const;

export function workedOrder(overrides: Partial<OrderBase> = {}): OrderBase {
  return orderBase({
    id: WORKED.orderId,
    type: 'dine_in',
    tableId: IDS.table,
    guests: 2,
    discountType: 'percent',
    discountValue: 1000,
    discountReason: 'loyal customer',
    ...overrides,
  });
}

export function workedLine(): OrderLineDraft {
  return {
    id: WORKED.lineId,
    lineNo: 1,
    itemId: WORKED.itemId,
    nameAr: 'شاورما دجاج',
    nameEn: 'Chicken Shawarma',
    stationId: null,
    qty: 2,
    unitPrice: 1800,
    discountType: null,
    discountValue: null,
    discountReason: null,
    vatRateBp: 1500,
    note: null,
    kitchenStatus: 'pending',
    sentAt: null,
    preparingAt: null,
    readyAt: null,
    createdAt: '2026-11-19T15:00:00.000Z',
    modifiers: [
      {
        id: uid(900),
        orderLineId: WORKED.lineId,
        modifierId: WORKED.modifierId,
        groupId: uid(901),
        nameAr: 'جبنة إضافية',
        nameEn: 'Extra cheese',
        priceDelta: 300,
        qty: 1,
      },
    ],
  };
}

export function payment(
  overrides: Partial<PaymentDto> & Pick<PaymentDto, 'id' | 'method' | 'amount'>,
): PaymentDto {
  return {
    branchId: IDS.branch,
    deviceId: IDS.device,
    shiftId: IDS.shift,
    orderId: WORKED.orderId,
    invoiceId: WORKED.invoiceId,
    kind: 'payment',
    tendered: null,
    changeGiven: null,
    reference: null,
    receivedBy: IDS.user,
    businessDate: '2026-11-19',
    createdAt: '2026-11-19T15:04:05.000Z',
    ...overrides,
  };
}

/** Worked-example payments: card 20.00, cash 20.00 tendered (applied 17.80, change 2.20). */
export function workedPayments(invoiceId: string = WORKED.invoiceId): PaymentDto[] {
  return [
    payment({
      id: WORKED.cardPaymentId,
      method: 'card',
      amount: 2000,
      reference: '4242',
      invoiceId,
    }),
    payment({
      id: WORKED.cashPaymentId,
      method: 'cash',
      amount: 1780,
      tendered: 2000,
      changeGiven: 220,
      invoiceId,
      createdAt: '2026-11-19T15:04:05.100Z',
    }),
  ];
}

/** Small seeded PRNG (mulberry32) for property-style tests. */
export function rng(seed: number): (maxExclusive: number) => number {
  let a = seed >>> 0;
  return (maxExclusive: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(r * maxExclusive);
  };
}
