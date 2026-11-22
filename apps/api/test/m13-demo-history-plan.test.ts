import {
  DEFAULT_PIH,
  assertBalancedEntry,
  buildJournalEntry,
  computeInvoiceHash,
  formatHalalas,
  formatInvoiceNumber,
  isDemoHistoryDeviceCode,
  orderAggregateIssues,
  parseQrTlv,
  splitVatInclusive,
  syncOpSchema,
  type InvoiceDto,
  type ItemDto,
  type ItemModifierGroupDto,
  type JournalEntryDraft,
  type ModifierGroupWithModifiers,
  type OrderLineWithModifiers,
  type PaymentDto,
  type SyncOp,
  type SyncOpOf,
} from '@diyaf/shared';
import { describe, expect, it } from 'vitest';
import {
  DEMO_BRANCH2_HISTORY_DAYS,
  DEMO_BRANCH2_HISTORY_SEED,
  DEMO_BRANCH2_VOLUME_BP,
  DEMO_HISTORY_BRANCH2_DEVICE_CODE,
  DEMO_HISTORY_DAYS,
  DEMO_HISTORY_DEVICE_CODE,
  DEMO_HISTORY_SEED,
  buildDemoHistory,
  scaleVolume,
  type DemoHistoryInput,
  type DemoHistoryPlan,
} from '../src/seed/demo-history-plan';

/*
 * M13.2 (ARCHITECTURE §19.8, #151): the planner's optional params for the second demo branch
 * (Jeddah, device H02, 14 days, own PRNG seed, 70 % volume). The byte-identical H01 pin lives in
 * m6-demo-history-plan.test.ts (same inputs as M6); this file proves the params themselves.
 */

