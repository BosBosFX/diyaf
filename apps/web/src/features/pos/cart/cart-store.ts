import { create } from 'zustand';
import {
  newId,
  toOrderDraft,
  type OrderAggregate,
  type OrderHeaderDraft,
  type OrderLineDraft,
  type OrderStatus,
  type OrderType,
} from '@diyaf/shared';

/*
 * Cart draft (ARCHITECTURE §11.3): lives in memory until the first persist through salesRepo.
 * Holds INPUTS only. Totals are derived with shared computeOrderTotals (see useCartTotals).
 */

export interface CartState {
  /** newId() when the draft starts; kept when persisted. */
  orderId: string | null;
  /** null = never persisted. */
  expectedVersion: number | null;
  status: OrderStatus | null;
  ticketNo: number | null;
  /** order.sentAt: set once anything was sent to the kitchen (cancel then needs a manager PIN). */
  sentAt: string | null;
  header: OrderHeaderDraft;
  lines: OrderLineDraft[];
  dirty: boolean;

  startDraft: (init?: { type?: OrderType; tableId?: string | null }) => void;
  loadOrder: (aggregate: OrderAggregate) => void;
  reset: () => void;
  setType: (type: OrderType) => void;
  setTable: (tableId: string | null) => void;
  patchHeader: (patch: Partial<OrderHeaderDraft>) => void;
  setApprover: (userId: string | null) => void;
  addLine: (line: OrderLineDraft) => void;
  patchLine: (lineId: string, patch: Partial<OrderLineDraft>) => void;
  removeLine: (lineId: string) => void;
  /** Swaps a rebuilt line in place (edit options). Like removeLine, the gross changed: approval is dropped. */
  replaceLine: (lineId: string, line: OrderLineDraft) => void;
}

export function emptyHeader(
  type: OrderType = 'takeaway',
  tableId: string | null = null,
): OrderHeaderDraft {
  return {
    type,
    tableId: type === 'dine_in' ? tableId : null,
    guests: null,
    customerName: null,
    customerPhone: null,
    note: null,
    discountType: null,
    discountValue: null,
    discountReason: null,
    discountApprovedBy: null,
  };
}

const blank = {
  orderId: null,
  expectedVersion: null,
  status: null,
  ticketNo: null,
  sentAt: null,
  header: emptyHeader(),
  lines: [] as OrderLineDraft[],
  dirty: false,
};

const DISCOUNT_FIELDS = ['discountType', 'discountValue', 'discountReason'] as const;
const touchesDiscount = (p: object) => DISCOUNT_FIELDS.some((k) => k in p);

export const useCartStore = create<CartState>((set) => ({
  ...blank,

  startDraft: (init) =>
    set({
      ...blank,
      orderId: newId(),
      header: emptyHeader(init?.type ?? 'takeaway', init?.tableId ?? null),
      lines: [],
    }),

  loadOrder: (aggregate) => {
    const { order, lines } = toOrderDraft(aggregate);
    set({
      orderId: order.id,
      expectedVersion: order.version,
      status: order.status,
      ticketNo: order.ticketNo,
      sentAt: order.sentAt,
      header: {
        type: order.type,
        tableId: order.tableId,
        guests: order.guests,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        note: order.note,
        discountType: order.discountType,
        discountValue: order.discountValue,
        discountReason: order.discountReason,
        discountApprovedBy: order.discountApprovedBy,
      },
      lines,
      dirty: false,
    });
  },

  reset: () => set({ ...blank, header: emptyHeader(), lines: [] }),

  setType: (type) =>
    set((s) => ({
      dirty: true,
      header: {
        ...s.header,
        type,
        tableId: type === 'dine_in' ? s.header.tableId : null,
        guests: type === 'dine_in' ? s.header.guests : null,
        customerName: type === 'delivery' ? s.header.customerName : null,
        customerPhone: type === 'delivery' ? s.header.customerPhone : null,
      },
    })),

  setTable: (tableId) => set((s) => ({ dirty: true, header: { ...s.header, tableId } })),

  patchHeader: (patch) =>
    set((s) => ({
      dirty: true,
      header: {
        ...s.header,
        ...patch,
        ...(touchesDiscount(patch) ? { discountApprovedBy: null } : {}),
      },
    })),

  // Approval is metadata of the current discount: it does not make the draft dirty by itself.
  setApprover: (userId) => set((s) => ({ header: { ...s.header, discountApprovedBy: userId } })),

  addLine: (line) => set((s) => ({ dirty: true, lines: [...s.lines, line] })),

  patchLine: (lineId, patch) =>
    set((s) => ({
      dirty: true,
      lines: s.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
      header: touchesDiscount(patch) ? { ...s.header, discountApprovedBy: null } : s.header,
    })),

  removeLine: (lineId) =>
    set((s) => ({
      dirty: true,
      lines: s.lines.filter((l) => l.id !== lineId),
      header: { ...s.header, discountApprovedBy: null },
    })),

  replaceLine: (lineId, line) =>
    set((s) => ({
      dirty: true,
      lines: s.lines.map((l) => (l.id === lineId ? line : l)),
      header: { ...s.header, discountApprovedBy: null },
    })),
}));
