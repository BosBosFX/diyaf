import type { InvoiceType, OrderType, PaymentMethod } from '../constants';
import { CURRENCY_TEXT } from '../money/display';

/*
 * Fixed bilingual receipt wording (contract data). The receipt is a fiscal document that always
 * prints BOTH languages whatever the UI language, so these strings live here, not in i18n
 * (decision #52). Changing a fiscal title needs an architecture decision.
 */

export type Bilingual = { ar: string; en: string };

export const RECEIPT_TITLES: Readonly<Record<InvoiceType, Bilingual>> = {
  simplified: { ar: 'فاتورة ضريبية مبسطة', en: 'Simplified Tax Invoice' },
  credit_note: { ar: 'إشعار دائن', en: 'Credit Note' },
};

export const RECEIPT_ORDER_TYPES: Readonly<Record<OrderType, Bilingual>> = {
  dine_in: { ar: 'في المطعم', en: 'Dine-in' },
  takeaway: { ar: 'سفري', en: 'Takeaway' },
  delivery: { ar: 'توصيل', en: 'Delivery' },
};

export const RECEIPT_PAYMENT_METHODS: Readonly<Record<PaymentMethod, Bilingual>> = {
  cash: { ar: 'نقدي', en: 'Cash' },
  card: { ar: 'بطاقة', en: 'Card' },
};

export const RECEIPT_LABELS = {
  vatNumber: { ar: 'الرقم الضريبي', en: 'VAT No.' },
  crNumber: { ar: 'السجل التجاري', en: 'CR No.' },
  phone: { ar: 'الهاتف', en: 'Phone' },
  invoiceNumber: { ar: 'رقم الفاتورة', en: 'Invoice No.' },
  /** A credit note's OWN number (kind 'credit_note'); the original's number uses originalInvoice. */
  creditNoteNumber: { ar: 'رقم الإشعار', en: 'Credit note No.' },
  date: { ar: 'التاريخ', en: 'Date' },
  time: { ar: 'الوقت', en: 'Time' },
  orderNumber: { ar: 'رقم الطلب', en: 'Order No.' },
  orderType: { ar: 'نوع الطلب', en: 'Order type' },
  table: { ar: 'الطاولة', en: 'Table' },
  guests: { ar: 'عدد الضيوف', en: 'Guests' },
  customer: { ar: 'العميل', en: 'Customer' },
  cashier: { ar: 'الكاشير', en: 'Cashier' },
  item: { ar: 'الصنف', en: 'Item' },
  qty: { ar: 'الكمية', en: 'Qty' },
  price: { ar: 'السعر', en: 'Price' },
  amount: { ar: 'المبلغ', en: 'Amount' },
  lineDiscount: { ar: 'خصم', en: 'Discount' },
  subtotal: { ar: 'المجموع', en: 'Subtotal' },
  discount: { ar: 'الخصم', en: 'Discount' },
  totalExclVat: { ar: 'الإجمالي غير شامل الضريبة', en: 'Total excl. VAT' },
  vat: { ar: 'ضريبة القيمة المضافة', en: 'VAT' },
  totalInclVat: { ar: 'الإجمالي شامل الضريبة', en: 'Total incl. VAT' },
  paid: { ar: 'المدفوع', en: 'Paid' },
  tendered: { ar: 'المستلم', en: 'Tendered' },
  change: { ar: 'الباقي', en: 'Change' },
  refunded: { ar: 'المبلغ المسترد', en: 'Refunded' },
  originalInvoice: { ar: 'الفاتورة الأصلية', en: 'Original invoice' },
  reason: { ar: 'السبب', en: 'Reason' },
  copy: { ar: 'نسخة', en: 'COPY' },
  pricesIncludeVat: { ar: 'الأسعار شاملة ضريبة القيمة المضافة', en: 'Prices include VAT' },
  thankYou: { ar: 'شكراً لزيارتكم', en: 'Thank you for your visit' },
  /**
   * Currency TEXT label for amount headers (M5, #124) = CURRENCY_TEXT (money/display.ts). M6 (#133):
   * the 80 mm receipt shows the riyal sign in its place when the sign font is loaded, and this
   * text otherwise. Data, QR and hash keep the ISO code 'SAR'.
   */
  currency: CURRENCY_TEXT,
} as const satisfies Record<string, Bilingual>;
export type ReceiptLabelKey = keyof typeof RECEIPT_LABELS;
