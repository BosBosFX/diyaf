import { act, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import {
  DAY_PERIOD_LABELS,
  newId,
  parseQrTlv,
  type InvoiceDto,
  type ReceiptModel,
} from '@diyaf/shared';
import i18n from '../i18n';
import { db } from '../db/dexie';
import { salesRepo } from '../db/repos/sales';
import { Receipt80mm } from '../features/pos/receipt/Receipt80mm';
import { ReceiptPage } from '../features/pos/receipt/ReceiptPage';
import { qrPath } from '../features/pos/receipt/QrSvg';
import { MANAGER_PIN, draft, header, line, seedSales, sales } from './sales-fixtures';
import { ids } from './sync-fixtures';

/** Independent ZATCA TLV reader (tag, length, UTF-8 value) so the test does not trust shared's own parser. */
function decodeTlv(b64: string): Record<number, string> {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const out: Record<number, string> = {};
  for (let i = 0; i < bytes.length;) {
    const tag = bytes[i]!;
    const len = bytes[i + 1]!;
    out[tag] = new TextDecoder().decode(bytes.slice(i + 2, i + 2 + len));
    i += 2 + len;
  }
  return out;
}

async function makeSale() {
  await salesRepo.openShift({ openingFloat: 0, userId: ids.cashier });
  const l = line({
    id: newId(),
    qty: 2,
    unitPrice: 2500,
    modifiers: [
      {
        id: newId(),
        modifierId: newId(),
        groupId: newId(),
        nameAr: 'جبنة إضافية',
        nameEn: 'Extra cheese',
        priceDelta: 300,
        qty: 1,
      },
    ] as never,
  });
  const agg = await salesRepo.saveOrder(
    draft({
      lines: [l],
      header: header({
        discountType: 'percent',
        discountValue: 1000,
        discountReason: 'promo',
        discountApprovedBy: sales.manager,
      }),
    }),
  );
  const res = await salesRepo.settleOrder({
    orderId: agg.order.id,
    expectedVersion: agg.order.version,
    tenders: [
      { method: 'card', amount: 2000, reference: '4242' },
      { method: 'cash', amount: 5000 },
    ],
    userId: ids.cashier,
  });
  return res;
}

const renderReceipt = (model: ReceiptModel) =>
  render(
    <I18nextProvider i18n={i18n}>
      <Receipt80mm model={model} />
    </I18nextProvider>,
  );

describe('80 mm receipt from a real settled sale', () => {
  let invoice: InvoiceDto;
  let model: ReceiptModel;

  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
    await seedSales();
    // the manager approves the order discount
    expect(MANAGER_PIN).toBe('2468');
    const res = await makeSale();
    invoice = res.invoice;
    model = (await salesRepo.getReceiptModel(invoice.id))!;
  });

  it('P1-02: modifiers sit in the name column; the amount column holds line totals only', () => {
    renderReceipt(model);
    const lines = screen.getByTestId('receipt-lines');
    const mod = within(lines).getByTestId('receipt-modifier');
    expect(mod.textContent).toContain('جبنة إضافية');
    expect(mod.textContent).toContain('Extra cheese');
    expect(mod.textContent).toContain(`(+${model.lines[0]!.modifiers[0]!.priceDelta!.text})`);
    // the delta is isolated LTR text inside the name column, never in the amount column
    expect(mod.querySelector('bdi[dir="ltr"]')).not.toBeNull();
    const row = lines.firstElementChild!.firstElementChild!;
    const [nameCol, amountCol] = Array.from(row.children);
    expect(nameCol!.contains(mod)).toBe(true);
    expect(amountCol!.textContent).toBe(model.lines[0]!.amount.text);
    // the unit line keeps `qty × unit price`
    expect(nameCol!.textContent).toContain(`2 × ${model.lines[0]!.unitPrice.text}`);
  });

  it('shows the riyal currency in the header and the grand total, plain numbers in columns', () => {
    renderReceipt(model);
    const r = screen.getByTestId('receipt');
    // jsdom has no Riyal font, so the display falls back to the text label (never a box)
    expect(r.textContent).toContain('ر.س');
    expect(screen.getByTestId('receipt-totals').textContent).toContain(
      `${model.totals.totalInclVat.text} ر.س`,
    );
    expect(screen.getByTestId('receipt-lines').textContent).not.toContain('ر.س');
    // the font stack falls through to the Riyal Sign family per character
    expect(r.style.fontFamily).toContain('Riyal Sign');
  });

  it('prints every required ZATCA field in Arabic and English', () => {
    renderReceipt(model);
    const r = screen.getByTestId('receipt');
    const text = r.textContent ?? '';
    // seller + VAT number + invoice label (both languages)
    expect(text).toContain(model.seller.nameAr);
    expect(text).toContain(model.seller.nameEn);
    expect(text).toContain('300000000000003');
    expect(text).toContain('فاتورة ضريبية مبسطة');
    expect(text).toContain('Simplified Tax Invoice');
    // invoice number, Riyadh date/time, order number
    expect(text).toContain(invoice.invoiceNumber);
    expect(text).toContain(model.issuedDate);
    // 12-hour h:mm + ص/م and AM/PM, no seconds (§15.1.4); the 24 h value is not printed
    const time = screen.getByTestId('receipt-time').textContent ?? '';
    expect(time).toContain(model.issuedTime12);
    expect(time).toContain(DAY_PERIOD_LABELS[model.issuedPeriod].ar);
    expect(time).not.toContain(DAY_PERIOD_LABELS[model.issuedPeriod].en); // value shown once
    expect(time).not.toContain('/');
    expect(time).not.toMatch(/\d:\d\d:\d\d/);
    expect(text).not.toContain(model.issuedTime);
    expect(text).toContain(model.orderNumber);
    // lines with modifier, qty × unit price
    const lines = screen.getByTestId('receipt-lines');
    expect(lines.textContent).toContain('شاورما');
    expect(lines.textContent).toContain('Shawarma');
    expect(lines.textContent).toContain('جبنة إضافية');
    expect(lines.textContent).toContain('Extra cheese');
    expect(lines.textContent).toContain(`2 × ${model.lines[0]!.unitPrice.text}`);
    // totals: subtotal, discount, excl. VAT, VAT 15 %, total incl. VAT: all bilingual
    const totals = screen.getByTestId('receipt-totals').textContent ?? '';
    for (const s of [
      'المجموع',
      'Subtotal',
      'الخصم',
      'Discount',
      'الإجمالي غير شامل الضريبة',
      'Total excl. VAT',
      'ضريبة القيمة المضافة 15%',
      'VAT 15%',
      'الإجمالي شامل الضريبة',
      'Total incl. VAT',
      model.totals.subtotal.text,
      model.totals.discount!.text,
      model.totals.totalExclVat.text,
      model.totals.vat.text,
      model.totals.totalInclVat.text,
    ]) {
      expect(totals).toContain(s);
    }
    // payments (card + cash with tendered and change)
    const pay = screen.getByTestId('receipt-payments').textContent ?? '';
    for (const s of ['بطاقة', 'Card', 'نقدي', 'Cash', '4242', 'المستلم', 'الباقي', 'Change']) {
      expect(pay).toContain(s);
    }
    expect(model.changeTotal).not.toBeNull();
    expect(pay).toContain(model.changeTotal!.text);
    // the QR and the footer
    expect(within(r).getByTestId('receipt-qr')).toBeInTheDocument();
    expect(text).toContain(model.footer.ar ?? 'شكراً لزيارتكم');
    // not a copy
    expect(screen.queryByTestId('receipt-copy')).toBeNull();
  });

  it('QR tags 1-5 decode to seller, VAT number, timestamp, total and VAT of the invoice', () => {
    const tlv = decodeTlv(invoice.qrBase64);
    expect(model.qrPayload).toBe(invoice.qrBase64);
    expect(tlv[1]).toBe(invoice.sellerName);
    expect(tlv[2]).toBe(invoice.sellerVatNumber);
    expect(tlv[2]).toBe('300000000000003');
    expect(tlv[3]).toBe(invoice.issuedAt.replace(/\.\d{3}Z$/, 'Z'));
    expect(tlv[4]).toBe((invoice.total / 100).toFixed(2));
    expect(tlv[5]).toBe((invoice.vatTotal / 100).toFixed(2));
    expect(parseQrTlv(invoice.qrBase64)).toMatchObject({
      sellerName: tlv[1],
      vatNumber: tlv[2],
      timestamp: tlv[3],
      total: tlv[4],
      vatTotal: tlv[5],
    });
  });

  it('draws the QR as a >= 35 mm vector with a quiet zone', () => {
    renderReceipt(model);
    const svg = screen.getByTestId('receipt-qr');
    expect(parseFloat(svg.getAttribute('width')!)).toBeGreaterThanOrEqual(35);
    expect(svg.getAttribute('width')).toMatch(/mm$/);
    const { d, size } = qrPath(model.qrPayload);
    expect(d.startsWith('M3 3')).toBe(true); // finder pattern starts after the 3-module quiet zone
    expect(size).toBeGreaterThan(21 + 6);
  });

  it('marks reprints with COPY and renders the credit note with the original invoice number', async () => {
    const copy = (await salesRepo.getReceiptModel(invoice.id, { isCopy: true }))!;
    const { unmount } = renderReceipt(copy);
    expect(screen.getByTestId('receipt-copy').textContent).toContain('COPY');
    unmount();

    const order = (await salesRepo.getOrder(invoice.orderId))!;
    const refund = await salesRepo.refundOrder({
      orderId: order.order.id,
      expectedVersion: order.order.version,
      reason: 'طلب خاطئ',
      approvedBy: sales.manager,
      userId: ids.cashier,
    });
    const cn = (await salesRepo.getReceiptModel(refund.creditNote.id))!;
    renderReceipt(cn);
    const title = screen.getByTestId('receipt-title').textContent ?? '';
    expect(title).toContain('إشعار دائن');
    expect(title).toContain('Credit Note');
    expect(screen.getByTestId('receipt-original').textContent).toBe(invoice.invoiceNumber);
    expect(screen.getByTestId('receipt').textContent).toContain('طلب خاطئ');
    expect(screen.getByTestId('receipt').textContent).toContain('المبلغ المسترد');
    // the credit note QR is its own document's TLV (same seller / VAT number)
    expect(cn.qrPayload).toBe(refund.creditNote.qrBase64);
    expect(decodeTlv(cn.qrPayload)[2]).toBe('300000000000003');
  });
});

describe('receipt route', () => {
  it('shows the preview, the print portal and the COPY label with ?copy=1', async () => {
    await act(() => i18n.changeLanguage('ar'));
    await seedSales();
    const { invoice } = await makeSale();
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[`/pos/receipt/${invoice.id}?copy=1`]}>
          <Routes>
            <Route path="/pos/receipt/:invoiceId" element={<ReceiptPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );
    const preview = await screen.findByTestId('receipt-preview');
    expect(within(preview).getByTestId('receipt-copy')).toBeInTheDocument();
    expect(document.getElementById('receipt-print')).not.toBeNull();
    expect(document.head.querySelector('style[data-receipt-print]')?.textContent).toContain(
      'size: 80mm auto',
    );
    for (const name of ['pos.receipt.print', 'pos.receipt.reprint', 'pos.receipt.newOrder']) {
      expect(screen.getByRole('button', { name: i18n.t(name) })).toBeInTheDocument();
    }
    void db;
  });
});
