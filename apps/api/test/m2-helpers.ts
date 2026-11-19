import {
  DEFAULT_PIH,
  computeInvoiceHash,
  newId,
  type InvoiceDto,
  type OrderDto,
  type OrderLineWithModifiers,
  type PaymentDto,
  type PushResponse,
} from '@diyaf/shared';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { shifts, users } from '../src/db/schema';
import {
  bearer,
  createTestTenant,
  loginOwner,
  registerDevice,
  type TestCtx,
  type TestTenant,
} from './helpers';
import { api, client, json, type Client } from './m1-helpers';

/*
 * M2 test fixtures. Aggregates are built with plain integer math for the simple no-discount case
 * (and one fixed order discount) so these tests do NOT depend on shared computeOrderTotals.
 * VAT: half-up of total * 1500 / 11500.
 */

export const BUSINESS_DATE = '2026-11-19';
export const SELLER_VAT = '300000000000003';
export const nowIso = () => new Date().toISOString();
export const nowSeconds = () => nowIso().replace(/\.\d{3}Z$/, 'Z');
export const b64 = (s: string) => Buffer.from(s).toString('base64');

/** half-up(total * 15 / 115) */
export const vatOf = (total: number) => Math.floor((total * 1500 * 2 + 11500) / (2 * 11500));

export interface PosDevice {
  id: string;
  code: string;
  token: string;
}

export interface Fixture {
  tenant: TestTenant;
  ownerToken: string;
  A: Client;
  dev: PosDevice;
  itemId: string;
  groupId: string;
  modifierId: string;
  tableId: string;
  managerId: string;
  /** Open shift id of `dev` once openShift() ran. */
  shiftId: string;
}

/** Tenant + owner + one POS device + catalog (item, modifier) + one table + an in-branch manager. */
export async function createFixture(ctx: TestCtx, label: string): Promise<Fixture> {
  const tenant = await createTestTenant(ctx.db, label);
  const ownerToken = (await loginOwner(ctx.app, tenant)).token;
  const A = client(ctx.app, ownerToken);
  const reg = await registerDevice(ctx.app, ownerToken, 'pos', `POS ${label}`);
  const dev: PosDevice = {
    id: reg.body.device.id,
    code: reg.body.device.code,
    token: reg.body.deviceToken,
  };
  const cat = json(await A.post('/categories', { nameAr: 'فئة', nameEn: 'Cat' }));
  const item = json(
    await A.post('/items', { categoryId: cat.id, nameAr: 'صنف', nameEn: 'Item', price: 1500 }),
  );
  const grp = json(
    await A.post('/modifier-groups', {
      nameAr: 'م',
      nameEn: 'G',
      selection: 'multi',
      minSelect: 0,
      maxSelect: 2,
    }),
  );
  const mod = json(
    await A.post(`/modifier-groups/${grp.id}/modifiers`, {
      nameAr: 'ز',
      nameEn: 'Extra',
      priceDelta: 100,
    }),
  );
  const area = json(await A.post('/areas', { nameAr: 'أ', nameEn: 'Area' }));
  const table = json(await A.post('/tables', { areaId: area.id, name: 'T1' }));
  const managerId = newId();
  await ctx.db.insert(users).values({
    id: managerId,
    tenantId: tenant.tenantId,
    changeSeq: 0,
    branchId: tenant.branchId,
    nameAr: 'مدير',
    nameEn: 'Manager',
    role: 'manager',
  });
  return {
    tenant,
    ownerToken,
    A,
    dev,
    itemId: item.id,
    groupId: grp.id,
    modifierId: mod.id,
    tableId: table.id,
    managerId,
    shiftId: '',
  };
}

export async function addPosDevice(f: Fixture, name: string): Promise<PosDevice> {
  const r = json(await f.A.post('/devices', { name, type: 'pos' }));
  return { id: r.device.id, code: r.device.code, token: r.deviceToken };
}

// ───────────────────────────── ops ─────────────────────────────

export type Op = {
  opId: string;
  entity: string;
  action: string;
  payload: unknown;
  clientTs: string;
};
export const op = (entity: string, action: string, payload: unknown, opId = newId()): Op => ({
  opId,
  entity,
  action,
  payload,
  clientTs: nowIso(),
});

export async function pushRaw(
  app: FastifyInstance,
  token: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return app.inject({
    method: 'POST',
    url: `${api}/sync/push`,
    headers: { ...bearer(token), ...headers },
    payload: body as object,
  });
}

/** Pushes ops as `dev`; asserts HTTP 200 and returns the parsed response. */
export async function pushOps(
  app: FastifyInstance,
  dev: PosDevice,
  ops: Op[],
  headers: Record<string, string> = {},
): Promise<PushResponse> {
  const res = await pushRaw(app, dev.token, { deviceId: dev.id, ops }, headers);
  if (res.statusCode !== 200) throw new Error(`push -> ${res.statusCode} ${res.body}`);
  return res.json() as PushResponse;
}

// ───────────────────────────── builders ─────────────────────────────

