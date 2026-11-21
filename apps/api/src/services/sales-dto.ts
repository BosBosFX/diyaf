import type {
  InvoiceDto,
  InvoiceListItem,
  OrderDto,
  OrderLineModifierDto,
  OrderLineWithModifiers,
  PaymentDto,
} from '@diyaf/shared';
import type { invoices, orderLineModifiers, orderLines, orders, payments } from '../db/schema';

type OrderRow = typeof orders.$inferSelect;
type LineRow = typeof orderLines.$inferSelect;
type ModRow = typeof orderLineModifiers.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;
type InvoiceRow = typeof invoices.$inferSelect;

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
/** Invoice issuedAt is whole seconds 'YYYY-MM-DDTHH:mm:ssZ' (it is hashed and QR-encoded on the device). */
const isoSeconds = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

export function toOrderDto(r: OrderRow): OrderDto {
  return {
    id: r.id,
    branchId: r.branchId,
    deviceId: r.deviceId,
    shiftId: r.shiftId,
    ticketNo: r.ticketNo,
    type: r.type as OrderDto['type'],
    status: r.status as OrderDto['status'],
    tableId: r.tableId,
    guests: r.guests,
    customerName: r.customerName,
    customerPhone: r.customerPhone,
    note: r.note,
    createdBy: r.createdBy,
    discountType: r.discountType as OrderDto['discountType'],
    discountValue: r.discountValue,
    discountReason: r.discountReason,
    discountApprovedBy: r.discountApprovedBy,
    grossTotal: r.grossTotal,
    discountTotal: r.discountTotal,
    total: r.total,
    vatTotal: r.vatTotal,
    netTotal: r.netTotal,
    sentAt: iso(r.sentAt),
    billedAt: iso(r.billedAt),
    paidAt: iso(r.paidAt),
    cancelledAt: iso(r.cancelledAt),
    cancelReason: r.cancelReason,
    cancelApprovedBy: r.cancelApprovedBy,
    businessDate: r.businessDate,
    createdAt: r.createdAt.toISOString(),
    version: r.version,
  };
}

export function toModifierDto(r: ModRow): OrderLineModifierDto {
  return {
    id: r.id,
    orderLineId: r.orderLineId,
    modifierId: r.modifierId,
    groupId: r.groupId,
    nameAr: r.nameAr,
    nameEn: r.nameEn,
    priceDelta: r.priceDelta,
    qty: r.qty,
  };
}

export function toLineDto(r: LineRow, mods: ModRow[]): OrderLineWithModifiers {
  return {
    id: r.id,
    branchId: r.branchId,
    orderId: r.orderId,
    lineNo: r.lineNo,
    itemId: r.itemId,
    nameAr: r.nameAr,
    nameEn: r.nameEn,
    stationId: r.stationId,
    qty: r.qty,
    unitPrice: r.unitPrice,
    modifiersUnitTotal: r.modifiersUnitTotal,
    gross: r.gross,
    discountType: r.discountType as OrderLineWithModifiers['discountType'],
    discountValue: r.discountValue,
    discountReason: r.discountReason,
    lineDiscount: r.lineDiscount,
    orderDiscountShare: r.orderDiscountShare,
    total: r.total,
    vatRateBp: r.vatRateBp,
    vat: r.vat,
    net: r.net,
    note: r.note,
    kitchenStatus: r.kitchenStatus as OrderLineWithModifiers['kitchenStatus'],
    sentAt: iso(r.sentAt),
    preparingAt: iso(r.preparingAt),
    readyAt: iso(r.readyAt),
    servedAt: iso(r.servedAt),
    createdAt: r.createdAt.toISOString(),
    modifiers: mods.map(toModifierDto),
  };
}

export function toPaymentDto(r: PaymentRow): PaymentDto {
  return {
    id: r.id,
    branchId: r.branchId,
    deviceId: r.deviceId,
    shiftId: r.shiftId,
    orderId: r.orderId,
    invoiceId: r.invoiceId,
    kind: r.kind as PaymentDto['kind'],
    method: r.method as PaymentDto['method'],
    amount: r.amount,
    tendered: r.tendered,
    changeGiven: r.changeGiven,
    reference: r.reference,
    receivedBy: r.receivedBy,
    businessDate: r.businessDate,
    createdAt: r.createdAt.toISOString(),
  };
}

export function toInvoiceDto(r: InvoiceRow): InvoiceDto {
  return {
    id: r.id,
    branchId: r.branchId,
    deviceId: r.deviceId,
    shiftId: r.shiftId,
    orderId: r.orderId,
    type: r.type as InvoiceDto['type'],
    originalInvoiceId: r.originalInvoiceId,
    creditReason: r.creditReason,
    approvedBy: r.approvedBy,
    counter: r.counter,
    invoiceNumber: r.invoiceNumber,
    issuedAt: isoSeconds(r.issuedAt),
    businessDate: r.businessDate,
    sellerName: r.sellerName,
    sellerVatNumber: r.sellerVatNumber,
    grossTotal: r.grossTotal,
    discountTotal: r.discountTotal,
    total: r.total,
    vatTotal: r.vatTotal,
    netTotal: r.netTotal,
    previousHash: r.previousHash,
    hash: r.hash,
    hashScheme: r.hashScheme as InvoiceDto['hashScheme'],
    qrBase64: r.qrBase64,
    receivedBy: r.receivedBy,
  };
}

export function toInvoiceListItem(
  r: InvoiceRow,
  extra: { deviceCode: string; orderTicketNo: number; orderType: string },
): InvoiceListItem {
  return {
    ...toInvoiceDto(r),
    chainOk: r.chainOk,
    deviceCode: extra.deviceCode,
    orderTicketNo: extra.orderTicketNo,
    orderType: extra.orderType as InvoiceListItem['orderType'],
  };
}
