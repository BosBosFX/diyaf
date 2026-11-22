import { describe, expect, it } from 'vitest';
import { DEFAULT_PIH } from '../constants';
import { base64ToBytes, utf8BytesToString } from '../internal/bytes';
import { IDS, WORKED, line, payment, uid, workedLine, workedOrder } from '../internal/fixtures';
import { planRefundPayments } from '../order/payments';
import { recomputeOrder } from '../order/totals';
import type { OrderAggregate } from '../schemas/sales';
import { issueInvoice } from '../zatca/issue';
import { parseQrTlv } from '../zatca/qr';
import { buildReceiptModel, type ReceiptInput } from './model';
import { RECEIPT_LABELS, RECEIPT_ORDER_TYPES, RECEIPT_TITLES } from './labels';

const tenant: ReceiptInput['tenant'] = {
  nameAr: 'مطعم ضياف',
  nameEn: 'Diyaf Restaurant',
  crNumber: '1010000000',
  logoUrl: null,
  receiptFooterAr: 'نسعد بخدمتكم',
  receiptFooterEn: 'Happy to serve you',
  timezone: 'Asia/Riyadh',
};
const branch: ReceiptInput['branch'] = {
  nameAr: 'فرع العليا',
  nameEn: 'Olaya Branch',
  street: 'شارع العليا',
  buildingNo: '1234',
  district: 'العليا',
  city: 'الرياض',
  postalCode: '12211',
  phone: '0110000000',
};

const PINNED_SALE_QR =
  'ARHZhdi32LnZhSDYttmK2KfZgQIPMzAwMDAwMDAwMDAwMDAzAxQyMDI2LTExLTE5VDIxOjA0OjA1WgQFNDYuODAFBDYuMTA=';
const PINNED_SALE_HASH = 'mBlhdBzhxIJplQo///zBrd6Jv7oGTuzLRSea7hWrQaE=';

/** Dine-in, 2 lines (one with modifiers + a line discount), 10 % order discount, card + cash. */
function saleAggregate(): OrderAggregate {
  const second = line({
    lineNo: 2,
    unitPrice: 1200,
    modifiers: [0],
    discount: { type: 'amount', value: 200 },
  });
  second.note = 'بدون ثلج';
  second.modifiers = second.modifiers.map((m) => ({ ...m, nameAr: 'كبير', nameEn: 'Large' }));
  return recomputeOrder(
    workedOrder({
      status: 'paid',
      paidAt: '2026-11-19T15:04:05.000Z',
      discountApprovedBy: IDS.manager,
    }),
    [workedLine(), second],
  );
}

function sale() {
  const aggregate = saleAggregate();
  // total = 4200 + 1000 = 5200 base, 10 % = 520 → total 4680; card 2000 + cash 3000 tendered
  const payments = [
    payment({ id: WORKED.cardPaymentId, method: 'card', amount: 2000, reference: '4242' }),
    payment({
      id: WORKED.cashPaymentId,
      method: 'cash',
      amount: aggregate.order.total - 2000,
      tendered: 3000,
      changeGiven: 3000 - (aggregate.order.total - 2000),
      createdAt: '2026-11-19T15:04:06.000Z',
    }),
  ];
  const { invoice, nextChainState } = issueInvoice(
    { lastCounter: 6, lastHash: WORKED.hash },
    {
      id: WORKED.invoiceId,
      type: 'simplified',
      device: { id: IDS.device, code: 'P01' },
      branchId: IDS.branch,
      shiftId: IDS.shift,
      businessDate: '2026-11-19',
      issuedAt: '2026-11-19T21:04:05.000Z', // 00:04:05 next day in Riyadh
      seller: { name: tenant.nameAr, vatNumber: WORKED.sellerVatNumber },
      aggregate,
      payments,
      receivedBy: IDS.user,
      credit: null,
    },
  );
  return { aggregate, payments, invoice, nextChainState };
}

