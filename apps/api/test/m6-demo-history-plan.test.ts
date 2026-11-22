import {
  DEFAULT_PIH,
  DISCOUNT_REASON_PRESETS,
  assertBalancedEntry,
  buildJournalEntry,
  businessDateOf,
  computeInvoiceHash,
  formatInvoiceNumber,
  isDemoHistoryDeviceCode,
  orderAggregateIssues,
  parseQrTlv,
  syncOpSchema,
  type InvoiceDto,
  type ItemDto,
  type ItemModifierGroupDto,
  type JournalEntryDraft,
  type ModifierGroupWithModifiers,
  type OrderLineWithModifiers,
  type PaymentDto,
  type PostingEventInput,
  type SyncOp,
  type SyncOpOf,
} from '@diyaf/shared';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEMO_HISTORY_DAYS,
  DEMO_HISTORY_DEVICE_CODE,
  buildDemoHistory,
  type DemoHistoryInput,
  type DemoHistoryPlan,
} from '../src/seed/demo-history-plan';

/*
 * M6.3b X5 planner (pure, no DB). The end-to-end apply through the push handlers is backend-dev's
 * m6-demo-history.test.ts; this file proves the plan itself: every op is valid, the H01 chain
 * verifies, the mix matches §15.6 and every history day posts balanced journal entries.
 */