export function shiftOpenPayload(f: Fixture, id = newId(), over: Record<string, unknown> = {}) {
  return {
    id,
    businessDate: BUSINESS_DATE,
    openedBy: f.tenant.cashierId,
    openedAt: nowIso(),
    openingFloat: 50000,
    ...over,
  };
}

/** Opens a shift for the fixture's device and remembers its id. */
export async function openShift(ctx: TestCtx, f: Fixture): Promise<string> {
  const id = newId();
  const r = await pushOps(ctx.app, f.dev, [op('shift', 'open', shiftOpenPayload(f, id))]);
  if (r.results[0]?.status !== 'applied') throw new Error(`shift.open: ${JSON.stringify(r)}`);
  f.shiftId = id;
  return id;
}

export interface LineOpts {
  id?: string;
  lineNo?: number;
  qty?: number;
  sent?: boolean;
  itemId?: string;
  withModifier?: boolean;
  orderDiscountShare?: number;
  kitchenStatus?: OrderLineWithModifiers['kitchenStatus'];
  over?: Partial<OrderLineWithModifiers>;
}

export function makeLine(f: Fixture, orderId: string, o: LineOpts = {}): OrderLineWithModifiers {
  const id = o.id ?? newId();
  const qty = o.qty ?? 2;
  const modUnit = o.withModifier === false ? 0 : 100;
  const gross = (1500 + modUnit) * qty;
  const share = o.orderDiscountShare ?? 0;
  const total = gross - share;
  const vat = vatOf(total);
  const sentAt = o.sent ? nowIso() : null;
  return {
    id,
    branchId: f.tenant.branchId,
    orderId,
    lineNo: o.lineNo ?? 1,
    itemId: o.itemId ?? f.itemId,
    nameAr: 'صنف',
    nameEn: 'Item',
    stationId: null,
    qty,
    unitPrice: 1500,
    modifiersUnitTotal: modUnit,
    gross,
    discountType: null,
    discountValue: null,
    discountReason: null,
    lineDiscount: 0,
    orderDiscountShare: share,
    total,
    vatRateBp: 1500,
    vat,
    net: total - vat,
    note: null,
    kitchenStatus: o.kitchenStatus ?? (sentAt ? 'new' : 'pending'),
    sentAt,
    preparingAt: null,
    readyAt: null,
    createdAt: nowIso(),
    modifiers:
      modUnit === 0
        ? []
        : [
            {
              id: newId(),
              orderLineId: id,
              modifierId: f.modifierId,
              groupId: f.groupId,
              nameAr: 'ز',
              nameEn: 'Extra',
              priceDelta: 100,
              qty: 1,
            },
          ],
    ...o.over,
  };
}

/** Sums the lines into an order header. */
export function makeOrder(
  f: Fixture,
  o: {
    id?: string;
    shiftId?: string;
    lines: OrderLineWithModifiers[];
    version?: number;
    status?: OrderDto['status'];
    over?: Partial<OrderDto>;
  },
): { order: OrderDto; lines: OrderLineWithModifiers[] } {
  const id = o.id ?? o.lines[0]?.orderId ?? newId();
  const sum = (k: 'gross' | 'vat' | 'net' | 'total') => o.lines.reduce((s, l) => s + l[k], 0);
  const shares = o.lines.reduce((s, l) => s + l.orderDiscountShare, 0);
  const sent = o.lines.some((l) => l.sentAt !== null);
  const status = o.status ?? 'open';
  const order: OrderDto = {
    id,
    branchId: f.tenant.branchId,
    deviceId: f.dev.id,
    shiftId: o.shiftId ?? f.shiftId,
    ticketNo: 1,
    type: 'takeaway',
    status,
    tableId: null,
    guests: null,
    customerName: null,
    customerPhone: null,
    note: null,
    createdBy: f.tenant.cashierId,
    discountType: shares > 0 ? 'amount' : null,
    discountValue: shares > 0 ? shares : null,
    discountReason: shares > 0 ? 'promo' : null,
    discountApprovedBy: null,
    grossTotal: sum('gross'),
    discountTotal: shares,
    total: sum('total'),
    vatTotal: sum('vat'),
    netTotal: sum('net'),
    sentAt: sent ? nowIso() : null,
    billedAt: status === 'billed' ? nowIso() : null,
    paidAt: status === 'paid' || status === 'refunded' ? nowIso() : null,
    cancelledAt: null,
    cancelReason: null,
    cancelApprovedBy: null,
    businessDate: BUSINESS_DATE,
    createdAt: nowIso(),
    version: o.version ?? 1,
    ...o.over,
  };
  return { order, lines: o.lines };
}

export function upsertOp(f: Fixture, o: Parameters<typeof makeOrder>[1], opId?: string): Op {
  return op('order', 'upsert', makeOrder(f, o), opId);
}

export interface InvOpts {
  id?: string;
  counter: number;
  previousHash?: string;
  hash?: string;
  type?: 'simplified' | 'credit_note';
  originalInvoiceId?: string | null;
  approvedBy?: string | null;
  shiftId?: string;
  number?: string;
  lines?: OrderLineWithModifiers[];
  payments?: PaymentDto[];
}
export const hashOf = (counter: number) => b64(`hash-${counter}`);