describe('buildReceiptModel: dine-in sale with modifiers, discounts and split payment', () => {
  const s = sale();
  const model = buildReceiptModel({
    tenant,
    branch,
    deviceCode: 'P01',
    invoice: s.invoice,
    originalInvoice: null,
    aggregate: s.aggregate,
    // given newest first: the model orders by createdAt
    payments: [...s.payments].reverse(),
    tableName: 'T5',
    cashier: { nameAr: 'سارة', nameEn: 'Sara' },
    isCopy: false,
  });

  it('header, seller and order info', () => {
    expect(model).toMatchObject({
      kind: 'simplified',
      title: RECEIPT_TITLES.simplified,
      copyLabel: null,
      invoiceNumber: 'P01-000007',
      issuedDate: '2026-11-20',
      issuedTime: '00:04:05',
      issuedTime12: '12:04', // printed as 12:04 ص / AM (M6, no seconds)
      issuedPeriod: 'am',
      orderNumber: 'P01-7',
      orderType: { ar: 'في المطعم', en: 'Dine-in' },
      tableName: 'T5',
      guests: 2,
      customer: null,
      cashier: { ar: 'سارة', en: 'Sara' },
      creditNote: null,
      qrPayload: s.invoice.qrBase64,
      footer: { ar: 'نسعد بخدمتكم', en: 'Happy to serve you' },
    });
    expect(model.seller).toEqual({
      nameAr: 'مطعم ضياف',
      nameEn: 'Diyaf Restaurant',
      vatNumber: '300000000000003',
      crNumber: '1010000000',
      logoUrl: null,
      branchNameAr: 'فرع العليا',
      branchNameEn: 'Olaya Branch',
      address: '1234 شارع العليا، العليا، الرياض 12211',
      phone: '0110000000',
    });
  });

  it('lines: per-unit price incl. modifiers, gross amount, own discount, modifiers, note', () => {
    expect(model.lines).toEqual([
      {
        qty: 2,
        nameAr: 'شاورما دجاج',
        nameEn: 'Chicken Shawarma',
        modifiers: [
          {
            nameAr: 'جبنة إضافية',
            nameEn: 'Extra cheese',
            priceDelta: { halalas: 300, text: '3.00' },
          },
        ],
        unitPrice: { halalas: 2100, text: '21.00' },
        amount: { halalas: 4200, text: '42.00' },
        discount: null,
        note: null,
      },
      {
        qty: 1,
        nameAr: 'صنف 2',
        nameEn: 'Item 2',
        modifiers: [{ nameAr: 'كبير', nameEn: 'Large', priceDelta: null }],
        unitPrice: { halalas: 1200, text: '12.00' },
        amount: { halalas: 1200, text: '12.00' },
        discount: { halalas: 200, text: '2.00' },
        note: 'بدون ثلج',
      },
    ]);
  });

  it('totals come from the stored invoice (subtotal − discount = total = net + VAT)', () => {
    // base 4200 + 1000 = 5200; 10 % = 520 → shares 420 / 100; totals 3780 + 900 = 4680
    // VAT 493 + 117 (900 × 3/23 = 117.39) = 610; net 4070
    expect(model.totals).toEqual({
      subtotal: { halalas: 5400, text: '54.00' },
      discount: { halalas: 720, text: '7.20' },
      totalExclVat: { halalas: 4070, text: '40.70' },
      vat: { halalas: 610, text: '6.10' },
      vatRateLabel: '15%',
      totalInclVat: { halalas: 4680, text: '46.80' },
    });
    expect(parseQrTlv(model.qrPayload)).toMatchObject({ total: '46.80', vatTotal: '6.10' });
  });

  it('payments in createdAt order with tendered/change for cash; change total', () => {
    expect(model.payments).toEqual([
      {
        method: 'card',
        label: { ar: 'بطاقة', en: 'Card' },
        amount: { halalas: 2000, text: '20.00' },
        tendered: null,
        change: null,
        reference: '4242',
      },
      {
        method: 'cash',
        label: { ar: 'نقدي', en: 'Cash' },
        amount: { halalas: 2680, text: '26.80' },
        tendered: { halalas: 3000, text: '30.00' },
        change: { halalas: 320, text: '3.20' },
        reference: null,
      },
    ]);
    expect(model.changeTotal).toEqual({ halalas: 320, text: '3.20' });
  });

  it('M6: the 12-hour display never reaches fiscal data (QR tag 3 and hash keep UTC seconds)', () => {
    const qr = parseQrTlv(model.qrPayload);
    expect(qr.timestamp).toBe('2026-11-19T21:04:05Z');
    expect(model.qrPayload).toBe(s.invoice.qrBase64);
    // Pinned from the unchanged zatca/ code (no M6 diff there): any change to the QR bytes or the json-v1 hash fails here.
    expect(s.invoice.qrBase64).toBe(PINNED_SALE_QR);
    expect(s.invoice.hash).toBe(PINNED_SALE_HASH);
    expect(utf8BytesToString(base64ToBytes(model.qrPayload))).not.toContain('\u20C1');
  });

  it('reprints carry the COPY label', () => {
    const copy = buildReceiptModel({
      tenant,
      branch,
      deviceCode: 'P01',
      invoice: s.invoice,
      originalInvoice: null,
      aggregate: s.aggregate,
      payments: s.payments,
      tableName: 'T5',
      cashier: null,
      isCopy: true,
    });
    expect(copy.copyLabel).toEqual(RECEIPT_LABELS.copy);
    expect(copy.cashier).toBeNull();
  });
});