/** Deterministic UUIDv7-shaped ids (version 7, variant 10xx) that sort in creation order. */
function counterIds(prefix = 0x0193) {
  let n = 0;
  return () => {
    n += 1;
    const hex = n.toString(16).padStart(12, '0');
    return `${prefix.toString(16).padStart(8, '0')}-0000-7000-8000-${hex}`;
  };
}
const uid = (n: number) => `01935f00-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

const BRANCH = uid(1);
const DEVICE = uid(2);
const MANAGER = uid(3);
const CASHIERS = [uid(4), uid(5)];

/** A catalog shaped like the demo menu: required single groups with defaults, multi extras. */
function demoCatalog() {
  let k = 100;
  const mod = (
    groupId: string,
    nameAr: string,
    priceDelta = 0,
    isDefault = false,
    sortOrder = 0,
  ) => ({
    id: uid(k++),
    groupId,
    nameAr,
    nameEn: `${nameAr}-en`,
    priceDelta,
    isDefault,
    isActive: true,
    sortOrder,
    version: 1,
  });
  const group = (
    nameAr: string,
    selection: 'single' | 'multi',
    minSelect: number,
    maxSelect: number,
    mods: Array<[string, number, boolean?]>,
  ): ModifierGroupWithModifiers => {
    const id = uid(k++);
    return {
      id,
      nameAr,
      nameEn: `${nameAr}-en`,
      selection,
      minSelect,
      maxSelect,
      sortOrder: 0,
      version: 1,
      modifiers: mods.map(([n, d, def], i) => mod(id, n, d, def ?? false, i)),
    };
  };
  const portion = group('الحصة', 'single', 1, 1, [
    ['ربع', 0, true],
    ['نص', 1800],
    ['حبة', 4200],
  ]);
  const rice = group('نوع الرز', 'single', 1, 1, [
    ['كبسة', 0, true],
    ['مندي', 0],
    ['بخاري', 0],
  ]);
  const extras = group('الإضافات', 'multi', 0, 5, [
    ['رز إضافي', 800],
    ['صلصة دقوس', 200],
    ['خبز إضافي', 100],
    ['سلطة جانبية', 500],
  ]);
  const size = group('حجم المشروب', 'single', 1, 1, [
    ['صغير', 0, true],
    ['وسط', 300],
    ['كبير', 600],
  ]);
  const sugar = group('السكر', 'single', 1, 1, [
    ['سادة', 0],
    ['سكر وسط', 0, true],
  ]);
  const item = (nameAr: string, price: number, sortOrder: number): ItemDto => ({
    id: uid(k++),
    categoryId: uid(99),
    nameAr,
    nameEn: `${nameAr}-en`,
    descriptionAr: null,
    descriptionEn: null,
    price,
    vatRateBp: 1500,
    imageUrl: null,
    stationId: price >= 2500 ? uid(98) : uid(97),
    sku: null,
    sortOrder,
    isActive: true,
    version: 1,
  });
  const items = [
    item('كبسة دجاج', 3500, 1),
    item('مندي لحم', 7900, 2),
    item('مشويات مشكلة', 6800, 3),
    item('سلطة عربية', 1400, 4),
    item('حمص', 1200, 5),
    item('عصير برتقال', 1500, 6),
    item('شاي', 500, 7),
    item('ماء', 200, 8),
  ];
  const links: ItemModifierGroupDto[] = [];
  const link = (it: ItemDto, groups: ModifierGroupWithModifiers[]) =>
    groups.forEach((g, i) =>
      links.push({ id: uid(k++), itemId: it.id, groupId: g.id, sortOrder: i, version: 1 }),
    );
  link(items[0]!, [portion, rice, extras]);
  link(items[1]!, [portion, extras]);
  link(items[5]!, [size]);
  link(items[6]!, [sugar]);
  return { items, modifierGroups: [portion, rice, extras, size, sugar], itemModifierGroups: links };
}

function input(over: Partial<DemoHistoryInput> = {}): DemoHistoryInput {
  return {
    today: '2026-11-20',
    timeZone: 'Asia/Riyadh',
    tenant: {
      id: uid(10),
      nameAr: 'مطعم ضياف للمأكولات الشعبية',
      vatNumber: '300000000000003',
      discountApprovalBp: 1000,
    },
    branch: { id: BRANCH },
    device: { id: DEVICE, code: DEMO_HISTORY_DEVICE_CODE },
    cashierIds: CASHIERS,
    managerId: MANAGER,
    ...demoCatalog(),
    tables: [1, 2, 3, 4, 5, 6].map((i) => ({ id: uid(200 + i), name: `T${i}` })),
    newId: counterIds(),
    ...over,
  };
}

type SettleOp = SyncOpOf<'settle'>;
type RefundOp = SyncOpOf<'refund'>;
const settles = (ops: SyncOp[]) => ops.filter((o): o is SettleOp => o.action === 'settle');
const refunds = (ops: SyncOp[]) => ops.filter((o): o is RefundOp => o.action === 'refund');
const allOps = (p: DemoHistoryPlan) => p.days.flatMap((d) => d.ops);

/** Every fiscal document in apply (= counter) order, with what its hash covers. */
function documents(plan: DemoHistoryPlan) {
  const linesByOrder = new Map<string, OrderLineWithModifiers[]>();
  const docs: { invoice: InvoiceDto; lines: OrderLineWithModifiers[]; payments: PaymentDto[] }[] =
    [];
  for (const op of allOps(plan)) {
    if (op.action === 'settle') {
      linesByOrder.set(op.payload.order.id, op.payload.lines);
      docs.push({
        invoice: op.payload.invoice,
        lines: op.payload.lines,
        payments: op.payload.payments,
      });
    } else if (op.action === 'refund') {
      docs.push({
        invoice: op.payload.invoice,
        lines: linesByOrder.get(op.payload.orderId) ?? [],
        payments: op.payload.payments,
      });
    }
  }
  return docs;
}

/** The journal entries the server would post for one history day (postEvent → shared builder). */
function dayEntries(ops: SyncOp[]): JournalEntryDraft[] {
  const out: JournalEntryDraft[] = [];
  const push = (e: PostingEventInput) => {
    const d = buildJournalEntry(e);
    if (d) out.push(d);
  };
  let open: SyncOpOf<'open'>['payload'] | undefined;
  for (const op of ops) {
    switch (op.action) {
      case 'open':
        open = op.payload;
        push({
          sourceType: 'shift_open',
          shift: {
            id: op.payload.id,
            branchId: BRANCH,
            businessDate: op.payload.businessDate,
            deviceCode: 'H01',
            openingFloat: op.payload.openingFloat,
            countedCash: null,
            variance: null,
          },
        });
        break;
      case 'settle':
        push({
          sourceType: 'sale',
          invoice: {
            ...op.payload.invoice,
            lines: op.payload.lines,
            payments: op.payload.payments,
          },
        });
        break;
      case 'refund':
        push({
          sourceType: 'refund',
          creditNote: { ...op.payload.invoice, payments: op.payload.payments },
        });
        break;
      case 'create':
        push({
          sourceType: op.payload.type === 'in' ? 'cash_in' : 'cash_out',
          cashMovement: { ...op.payload, branchId: BRANCH },
        });
        break;
      case 'close': {
        const shift = {
          id: op.payload.id,
          branchId: BRANCH,
          businessDate: open?.businessDate ?? '',
          deviceCode: 'H01',
          openingFloat: open?.openingFloat ?? 0,
          countedCash: op.payload.countedCash,
          variance: op.payload.variance,
        };
        push({ sourceType: 'shift_close', shift });
        push({ sourceType: 'shift_variance', shift });
        break;
      }
      default:
        throw new Error(`unexpected op ${op.action}`);
    }
  }
  return out;
}

const plan = buildDemoHistory(input());

describe('buildDemoHistory: shape and validity', () => {
  it('21 days before today (today itself empty), each shift.open … shift.close', () => {
    expect(DEMO_HISTORY_DAYS).toBe(21);
    expect(isDemoHistoryDeviceCode(DEMO_HISTORY_DEVICE_CODE)).toBe(true);
    expect(plan.days).toHaveLength(21);
    expect(plan.days[0]?.businessDate).toBe('2026-10-30');
    expect(plan.days[20]?.businessDate).toBe('2026-11-19');
    for (const day of plan.days) {
      expect(day.ops[0]?.action).toBe('open');
      expect(day.ops.at(-1)?.action).toBe('close');
      expect(day.ops.filter((o) => o.action === 'open' || o.action === 'close')).toHaveLength(2);
    }
  });

  it('every op parses with syncOpSchema (the server step 2) and has a unique opId', () => {
    const ops = allOps(plan);
    for (const op of ops) {
      const r = syncOpSchema.safeParse(op);
      if (!r.success) throw new Error(`${op.action}: ${JSON.stringify(r.error.issues[0])}`);
    }
    expect(new Set(ops.map((o) => o.opId)).size).toBe(ops.length);
  });

  it('ops are in time order inside each day; open at ~11:00 and close at 23:30 Riyadh', () => {
    for (const day of plan.days) {
      const ts = day.ops.map((o) => Date.parse(o.clientTs));
      expect([...ts].sort((a, b) => a - b)).toEqual(ts);
      const open = day.ops[0] as SyncOpOf<'open'>;
      expect(businessDateOf(open.payload.openedAt)).toBe(day.businessDate);
      expect(open.payload.openedAt.slice(11, 13)).toBe('08'); // 11:0x Riyadh = 08:0x UTC
      expect(open.payload.openingFloat).toBe(50_000);
      const close = day.ops.at(-1) as SyncOpOf<'close'>;
      expect(close.payload.closedAt.slice(11, 16)).toBe('20:30'); // 23:30 Riyadh
      expect(close.payload.version).toBe(2);
    }
  });

  it('every order passes the server recompute (orderAggregateIssues = [], no TOTALS_MISMATCH)', () => {
    for (const op of settles(allOps(plan))) {
      expect(orderAggregateIssues({ order: op.payload.order, lines: op.payload.lines })).toEqual(
        [],
      );
    }
  });

  it('is deterministic and never reads the clock', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    const a = buildDemoHistory(input());
    vi.setSystemTime(new Date('2020-06-15T12:00:00Z'));
    const b = buildDemoHistory(input());
    expect(b).toEqual(a);
    expect(a).toEqual(plan);
  });

  it('a calendar date gets the same sales whatever `today` is (per-date seed)', () => {
    const later = buildDemoHistory(input({ today: '2026-11-21' }));
    const total = (p: DemoHistoryPlan, date: string) =>
      settles(p.days.find((d) => d.businessDate === date)?.ops ?? []).map(
        (o) => o.payload.order.total,
      );
    expect(total(later, '2026-11-10')).toEqual(total(plan, '2026-11-10'));
  });

  it('M13: the H01 output is byte-identical to M6 (pinned SHA-256 of the whole plan)', () => {
    // Pinned on the M6 planner before the M13 params (days, prngSeed, volumeBp) existed. Omitting
    // them must keep Riyadh's history exactly as before; a change here is a seed data change.
    const digest = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
    expect(digest).toBe('b6884a26dbcd3359bdabe3b09d24750e2d433049cb3c030828aecb9181a86447');
  });

  it('is fast (≪ the 15 s seed budget)', () => {
    const t0 = performance.now();
    buildDemoHistory(input());
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('rejects an unusable input', () => {
    expect(() =>
      buildDemoHistory(input({ tenant: { ...input().tenant, vatNumber: null } })),
    ).toThrow(/VAT/);
    expect(() => buildDemoHistory(input({ cashierIds: [] }))).toThrow(/cashier/);
    expect(() => buildDemoHistory(input({ today: '2026-02-30' }))).toThrow(RangeError);
  });
});

describe('buildDemoHistory: the H01 ZATCA chain', () => {
  const docs = documents(plan);

  it('counters 1..N, numbers H01-000001…, first PIH = base64(SHA-256("0")), each PIH = previous hash', () => {
    expect(docs.length).toBeGreaterThan(400);
    let prev = DEFAULT_PIH;
    docs.forEach(({ invoice }, i) => {
      expect(invoice.counter).toBe(i + 1);
      expect(invoice.invoiceNumber).toBe(formatInvoiceNumber('H01', i + 1));
      expect(invoice.deviceId).toBe(DEVICE);
      expect(invoice.previousHash).toBe(prev);
      expect(invoice.hashScheme).toBe('json-v1');
      prev = invoice.hash;
    });
    expect(docs[0]?.invoice.invoiceNumber).toBe('H01-000001');
    expect(plan.lastCounter).toBe(docs.length);
    expect(plan.lastHash).toBe(prev);
  });

  it('every hash recomputes from the payload (the server #82 check: no HASH_MISMATCH)', () => {
    for (const d of docs) {
      expect(computeInvoiceHash({ invoice: d.invoice, lines: d.lines, payments: d.payments })).toBe(
        d.invoice.hash,
      );
    }
  });

  it('issue times rise with the counter; QR carries the Arabic seller name (multi-byte TLV)', () => {
    for (let i = 1; i < docs.length; i++) {
      expect(Date.parse(docs[i]!.invoice.issuedAt)).toBeGreaterThanOrEqual(
        Date.parse(docs[i - 1]!.invoice.issuedAt),
      );
    }
    const first = docs[0]!.invoice;
    const qr = parseQrTlv(first.qrBase64);
    expect(qr.sellerName).toBe('مطعم ضياف للمأكولات الشعبية');
    expect(qr.timestamp).toBe(first.issuedAt.replace(/\.\d{3}Z$/, 'Z'));
    expect(qr.total).toBe((first.total / 100).toFixed(2));
  });

  it('credit notes reference their sale, mirror its totals and payments, in the same shift', () => {
    const byId = new Map(docs.map((d) => [d.invoice.id, d]));
    const cns = docs.filter((d) => d.invoice.type === 'credit_note');
    expect(cns.length).toBe(7); // days 2, 5, 8, …, 20
    for (const cn of cns) {
      const orig = byId.get(cn.invoice.originalInvoiceId ?? '');
      expect(orig?.invoice.type).toBe('simplified');
      expect(cn.invoice.counter).toBeGreaterThan(orig!.invoice.counter);
      for (const k of ['grossTotal', 'discountTotal', 'total', 'vatTotal', 'netTotal'] as const)
        expect(cn.invoice[k]).toBe(orig!.invoice[k]);
      expect(cn.invoice.shiftId).toBe(orig!.invoice.shiftId);
      expect(cn.invoice.approvedBy).toBe(MANAGER);
      const key = (p: PaymentDto) => `${p.method}:${p.amount}`;
      expect(cn.payments.map(key).sort()).toEqual(orig!.payments.map(key).sort());
    }
  });
});

describe('buildDemoHistory: the §15.6 mix', () => {
  const sales = settles(allOps(plan));

  it('22–30 orders on weekdays, 32–40 on Thu/Fri; ticket numbers 1..n per shift', () => {
    for (const day of plan.days) {
      const s = settles(day.ops);
      const wd = new Date(`${day.businessDate}T00:00:00Z`).getUTCDay();
      if (wd === 4 || wd === 5) expect(s.length).toBeGreaterThanOrEqual(32);
      else expect(s.length).toBeLessThanOrEqual(30);
      expect(s.length).toBeGreaterThanOrEqual(22);
      expect(s.length).toBeLessThanOrEqual(40);
      expect(s.map((o) => o.payload.order.ticketNo).sort((a, b) => a - b)).toEqual(
        s.map((_, i) => i + 1),
      );
    }
  });

  it('order types ≈ 45/40/15; dine-in has a table, delivery a Saudi mobile', () => {
    const share = (t: string) =>
      sales.filter((o) => o.payload.order.type === t).length / sales.length;
    expect(share('dine_in')).toBeGreaterThan(0.35);
    expect(share('dine_in')).toBeLessThan(0.55);
    expect(share('takeaway')).toBeGreaterThan(0.3);
    expect(share('delivery')).toBeGreaterThan(0.08);
    expect(share('delivery')).toBeLessThan(0.22);
  });

  it('payments ≈ 60 % card, 30 % cash with change, some split; Σ payments = total', () => {
    const methods = sales.map((o) =>
      o.payload.payments
        .map((p) => p.method)
        .sort()
        .join('+'),
    );
    const share = (m: string) => methods.filter((x) => x === m).length / methods.length;
    expect(share('card')).toBeGreaterThan(0.5);
    expect(share('cash')).toBeGreaterThan(0.2);
    expect(share('card+cash')).toBeGreaterThan(0.03);
    const cash = sales.flatMap((o) => o.payload.payments).filter((p) => p.method === 'cash');
    expect(cash.some((p) => (p.changeGiven ?? 0) > 0)).toBe(true);
    for (const p of cash) expect(p.tendered).toBe(p.amount + (p.changeGiven ?? 0));
    for (const o of sales)
      expect(o.payload.payments.reduce((s, p) => s + p.amount, 0)).toBe(o.payload.order.total);
  });

  it('≈ 8 % 10 % discounts with a preset reason, at the threshold so no approval', () => {
    const disc = sales.filter((o) => o.payload.order.discountTotal > 0);
    expect(disc.length / sales.length).toBeGreaterThan(0.03);
    expect(disc.length / sales.length).toBeLessThan(0.14);
    const presets = new Set<string>(DISCOUNT_REASON_PRESETS.map((p) => p.ar));
    for (const o of disc) {
      expect(o.payload.order.discountValue).toBe(1000);
      expect(presets.has(o.payload.order.discountReason ?? '')).toBe(true);
      expect(o.payload.order.discountApprovedBy).toBeNull();
    }
  });

  it('a stricter tenant threshold gets the manager as approver', () => {
    const strict = buildDemoHistory(
      input({ tenant: { ...input().tenant, discountApprovalBp: 500 } }),
    );
    const disc = settles(allOps(strict)).filter((o) => o.payload.order.discountTotal > 0);
    expect(disc.length).toBeGreaterThan(0);
    for (const o of disc) expect(o.payload.order.discountApprovedBy).toBe(MANAGER);
  });

  it('cash-outs (manager, ≤ drawer), cash-ins, and two approved variances (−5.00, +2.50)', () => {
    const moves = allOps(plan).filter((o): o is SyncOpOf<'create'> => o.action === 'create');
    expect(moves.filter((m) => m.payload.type === 'out')).toHaveLength(5);
    expect(moves.filter((m) => m.payload.type === 'in')).toHaveLength(3);
    for (const m of moves)
      expect(m.payload.approvedBy).toBe(m.payload.type === 'out' ? MANAGER : null);
    const closes = allOps(plan).filter((o): o is SyncOpOf<'close'> => o.action === 'close');
    expect(closes.filter((c) => c.payload.variance !== 0).map((c) => c.payload.variance)).toEqual([
      -500, 250,
    ]);
    for (const c of closes) {
      expect(c.payload.closeApprovedBy).toBe(c.payload.variance !== 0 ? MANAGER : null);
      expect(c.payload.zSummary.cash.expected).toBe(c.payload.expectedCash);
      expect(c.payload.countedCash).toBeGreaterThan(0);
    }
  });

  it('Z: sales count/total equal the day’s invoices, refunds the credit notes', () => {
    for (const day of plan.days) {
      const z = (day.ops.at(-1) as SyncOpOf<'close'>).payload.zSummary;
      const s = settles(day.ops);
      const r = refunds(day.ops);
      expect(z.sales.count).toBe(s.length);
      expect(z.sales.total).toBe(s.reduce((a, o) => a + o.payload.invoice.total, 0));
      expect(z.refunds.count).toBe(r.length);
      expect(z.orders.active).toBe(0);
      expect(z.documents.count).toBe(s.length + r.length);
    }
  });

  it('kitchen stamps: every line, preparing < ready < served, before payment (dine-in) and close', () => {
    for (const day of plan.days) {
      const s = settles(day.ops);
      const lineIds = s.flatMap((o) => o.payload.lines.map((l) => l.id));
      expect(day.kitchen.map((k) => k.lineId).sort()).toEqual([...lineIds].sort());
      const closeMs = Date.parse(day.ops.at(-1)!.clientTs);
      const orderOf = new Map(
        s.flatMap((o) => o.payload.lines.map((l) => [l.id, o.payload] as const)),
      );
      for (const k of day.kitchen) {
        const o = orderOf.get(k.lineId)!;
        const [p, r, sv] = [k.preparingAt, k.readyAt, k.servedAt].map(Date.parse) as [
          number,
          number,
          number,
        ];
        expect(Date.parse(o.order.sentAt!)).toBeLessThan(p);
        expect(p).toBeLessThan(r);
        expect(r).toBeLessThan(sv);
        expect(sv).toBeLessThan(closeMs);
        if (o.order.type === 'dine_in') expect(sv).toBeLessThan(Date.parse(o.order.paidAt!));
      }
    }
  });
});

describe('buildDemoHistory: optional userNames', () => {
  it('Z reports carry the given names; without them names are — and nothing else differs', () => {
    const userNames = new Map([
      [CASHIERS[0]!, { nameAr: 'سارة', nameEn: 'Sara' }],
      [CASHIERS[1]!, { nameAr: 'فهد', nameEn: 'Fahad' }],
      [MANAGER, { nameAr: 'خالد', nameEn: 'Khalid' }],
    ]);
    const named = buildDemoHistory(input({ userNames }));
    const zOf = (p: DemoHistoryPlan, i: number) =>
      (p.days[i]!.ops.at(-1) as SyncOpOf<'close'>).payload.zSummary;
    const z = zOf(named, 5); // variance day: has an approver and a cash-out
    // day 5: morning = cashierIds[5 % 2] (Fahad) opens, evening = cashierIds[0] (Sara) closes
    expect(z.openedBy.nameAr).toBe('فهد');
    expect(z.closedBy?.nameEn).toBe('Sara');
    expect(z.closeApprovedBy?.nameAr).toBe('خالد');
    expect(z.cashMovements[0]?.approvedBy?.nameEn).toBe('Khalid');
    expect(z.byCashier.every((c) => c.user.nameAr !== '—')).toBe(true);
    expect(zOf(plan, 5).openedBy.nameAr).toBe('—');
    // Only the names differ: same ops, amounts and chain head.
    expect(named.lastHash).toBe(plan.lastHash);
    const strip = (p: DemoHistoryPlan) =>
      JSON.stringify(p).replace(/"name(Ar|En)":"[^"]*"/g, '"name$1":"?"');
    expect(strip(named)).toBe(strip(plan));
    expect(syncOpSchema.safeParse(named.days[5]!.ops.at(-1)).success).toBe(true);
  });
});

describe('buildDemoHistory: posting (shared buildJournalEntry, as postEvent does)', () => {
  it('every entry of every history day balances (Σ debit = Σ credit)', () => {
    let entries = 0;
    for (const day of plan.days) {
      for (const e of dayEntries(day.ops)) {
        assertBalancedEntry(e);
        const dr = e.lines.reduce((s, l) => s + l.debit, 0);
        const cr = e.lines.reduce((s, l) => s + l.credit, 0);
        expect(dr).toBe(cr);
        expect(dr).toBe(e.total);
        entries += 1;
      }
    }
    expect(entries).toBeGreaterThan(500);
  });

  it('a worked day: the drawer (cash_on_hand) nets to 0 after the close, VAT output = Σ invoice VAT', () => {
    // Day 5 has a cash-out and the −5.00 variance; day 2 has a refund.
    for (const i of [2, 5, 13]) {
      const day = plan.days[i]!;
      const entries = dayEntries(day.ops);
      const net = (key: string) =>
        entries
          .flatMap((e) => e.lines)
          .filter((l) => 'key' in l.account && l.account.key === key)
          .reduce((s, l) => s + l.debit - l.credit, 0);
      expect(net('cash_on_hand')).toBe(0);
      const vat =
        settles(day.ops).reduce((s, o) => s + o.payload.invoice.vatTotal, 0) -
        refunds(day.ops).reduce((s, o) => s + o.payload.invoice.vatTotal, 0);
      expect(-net('vat_output')).toBe(vat);
      const dr = entries.flatMap((e) => e.lines).reduce((s, l) => s + l.debit, 0);
      const cr = entries.flatMap((e) => e.lines).reduce((s, l) => s + l.credit, 0);
      expect(dr).toBe(cr);
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
});