/** Real json-v1 hashes, remembered per device so the next document chains on the previous one. */
const chainHashes = new Map<string, Map<number, string>>();

export function makeInvoice(f: Fixture, order: OrderDto, o: InvOpts): InvoiceDto {
  const credit = o.type === 'credit_note';
  const prev =
    chainHashes.get(f.dev.id)?.get(o.counter - 1) ??
    (o.counter === 1 ? DEFAULT_PIH : hashOf(o.counter - 1));
  const invoice: InvoiceDto = {
    id: o.id ?? newId(),
    branchId: f.tenant.branchId,
    deviceId: f.dev.id,
    shiftId: o.shiftId ?? order.shiftId,
    orderId: order.id,
    type: o.type ?? 'simplified',
    originalInvoiceId: credit ? (o.originalInvoiceId ?? null) : null,
    creditReason: credit ? 'customer request' : null,
    approvedBy: credit ? (o.approvedBy ?? f.managerId) : null,
    counter: o.counter,
    invoiceNumber: o.number ?? `${f.dev.code}-${String(o.counter).padStart(6, '0')}`,
    issuedAt: nowSeconds(),
    businessDate: BUSINESS_DATE,
    sellerName: 'مطعم',
    sellerVatNumber: SELLER_VAT,
    grossTotal: order.grossTotal,
    discountTotal: order.discountTotal,
    total: order.total,
    vatTotal: order.vatTotal,
    netTotal: order.netTotal,
    previousHash: o.previousHash ?? prev,
    hash: '',
    hashScheme: 'json-v1',
    qrBase64: b64('qr'),
    receivedBy: f.tenant.cashierId,
  };
  invoice.hash =
    o.hash ?? computeInvoiceHash({ invoice, lines: o.lines ?? [], payments: o.payments ?? [] });
  const m = chainHashes.get(f.dev.id) ?? new Map<number, string>();
  m.set(o.counter, invoice.hash);
  chainHashes.set(f.dev.id, m);
  return invoice;
}

export function makePayment(
  f: Fixture,
  order: OrderDto,
  invoice: InvoiceDto,
  o: { kind?: 'payment' | 'refund'; amount?: number; method?: 'cash' | 'card' } = {},
): PaymentDto {
  const kind = o.kind ?? 'payment';
  const method = o.method ?? 'cash';
  const amount = o.amount ?? order.total;
  const cashSale = kind === 'payment' && method === 'cash';
  return {
    id: newId(),
    branchId: f.tenant.branchId,
    deviceId: f.dev.id,
    shiftId: invoice.shiftId,
    orderId: order.id,
    invoiceId: invoice.id,
    kind,
    method,
    amount,
    tendered: cashSale ? amount + 500 : null,
    changeGiven: cashSale ? 500 : null,
    reference: null,
    receivedBy: f.tenant.cashierId,
    businessDate: BUSINESS_DATE,
    createdAt: nowIso(),
  };
}

/** A full settle payload with a REAL json-v1 hash (chained per device). */
export function makeSettle(
  f: Fixture,
  o: {
    lines?: OrderLineWithModifiers[];
    orderId?: string;
    counter: number;
    inv?: Partial<InvOpts>;
    version?: number;
  },
) {
  const orderId = o.orderId ?? newId();
  const lines = o.lines ?? [makeLine(f, orderId, { sent: true })];
  const { order } = makeOrder(f, { id: orderId, lines, status: 'paid', version: o.version ?? 2 });
  const invoiceId = o.inv?.id ?? newId();
  const shiftId = o.inv?.shiftId ?? order.shiftId;
  const payment = makePayment(f, order, { id: invoiceId, shiftId } as InvoiceDto);
  const invoice = makeInvoice(f, order, {
    counter: o.counter,
    lines,
    payments: [payment],
    ...o.inv,
    id: invoiceId,
  });
  return { order, lines, payments: [payment], invoice };
}

export function makeRefund(
  f: Fixture,
  settled: ReturnType<typeof makeSettle>,
  counter: number,
  o: {
    approvedBy?: string;
    shiftId?: string;
    originalInvoiceId?: string;
    previousHash?: string;
  } = {},
) {
  const order = { ...settled.order, status: 'refunded' as const };
  const invoiceId = newId();
  const shiftId = o.shiftId ?? settled.invoice.shiftId;
  const payment = makePayment(f, order, { id: invoiceId, shiftId } as InvoiceDto, {
    kind: 'refund',
  });
  const invoice = makeInvoice(f, order, {
    id: invoiceId,
    counter,
    type: 'credit_note',
    originalInvoiceId: o.originalInvoiceId ?? settled.invoice.id,
    approvedBy: o.approvedBy ?? f.managerId,
    shiftId,
    lines: settled.lines,
    payments: [payment],
    ...(o.previousHash ? { previousHash: o.previousHash } : {}),
  });
  return { orderId: order.id, orderVersion: order.version + 1, invoice, payments: [payment] };
}

export async function closeShiftRow(ctx: TestCtx, shiftId: string) {
  await ctx.db
    .update(shifts)
    .set({
      status: 'closed',
      closedAt: new Date(),
    })
    .where(eq(shifts.id, shiftId));
}