describe('buildReceiptModel: credit note', () => {
  const s = sale();
  const creditId = uid(0xc0);
  const refunded = recomputeOrder(
    workedOrder({
      status: 'refunded',
      paidAt: '2026-11-19T15:04:05.000Z',
      discountApprovedBy: IDS.manager,
      version: 3,
    }),
    saleAggregate().lines.map(({ orderId: _o, branchId: _b, ...l }) => l),
  );
  const refunds = planRefundPayments(s.payments).map((p, i) =>
    payment({
      ...p,
      id: uid(0xd0 + i),
      kind: 'refund',
      invoiceId: creditId,
      createdAt: `2026-11-21T10:00:0${i}.000Z`,
    }),
  );
  const cn = issueInvoice(s.nextChainState, {
    id: creditId,
    type: 'credit_note',
    device: { id: IDS.device, code: 'P01' },
    branchId: IDS.branch,
    shiftId: uid(0x44),
    businessDate: '2026-11-21',
    issuedAt: '2026-11-21T10:00:00.000Z',
    seller: { name: tenant.nameAr, vatNumber: WORKED.sellerVatNumber },
    aggregate: refunded,
    payments: refunds,
    receivedBy: IDS.user,
    credit: { originalInvoiceId: s.invoice.id, reason: 'طلب خاطئ', approvedBy: IDS.manager },
  }).invoice;
  const model = buildReceiptModel({
    tenant,
    branch,
    deviceCode: 'P01',
    invoice: cn,
    originalInvoice: s.invoice,
    aggregate: refunded,
    payments: refunds,
    tableName: 'T5',
    cashier: { nameAr: 'سارة', nameEn: 'Sara' },
    isCopy: false,
  });

  it('title, numbering, reference to the original invoice and reason', () => {
    expect(cn.counter).toBe(8);
    expect(cn.previousHash).toBe(s.invoice.hash);
    expect(model).toMatchObject({
      kind: 'credit_note',
      title: { ar: 'إشعار دائن', en: 'Credit Note' },
      invoiceNumber: 'P01-000008',
      issuedDate: '2026-11-21',
      issuedTime: '13:00:00',
      issuedTime12: '1:00',
      issuedPeriod: 'pm',
      creditNote: {
        originalInvoiceNumber: 'P01-000007',
        originalIssuedDate: '2026-11-20',
        reason: 'طلب خاطئ',
      },
    });
  });

  it('same (positive) lines and totals as the original; refunds mirror applied amounts, no tendered/change', () => {
    expect(model.totals.totalInclVat.halalas).toBe(4680);
    expect(model.totals.vat.halalas).toBe(610);
    expect(model.lines).toHaveLength(2);
    expect(model.payments.map((p) => [p.method, p.amount.halalas, p.tendered, p.change])).toEqual([
      ['card', 2000, null, null],
      ['cash', 2680, null, null],
    ]);
    expect(model.changeTotal).toBeNull();
    expect(parseQrTlv(model.qrPayload)).toMatchObject({
      timestamp: '2026-11-21T10:00:00Z',
      total: '46.80',
    });
  });

  it('labels: own number = «رقم الإشعار», original = «الفاتورة الأصلية» (M10.1, P3-21)', () => {
    expect(RECEIPT_LABELS.creditNoteNumber).toEqual({ ar: 'رقم الإشعار', en: 'Credit note No.' });
    expect(RECEIPT_LABELS.invoiceNumber).toEqual({ ar: 'رقم الفاتورة', en: 'Invoice No.' });
    expect(RECEIPT_LABELS.originalInvoice).toEqual({
      ar: 'الفاتورة الأصلية',
      en: 'Original invoice',
    });
  });

  it('throws without the original invoice', () => {
    expect(() =>
      buildReceiptModel({
        tenant,
        branch,
        deviceCode: 'P01',
        invoice: cn,
        originalInvoice: null,
        aggregate: refunded,
        payments: refunds,
        tableName: null,
        cashier: null,
        isCopy: false,
      }),
    ).toThrow(RangeError);
  });
});

