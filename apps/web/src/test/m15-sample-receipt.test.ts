import { describe, expect, it, vi } from 'vitest';
import { parseQrTlv, splitVatInclusive } from '@diyaf/shared';

// The preview must never touch IndexedDB (outbox, invoice counter, device state).
const touched = vi.hoisted(() => ({ n: 0 }));
vi.mock('../db/dexie', () => ({
  db: new Proxy(
    {},
    {
      get() {
        touched.n++;
        throw new Error('sample receipt touched Dexie');
      },
    },
  ),
}));

import { buildSampleReceipt, SAMPLE_DEVICE_CODE } from '../features/admin/settings/sample-receipt';

const input = (vat = '310122393500003') => ({
  nameAr: 'مطعم',
  nameEn: 'Resto',
  vatNumber: vat,
  crNumber: '1010000000',
  logoUrl: null,
  footerAr: 'شكرا',
  footerEn: 'Thanks',
  timezone: 'Asia/Riyadh',
  branch: null,
  cashier: { nameAr: 'كاشير', nameEn: 'Cashier' },
  issuedAt: new Date('2026-03-01T10:00:05.000Z'),
});

describe('buildSampleReceipt (M15 C19)', () => {
  it('totals are the sum of the lines; VAT is per-line 15 % via the shared helper', () => {
    const m = buildSampleReceipt(input());
    const gross = m.lines.reduce((s, l) => s + l.amount.halalas, 0);
    expect(gross).toBe(7000);
    expect(m.totals.totalInclVat.halalas).toBe(7000);
    expect(m.totals.subtotal.halalas).toBe(gross);
    const perLine = m.lines.map((l) => splitVatInclusive(l.amount.halalas));
    expect(perLine.map((x) => x.vat)).toEqual([522, 157, 235]);
    expect(m.totals.vat.halalas).toBe(perLine.reduce((s, x) => s + x.vat, 0));
    expect(m.totals.vat.halalas).toBe(914);
    expect(m.totals.totalExclVat.halalas).toBe(6086);
    expect(m.totals.totalExclVat.halalas + m.totals.vat.halalas).toBe(
      m.totals.totalInclVat.halalas,
    );
    expect(m.payments[0]!.amount.halalas).toBe(7000);
    expect(m.changeTotal?.halalas).toBe(3000);
  });

  it('QR is the plain preview marker, never a TLV carrying the live VAT number', () => {
    const live = '310122393500003';
    const m = buildSampleReceipt(input(live));
    expect(atob(m.qrPayload)).toBe('DIYAF-PREVIEW');
    expect(m.qrPayload).not.toContain(live);
    let decoded: unknown = null;
    try {
      decoded = parseQrTlv(m.qrPayload);
    } catch {
      /* not TLV: expected */
    }
    expect(JSON.stringify(decoded ?? '')).not.toContain(live);
    expect(m.seller.vatNumber).toBe(live); // the header shows what the owner typed
  });

  it('uses a fake device code and never reads Dexie', () => {
    const m = buildSampleReceipt(input());
    expect(SAMPLE_DEVICE_CODE).toBe('P00');
    expect(m.invoiceNumber).toBe('P00-000001');
    expect(m.orderNumber).toBe('P00-1');
    buildSampleReceipt({ ...input('300000000000003'), footerAr: 'x' });
    expect(touched.n).toBe(0);
  });
});