function counterIds(prefix = 0x0193) {
  let n = 0;
  return () => {
    n += 1;
    return `${prefix.toString(16).padStart(8, '0')}-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
  };
}
const uid = (n: number) => `01935f00-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

const RIYADH = uid(1);
const JEDDAH = uid(2);
const H01 = uid(3);
const H02 = uid(4);
const FAHAD = uid(5);
const MAJED = uid(6);
const RIYADH_CASHIERS = [uid(7), uid(8)];
const JEDDAH_CASHIERS = [uid(9), uid(10)];
const SELLER = 'مطعم ضياف للمأكولات الشعبية';
const VAT_NO = '300000000000003';

/** A compact demo-like menu: a required single group with priced options, a multi extras group. */
function catalog() {
  let k = 100;
  const group = (
    selection: 'single' | 'multi',
    minSelect: number,
    maxSelect: number,
    mods: Array<[number, boolean]>,
  ): ModifierGroupWithModifiers => {
    const id = uid(k++);
    return {
      id,
      nameAr: `مجموعة ${id.slice(-3)}`,
      nameEn: `group ${id.slice(-3)}`,
      selection,
      minSelect,
      maxSelect,
      sortOrder: 0,
      version: 1,
      modifiers: mods.map(([priceDelta, isDefault], i) => ({
        id: uid(k++),
        groupId: id,
        nameAr: `خيار ${i}`,
        nameEn: `option ${i}`,
        priceDelta,
        isDefault,
        isActive: true,
        sortOrder: i,
        version: 1,
      })),
    };
  };
  const portion = group('single', 1, 1, [
    [0, true],
    [1800, false],
    [4200, false],
  ]);
  const extras = group('multi', 0, 3, [
    [800, false],
    [200, false],
    [100, false],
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
    stationId: uid(98),
    sku: null,
    sortOrder,
    isActive: true,
    version: 1,
  });
  const items = [
    item('كبسة دجاج', 3500, 1),
    item('مندي لحم', 7900, 2),
    item('سلطة', 1400, 3),
    item('شاي', 500, 4),
    item('ماء', 200, 5),
  ];
  const links: ItemModifierGroupDto[] = [
    { id: uid(k++), itemId: items[0]!.id, groupId: portion.id, sortOrder: 0, version: 1 },
    { id: uid(k++), itemId: items[0]!.id, groupId: extras.id, sortOrder: 1, version: 1 },
    { id: uid(k++), itemId: items[1]!.id, groupId: extras.id, sortOrder: 0, version: 1 },
  ];
  return { items, modifierGroups: [portion, extras], itemModifierGroups: links };
}

const tenant = { id: uid(20), nameAr: SELLER, vatNumber: VAT_NO, discountApprovalBp: 1000 };

/** Riyadh (H01) with the M6 defaults (no M13 params). */
function riyadh(over: Partial<DemoHistoryInput> = {}): DemoHistoryInput {
  return {
    today: '2026-11-22',
    timeZone: 'Asia/Riyadh',
    tenant,
    branch: { id: RIYADH },
    device: { id: H01, code: DEMO_HISTORY_DEVICE_CODE },
    cashierIds: RIYADH_CASHIERS,
    managerId: FAHAD,
    ...catalog(),
    tables: [1, 2, 3].map((i) => ({ id: uid(200 + i), name: `T${i}` })),
    newId: counterIds(),
    ...over,
  };
}

/** Jeddah (H02) exactly as the seed calls it (§19.8). */
function jeddah(over: Partial<DemoHistoryInput> = {}): DemoHistoryInput {
  return riyadh({
    branch: { id: JEDDAH },
    device: { id: H02, code: DEMO_HISTORY_BRANCH2_DEVICE_CODE },
    days: DEMO_BRANCH2_HISTORY_DAYS,
    prngSeed: DEMO_BRANCH2_HISTORY_SEED,
    volumeBp: DEMO_BRANCH2_VOLUME_BP,
    cashierIds: JEDDAH_CASHIERS,
    managerId: MAJED,
    tables: [1, 2, 3, 4].map((i) => ({ id: uid(300 + i), name: `J${i}` })),
    newId: counterIds(0x0194),
    ...over,
  });
}

type SettleOp = SyncOpOf<'settle'>;
const allOps = (p: DemoHistoryPlan) => p.days.flatMap((d) => d.ops);
const settles = (ops: SyncOp[]) => ops.filter((o): o is SettleOp => o.action === 'settle');
const salesPerDay = (p: DemoHistoryPlan) =>
  new Map(p.days.map((d) => [d.businessDate, settles(d.ops).length]));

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

const plan = buildDemoHistory(jeddah());

describe('M13 constants (§19.8)', () => {
  it('H02, 14 days, own seed, 70 %', () => {
    expect(DEMO_HISTORY_BRANCH2_DEVICE_CODE).toBe('H02');
    expect(isDemoHistoryDeviceCode(DEMO_HISTORY_BRANCH2_DEVICE_CODE)).toBe(true);
    expect(DEMO_BRANCH2_HISTORY_DAYS).toBe(14);
    expect(DEMO_BRANCH2_HISTORY_SEED).not.toBe(DEMO_HISTORY_SEED);
    expect(DEMO_BRANCH2_VOLUME_BP).toBe(7000);
  });
});

describe('buildDemoHistory M13 params: defaults', () => {
  it('omitted params = explicit defaults (days 21, DEMO_HISTORY_SEED, 10000 bp), deep-equal', () => {
    const omitted = buildDemoHistory(riyadh());
    const explicit = buildDemoHistory(
      riyadh({ days: DEMO_HISTORY_DAYS, prngSeed: DEMO_HISTORY_SEED, volumeBp: 10_000 }),
    );
    expect(JSON.stringify(explicit)).toBe(JSON.stringify(omitted));
    expect(omitted.days).toHaveLength(21);
  });
});

describe('buildDemoHistory M13 params: days', () => {
  it('days: 14 → today − 14 … today − 1, each shift.open … shift.close', () => {
    expect(plan.days).toHaveLength(14);
    expect(plan.days[0]?.businessDate).toBe('2026-11-08');
    expect(plan.days[13]?.businessDate).toBe('2026-11-21');
    for (const day of plan.days) {
      expect(day.ops[0]?.action).toBe('open');
      expect(day.ops.at(-1)?.action).toBe('close');
    }
  });

  it('days: 1 → only yesterday; invalid days are rejected', () => {
    const one = buildDemoHistory(riyadh({ days: 1 }));
    expect(one.days.map((d) => d.businessDate)).toEqual(['2026-11-21']);
    for (const days of [0, -1, 1.5, 367, Number.NaN])
      expect(() => buildDemoHistory(riyadh({ days }))).toThrow(RangeError);
  });

  it('the weekly patterns follow the day index: refunds on 2, 5, 8, 11; variances on 5 and 13', () => {
    const refundDays = plan.days.flatMap((d, i) =>
      d.ops.some((o) => o.action === 'refund') ? [i] : [],
    );
    expect(refundDays).toEqual([2, 5, 8, 11]);
    const variances = plan.days.map((d) => (d.ops.at(-1) as SyncOpOf<'close'>).payload.variance);
    expect(variances[5]).toBe(-500);
    expect(variances[13]).toBe(250);
    expect(variances.filter((v) => v !== 0)).toHaveLength(2);
    for (const d of plan.days) {
      const close = d.ops.at(-1) as SyncOpOf<'close'>;
      expect(close.payload.closeApprovedBy).toBe(close.payload.variance === 0 ? null : MAJED);
    }
  });
});

describe('buildDemoHistory M13 params: device H02 and its own chain', () => {
  const docs = documents(plan);

  it('H02-000001…, counters 1..N, first PIH = DEFAULT_PIH, each PIH = previous hash, hashes recompute', () => {
    let prev = DEFAULT_PIH;
    docs.forEach(({ invoice, lines, payments }, i) => {
      expect(invoice.counter).toBe(i + 1);
      expect(invoice.invoiceNumber).toBe(formatInvoiceNumber('H02', i + 1));
      expect(invoice.deviceId).toBe(H02);
      expect(invoice.branchId).toBe(JEDDAH);
      expect(invoice.previousHash).toBe(prev);
      expect(computeInvoiceHash({ invoice, lines, payments })).toBe(invoice.hash);
      prev = invoice.hash;
    });
    expect(docs[0]?.invoice.invoiceNumber).toBe('H02-000001');
    expect(plan.lastCounter).toBe(docs.length);
    expect(plan.lastHash).toBe(prev);
  });

  it('every row is in the Jeddah branch on H02; staff are Jeddah staff only', () => {
    const staff = new Set([...JEDDAH_CASHIERS, MAJED]);
    const tables = new Set(jeddah().tables.map((t) => t.id));
    for (const op of allOps(plan)) {
      if (op.action === 'open') expect(staff.has(op.payload.openedBy)).toBe(true);
      if (op.action === 'settle') {
        const { order, payments, invoice } = op.payload;
        expect(order.branchId).toBe(JEDDAH);
        expect(order.deviceId).toBe(H02);
        expect(staff.has(order.createdBy)).toBe(true);
        expect(payments.every((p) => p.branchId === JEDDAH && staff.has(p.receivedBy))).toBe(true);
        expect(invoice.branchId).toBe(JEDDAH);
        if (order.tableId !== null) expect(tables.has(order.tableId)).toBe(true);
      }
      if (op.action === 'refund') expect(op.payload.invoice.approvedBy).toBe(MAJED);
      if (op.action === 'close') expect(staff.has(op.payload.closedBy)).toBe(true);
    }
  });

  it('the QR is tenant-level: tag 1 = tenant legal name, tag 2 = tenant VAT (nothing branch-specific)', () => {
    for (const { invoice } of docs.slice(0, 20)) {
      const qr = parseQrTlv(invoice.qrBase64);
      expect(qr.sellerName).toBe(SELLER);
      expect(qr.vatNumber).toBe(VAT_NO);
      expect(qr.total).toBe((invoice.total / 100).toFixed(2));
      expect(qr.vatTotal).toBe((invoice.vatTotal / 100).toFixed(2));
    }
  });

  it('rejects any other device code', () => {
    for (const code of ['P01', 'H03', 'K01'])
      expect(() =>
        buildDemoHistory(jeddah({ device: { id: H02, code } as DemoHistoryInput['device'] })),
      ).toThrow(/device code/);
  });
});

describe('buildDemoHistory M13 params: volumeBp', () => {
  it('scaleVolume: max(1, round_half_up(count × bp / 10000)), identity at 10000', () => {
    expect(scaleVolume(22, 7000)).toBe(15); // 15.4
    expect(scaleVolume(25, 7000)).toBe(18); // 17.5 → half-up
    expect(scaleVolume(30, 7000)).toBe(21);
    expect(scaleVolume(40, 7000)).toBe(28);
    expect(scaleVolume(5, 5000)).toBe(3); // 2.5 → 3
    expect(scaleVolume(1, 1)).toBe(1); // floor of 1 order
    for (let c = 1; c <= 40; c++) expect(scaleVolume(c, 10_000)).toBe(c);
  });

  it('7000 → each date has round_half_up(70 %) of the full-volume count, i.e. fewer orders', () => {
    const full = salesPerDay(buildDemoHistory(jeddah({ volumeBp: 10_000 })));
    const scaled = salesPerDay(plan);
    let fewer = 0;
    for (const [date, n] of scaled) {
      const f = full.get(date)!;
      expect(n).toBe(scaleVolume(f, 7000));
      expect(n).toBeLessThan(f);
      fewer += 1;
      const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
      const [lo, hi] = wd === 4 || wd === 5 ? [22, 28] : [15, 21]; // 70 % of 32–40 / 22–30
      expect(n).toBeGreaterThanOrEqual(lo);
      expect(n).toBeLessThanOrEqual(hi);
    }
    expect(fewer).toBe(14);
  });

  it('tickets stay 1..n per shift; invalid volumeBp is rejected', () => {
    for (const day of plan.days) {
      const tickets = settles(day.ops)
        .map((o) => o.payload.order.ticketNo)
        .sort((a, b) => a - b);
      expect(tickets).toEqual(tickets.map((_, i) => i + 1));
    }
    for (const volumeBp of [0, -1, 1.5, 100_001])
      expect(() => buildDemoHistory(jeddah({ volumeBp }))).toThrow(RangeError);
  });
});

describe('buildDemoHistory M13 params: prngSeed', () => {
  it('deterministic per seed: same seed → identical plan', () => {
    expect(JSON.stringify(buildDemoHistory(jeddah()))).toBe(JSON.stringify(plan));
  });

  it('another seed → different sales on the same dates (Jeddah ≠ Riyadh)', () => {
    const totals = (p: DemoHistoryPlan, date: string) =>
      settles(p.days.find((d) => d.businessDate === date)?.ops ?? []).map(
        (o) => o.payload.order.total,
      );
    const otherSeed = buildDemoHistory(jeddah({ prngSeed: DEMO_HISTORY_SEED }));
    const date = '2026-11-15';
    expect(totals(otherSeed, date)).not.toEqual(totals(plan, date));
    // A date still gets the same sales whatever `today` is (per-date seed).
    const later = buildDemoHistory(jeddah({ today: '2026-11-25' }));
    expect(totals(later, date)).toEqual(totals(plan, date));
  });

  it('invalid seeds are rejected', () => {
    for (const prngSeed of [-1, 1.5, 2 ** 32])
      expect(() => buildDemoHistory(jeddah({ prngSeed }))).toThrow(RangeError);
  });
});

describe('buildDemoHistory M13: money consistent with the shared math', () => {
  it('every sale: VAT per line = splitVatInclusive(line total) (half-up), totals = Σ lines, Σ payments = total', () => {
    const ops = settles(allOps(plan));
    expect(ops.length).toBeGreaterThan(200);
    for (const op of ops) {
      const { order, lines, payments, invoice } = op.payload;
      expect(syncOpSchema.safeParse(op).success).toBe(true);
      expect(orderAggregateIssues({ order, lines })).toEqual([]);
      for (const l of lines) {
        expect(Number.isInteger(l.total) && Number.isInteger(l.vat)).toBe(true);
        expect(l.total).toBe(l.gross - l.lineDiscount - l.orderDiscountShare);
        const split = splitVatInclusive(l.total, l.vatRateBp);
        expect([l.net, l.vat]).toEqual([split.net, split.vat]);
      }
      const sum = (k: 'gross' | 'net' | 'vat' | 'total') => lines.reduce((s, l) => s + l[k], 0);
      expect(invoice.grossTotal).toBe(sum('gross'));
      expect(invoice.vatTotal).toBe(sum('vat'));
      expect(invoice.netTotal).toBe(sum('net'));
      expect(invoice.total).toBe(sum('total'));
      expect(invoice.total).toBe(invoice.netTotal + invoice.vatTotal);
      expect(invoice.total).toBe(order.total);
      const paid = payments.reduce((s, p) => s + p.amount, 0);
      expect(paid).toBe(invoice.total);
      expect(formatHalalas(invoice.total)).toBe((invoice.total / 100).toFixed(2));
    }
  });

  it('every posted entry balances (sale, refund, cash movement, shift open/close/variance)', () => {
    let n = 0;
    for (const day of plan.days) {
      let open: SyncOpOf<'open'>['payload'] | undefined;
      for (const op of day.ops) {
        const shift = (c: SyncOpOf<'close'>['payload'] | null) => ({
          id: open!.id,
          branchId: JEDDAH,
          businessDate: open!.businessDate,
          deviceCode: 'H02',
          openingFloat: open!.openingFloat,
          countedCash: c?.countedCash ?? null,
          variance: c?.variance ?? null,
        });
        const drafts: Array<JournalEntryDraft | null> = [];
        switch (op.action) {
          case 'open':
            open = op.payload;
            drafts.push(buildJournalEntry({ sourceType: 'shift_open', shift: shift(null) }));
            break;
          case 'settle': {
            const { invoice, lines, payments } = op.payload;
            drafts.push(
              buildJournalEntry({ sourceType: 'sale', invoice: { ...invoice, lines, payments } }),
            );
            break;
          }
          case 'refund': {
            const { invoice, payments } = op.payload;
            drafts.push(
              buildJournalEntry({ sourceType: 'refund', creditNote: { ...invoice, payments } }),
            );
            break;
          }
          case 'create':
            drafts.push(
              buildJournalEntry({
                sourceType: op.payload.type === 'in' ? 'cash_in' : 'cash_out',
                cashMovement: { ...op.payload, branchId: JEDDAH },
              }),
            );
            break;
          case 'close':
            drafts.push(buildJournalEntry({ sourceType: 'shift_close', shift: shift(op.payload) }));
            drafts.push(
              buildJournalEntry({ sourceType: 'shift_variance', shift: shift(op.payload) }),
            );
            break;
          default:
            throw new Error(`unexpected op ${op.action}`);
        }
        for (const e of drafts) {
          if (!e) continue;
          assertBalancedEntry(e);
          const dr = e.lines.reduce((s, l) => s + l.debit, 0);
          const cr = e.lines.reduce((s, l) => s + l.credit, 0);
          expect(dr).toBe(cr);
          n += 1;
        }
      }
    }
    expect(n).toBeGreaterThan(200);
  });
});