describe('buildReceiptModel: guards and variants', () => {
  const s = sale();
  const input = (): ReceiptInput => ({
    tenant,
    branch,
    deviceCode: 'P01',
    invoice: s.invoice,
    originalInvoice: null,
    aggregate: s.aggregate,
    payments: s.payments,
    tableName: 'T5',
    cashier: null,
    isCopy: false,
  });

  it('throws when a payment belongs to another invoice', () => {
    const wrong = [
      ...s.payments,
      payment({ id: uid(0xee), method: 'card', amount: 1, invoiceId: uid(0xef) }),
    ];
    expect(() => buildReceiptModel({ ...input(), payments: wrong })).toThrow(RangeError);
  });

  it('throws when the aggregate is another order', () => {
    const other = { ...s.aggregate, order: { ...s.aggregate.order, id: uid(0xab) } };
    expect(() => buildReceiptModel({ ...input(), aggregate: other })).toThrow(RangeError);
  });

  it('address: missing parts skipped, all missing → null', () => {
    const partial = buildReceiptModel({
      ...input(),
      branch: { ...branch, buildingNo: null, district: null, postalCode: ' ' },
    });
    expect(partial.seller.address).toBe('شارع العليا، الرياض');
    const none = buildReceiptModel({
      ...input(),
      branch: {
        ...branch,
        street: null,
        buildingNo: null,
        district: null,
        city: null,
        postalCode: null,
      },
    });
    expect(none.seller.address).toBeNull();
  });

  it('delivery prints the customer; no discount → discount null', () => {
    const agg = recomputeOrder(
      workedOrder({
        type: 'delivery',
        tableId: null,
        guests: null,
        customerName: 'أحمد',
        customerPhone: '0500000000',
        discountType: null,
        discountValue: null,
        discountReason: null,
        status: 'paid',
        paidAt: '2026-11-19T15:04:05.000Z',
      }),
      [workedLine()],
    );
    const pays = [payment({ id: uid(0xf1), method: 'card', amount: agg.order.total })];
    const inv = issueInvoice(
      { lastCounter: 0, lastHash: DEFAULT_PIH },
      {
        id: WORKED.invoiceId,
        type: 'simplified',
        device: { id: IDS.device, code: 'P01' },
        branchId: IDS.branch,
        shiftId: IDS.shift,
        businessDate: '2026-11-19',
        issuedAt: WORKED.issuedAt,
        seller: { name: tenant.nameAr, vatNumber: WORKED.sellerVatNumber },
        aggregate: agg,
        payments: pays,
        receivedBy: IDS.user,
        credit: null,
      },
    ).invoice;
    const m = buildReceiptModel({
      ...input(),
      invoice: inv,
      aggregate: agg,
      payments: pays,
      tableName: null,
    });
    expect(m.customer).toEqual({ name: 'أحمد', phone: '0500000000' });
    expect(m.orderType.en).toBe('Delivery');
    expect(m.totals.discount).toBeNull();
    expect(m.totals.totalInclVat.text).toBe('42.00');
    expect(m.changeTotal).toBeNull();
  });

  it('mixed VAT rates → empty vatRateLabel', () => {
    const agg = recomputeOrder(
      workedOrder({ status: 'paid', paidAt: '2026-11-19T15:04:05.000Z' }),
      [workedLine(), line({ lineNo: 2, unitPrice: 500, vatRateBp: 0 })],
    );
    const pays = [payment({ id: uid(0xf2), method: 'card', amount: agg.order.total })];
    const inv = issueInvoice(
      { lastCounter: 0, lastHash: DEFAULT_PIH },
      {
        id: WORKED.invoiceId,
        type: 'simplified',
        device: { id: IDS.device, code: 'P01' },
        branchId: IDS.branch,
        shiftId: IDS.shift,
        businessDate: '2026-11-19',
        issuedAt: WORKED.issuedAt,
        seller: { name: tenant.nameAr, vatNumber: WORKED.sellerVatNumber },
        aggregate: agg,
        payments: pays,
        receivedBy: IDS.user,
        credit: null,
      },
    ).invoice;
    expect(
      buildReceiptModel({ ...input(), invoice: inv, aggregate: agg, payments: pays }).totals
        .vatRateLabel,
    ).toBe('');
  });
});

