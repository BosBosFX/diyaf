import type { OrderLineDraft } from '@diyaf/shared';

export const ids = {
  user: '00000000-0000-7000-8000-000000000001',
  manager: '00000000-0000-7000-8000-000000000002',
  order: '00000000-0000-7000-8000-0000000000a1',
  item: '00000000-0000-7000-8000-0000000000b1',
  line: '00000000-0000-7000-8000-0000000000c1',
  table: '00000000-0000-7000-8000-0000000000d1',
  shift: '00000000-0000-7000-8000-0000000000e1',
};

export const line = (over: Partial<OrderLineDraft> = {}): OrderLineDraft => ({
  id: ids.line,
  lineNo: 1,
  itemId: ids.item,
  nameAr: 'برجر',
  nameEn: 'Burger',
  stationId: null,
  qty: 1,
  unitPrice: 2500,
  discountType: null,
  discountValue: null,
  discountReason: null,
  vatRateBp: 1500,
  note: null,
  kitchenStatus: 'pending',
  sentAt: null,
  preparingAt: null,
  readyAt: null,
  createdAt: '2026-11-19T10:00:00.000Z',
  modifiers: [],
  ...over,
});