describe('receipt order-type wording (M10.1, P3-21)', () => {
  it('dine-in uses the UI term «في المطعم»', () => {
    expect(RECEIPT_ORDER_TYPES).toEqual({
      dine_in: { ar: 'في المطعم', en: 'Dine-in' },
      takeaway: { ar: 'سفري', en: 'Takeaway' },
      delivery: { ar: 'توصيل', en: 'Delivery' },
    });
  });
});

describe('M13 (#153): receipt CR = the tenant CR on every branch', () => {
  const s = sale();
  const jeddah: ReceiptInput['branch'] = {
    ...branch,
    nameAr: 'فرع جدة',
    nameEn: 'Jeddah Branch',
    city: 'جدة',
  };
  const build = (b: ReceiptInput['branch'], t: ReceiptInput['tenant'] = tenant) =>
    buildReceiptModel({
      tenant: t,
      branch: b,
      deviceCode: 'H02',
      invoice: s.invoice,
      originalInvoice: null,
      aggregate: s.aggregate,
      payments: s.payments,
      tableName: null,
      cashier: null,
      isCopy: false,
    });

  it.each<[string, string | null, string | null]>([
    ['tenant CR set → printed', '1010000000', '1010000000'],
    ['tenant CR padded → trimmed', '  7001234567 ', '7001234567'],
    ['tenant CR empty → null', '', null],
    ['tenant CR blank → null', '   ', null],
    ['tenant CR null → null', null, null],
  ])('%s', (_label, tenantCr, expected) => {
    expect(build(branch, { ...tenant, crNumber: tenantCr }).seller.crNumber).toBe(expected);
    expect(build(jeddah, { ...tenant, crNumber: tenantCr }).seller.crNumber).toBe(expected);
  });

  it('a stray crNumber on a branch row (Dexie row from M13 development) is ignored', () => {
    const stray = { ...jeddah, crNumber: '4030000000' } as ReceiptInput['branch'];
    expect(build(stray).seller.crNumber).toBe('1010000000');
  });

  it('another branch changes only the branch lines: CR, name, VAT number, QR and totals stay tenant/invoice-level', () => {
    const main = build(branch);
    const other = build(jeddah);
    expect(other.seller.branchNameAr).toBe('فرع جدة');
    expect(other.seller.address).not.toBe(main.seller.address);
    expect(other.seller.crNumber).toBe('1010000000');
    expect(other.seller.crNumber).toBe(main.seller.crNumber);
    expect(other.seller.nameAr).toBe(main.seller.nameAr);
    expect(other.seller.nameAr).toBe('مطعم ضياف');
    expect(other.seller.vatNumber).toBe(main.seller.vatNumber);
    expect(other.qrPayload).toBe(main.qrPayload);
    expect(other.qrPayload).toBe(PINNED_SALE_QR);
    expect(other.totals).toEqual(main.totals);
    // The CR is nowhere in the QR TLV: tags 1–5 only, tag 1 = tenant legal name, tag 2 = tenant VAT.
    const tlv = parseQrTlv(other.qrPayload);
    expect(JSON.stringify(tlv)).not.toContain('1010000000');
  });

  it('an invoice issued in another branch has a byte-identical QR and the same hash', () => {
    const { aggregate, payments } = sale();
    const issueIn = (branchId: string) =>
      issueInvoice(
        { lastCounter: 6, lastHash: WORKED.hash },
        {
          id: WORKED.invoiceId,
          type: 'simplified',
          device: { id: IDS.device, code: 'P01' },
          branchId,
          shiftId: IDS.shift,
          businessDate: '2026-11-19',
          issuedAt: '2026-11-19T21:04:05.000Z',
          seller: { name: tenant.nameAr, vatNumber: WORKED.sellerVatNumber },
          aggregate,
          payments,
          receivedBy: IDS.user,
          credit: null,
        },
      ).invoice;
    const b1 = issueIn(IDS.branch);
    const b2 = issueIn(uid(0xb2));
    expect(b2.branchId).not.toBe(b1.branchId);
    expect(b2.qrBase64).toBe(b1.qrBase64);
    expect(b2.qrBase64).toBe(PINNED_SALE_QR);
    expect(b2.hash).toBe(b1.hash);
    expect(b2.hash).toBe(PINNED_SALE_HASH);
  });
});
