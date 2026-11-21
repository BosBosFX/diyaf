import { describe, expect, it } from 'vitest';
import { IDS, uid } from '../internal/fixtures';
import {
  KDS_LATE_AFTER_MS,
  KDS_READY_CLEAR_MS,
  KDS_WARN_AFTER_MS,
  kdsTicketSchema,
  type KdsLineStatus,
} from '../schemas/kds';
import type { KitchenStatus } from '../constants';
import type { OrderLineWithModifiers } from '../schemas/sales';
import {
  buildKdsTickets,
  deriveKdsTicketStatus,
  isKdsTicketCleared,
  kdsClearAt,
  kdsElapsedLevel,
  kdsTicketMatchesStation,
  orderKitchenSummary,
  type BuildKdsTicketsInput,
  type KdsOrderInput,
} from './tickets';

const GRILL = uid(501);
const DRINKS = uid(502);
const ORDER_ID = uid(100);
const T = (hhmm: string) => `2026-11-19T${hhmm}:00.000Z`;
const ms = (iso: string) => Date.parse(iso);

function kdsOrder(over: Partial<KdsOrderInput> = {}): KdsOrderInput {
  return {
    id: ORDER_ID,
    branchId: IDS.branch,
    deviceId: IDS.device,
    ticketNo: 7,
    type: 'dine_in',
    status: 'open',
    tableId: IDS.table,
    guests: 4,
    customerName: null,
    note: 'بدون بصل',
    paidAt: null,
    ...over,
  };
}

type LineSpec = {
  lineNo: number;
  station?: string | null;
  status?: KitchenStatus;
  sentAt?: string | null;
  preparingAt?: string | null;
  readyAt?: string | null;
  servedAt?: string | null;
  modifiers?: string[];
};

function kline(s: LineSpec): OrderLineWithModifiers {
  const id = uid(200 + s.lineNo);
  const status = s.status ?? 'new';
  return {
    id,
    branchId: IDS.branch,
    orderId: ORDER_ID,
    lineNo: s.lineNo,
    itemId: uid(300 + s.lineNo),
    nameAr: `صنف ${s.lineNo}`,
    nameEn: `Item ${s.lineNo}`,
    stationId: s.station === undefined ? GRILL : s.station,
    qty: 1,
    unitPrice: 1150,
    modifiersUnitTotal: 0,
    gross: 1150,
    discountType: null,
    discountValue: null,
    discountReason: null,
    lineDiscount: 0,
    orderDiscountShare: 0,
    total: 1150,
    vatRateBp: 1500,
    vat: 150,
    net: 1000,
    note: s.lineNo === 1 ? 'well done' : null,
    kitchenStatus: status,
    sentAt: s.sentAt === undefined ? (status === 'pending' ? null : T('15:00')) : s.sentAt,
    preparingAt: s.preparingAt ?? null,
    readyAt: s.readyAt ?? null,
    ...(s.servedAt === undefined ? {} : { servedAt: s.servedAt }),
    createdAt: T('14:59'),
    modifiers: (s.modifiers ?? []).map((name, j) => ({
      id: uid(10_000 + s.lineNo * 100 + j),
      orderLineId: id,
      modifierId: uid(5000 + j),
      groupId: uid(4000),
      nameAr: name,
      nameEn: `${name}-en`,
      priceDelta: 0,
      qty: 1,
    })),
  };
}

function build(lines: OrderLineWithModifiers[], over: Partial<BuildKdsTicketsInput> = {}) {
  return buildKdsTickets({
    order: kdsOrder(),
    lines,
    deviceCode: 'P01',
    tableName: 'T4',
    ...over,
  });
}

describe('buildKdsTickets: grouping by station', () => {
  const lines = [
    kline({ lineNo: 4, station: null }), // no station → its own ticket, shown on every KDS
    kline({ lineNo: 3, station: DRINKS }),
    kline({ lineNo: 2, station: GRILL, modifiers: ['جبنة', 'حار'] }),
    kline({ lineNo: 1, station: GRILL }),
    kline({ lineNo: 5, station: GRILL, status: 'pending' }), // not sent → ignored
  ];
  const tickets = build(lines);

  it('one ticket per station, stationId ascending, null last; every ticket parses', () => {
    expect(tickets.map((t) => t.stationId)).toEqual([GRILL, DRINKS, null]);
    expect(tickets.map((t) => t.id)).toEqual([
      `${ORDER_ID}:${GRILL}`,
      `${ORDER_ID}:${DRINKS}`,
      `${ORDER_ID}:none`,
    ]);
    for (const t of tickets) expect(kdsTicketSchema.parse(t)).toEqual(t);
  });

  it('header fields from the order; label P01-7', () => {
    expect(tickets[0]).toMatchObject({
      orderId: ORDER_ID,
      branchId: IDS.branch,
      deviceId: IDS.device,
      deviceCode: 'P01',
      ticketNo: 7,
      ticketLabel: 'P01-7',
      orderType: 'dine_in',
      orderStatus: 'open',
      tableId: IDS.table,
      tableName: 'T4',
      guests: 4,
      customerName: null,
      orderNote: 'بدون بصل',
      status: 'new',
      sentAt: T('15:00'),
      activeSince: T('15:00'),
      readyAt: null,
      paidAt: null,
      servedAt: null,
      clearAt: null,
    });
  });

  it('lines by lineNo, pending excluded, modifiers mapped to names + qty', () => {
    expect(tickets[0]?.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(tickets[0]?.lines[1]?.modifiers).toEqual([
      { nameAr: 'جبنة', nameEn: 'جبنة-en', qty: 1 },
      { nameAr: 'حار', nameEn: 'حار-en', qty: 1 },
    ]);
    expect(tickets[0]?.lines[0]).toMatchObject({
      id: uid(201),
      itemId: uid(301),
      nameAr: 'صنف 1',
      qty: 1,
      note: 'well done',
      kitchenStatus: 'new',
    });
  });

  it('nothing sent → no tickets', () => {
    expect(build([kline({ lineNo: 1, status: 'pending' })])).toEqual([]);
    expect(build([])).toEqual([]);
  });

  it('removed lines: a station whose only line was removed has no ticket', () => {
    const after = build(lines.filter((l) => l.lineNo !== 3)); // DRINKS line removed on the POS
    expect(after.map((t) => t.stationId)).toEqual([GRILL, null]);
  });

  it('customerName only for takeaway/delivery', () => {
    const sent = [kline({ lineNo: 1 })];
    const take = build(sent, {
      order: kdsOrder({ type: 'takeaway', tableId: null, guests: null, customerName: 'أحمد' }),
      tableName: null,
    });
    expect(take[0]).toMatchObject({ customerName: 'أحمد', tableId: null, guests: null });
    const dine = build(sent, { order: kdsOrder({ customerName: 'ignored' }) });
    expect(dine[0]?.customerName).toBeNull();
  });
});

describe('buildKdsTickets: status, activeSince, readyAt, clearAt', () => {
  it('status = lowest line status', () => {
    const t = build([
      kline({ lineNo: 1, status: 'ready', readyAt: T('15:08') }),
      kline({ lineNo: 2, status: 'preparing', preparingAt: T('15:02') }),
    ]);
    expect(t[0]).toMatchObject({ status: 'preparing', readyAt: null, clearAt: null });
  });

  it('second round restarts activeSince; sentAt stays the first send', () => {
    const t = build([
      kline({ lineNo: 1, status: 'ready', sentAt: T('15:00'), readyAt: T('15:10') }),
      kline({ lineNo: 2, status: 'new', sentAt: T('15:20') }),
    ])[0];
    expect(t).toMatchObject({ status: 'new', sentAt: T('15:00'), activeSince: T('15:20') });
  });

  it('all ready: activeSince = sentAt, readyAt = max, clears 5 min later when unpaid', () => {
    const t = build([
      kline({ lineNo: 1, status: 'ready', sentAt: T('15:00'), readyAt: T('15:12') }),
      kline({ lineNo: 2, status: 'ready', sentAt: T('15:05'), readyAt: T('15:09') }),
    ])[0];
    expect(t).toMatchObject({
      status: 'ready',
      sentAt: T('15:00'),
      activeSince: T('15:00'),
      readyAt: T('15:12'),
      clearAt: T('15:17'),
    });
  });

  it('dine-in paid after ready → clears at paidAt', () => {
    const t = build([kline({ lineNo: 1, status: 'ready', readyAt: T('15:10') })], {
      order: kdsOrder({ status: 'paid', paidAt: T('15:40') }),
    })[0];
    expect(t).toMatchObject({ orderStatus: 'paid', paidAt: T('15:40'), clearAt: T('15:40') });
  });

  it('pay-first takeaway (paid before ready) → readyAt + 5 min', () => {
    const order = kdsOrder({
      type: 'takeaway',
      status: 'paid',
      tableId: null,
      guests: null,
      paidAt: T('14:59'),
    });
    const cooking = build([kline({ lineNo: 1, status: 'preparing' })], {
      order,
      tableName: null,
    })[0];
    expect(cooking?.clearAt).toBeNull(); // paid but not cooked: stays on the board
    const done = build([kline({ lineNo: 1, status: 'ready', readyAt: T('15:10') })], {
      order,
      tableName: null,
    })[0];
    expect(done?.clearAt).toBe(T('15:15'));
  });

  it('instants with mixed precision compare by time and are returned as given', () => {
    const t = build([
      kline({ lineNo: 1, sentAt: '2026-11-19T15:00:00Z' }),
      kline({ lineNo: 2, sentAt: '2026-11-19T14:59:59.900Z' }),
    ])[0];
    expect(t?.sentAt).toBe('2026-11-19T14:59:59.900Z');
    expect(t?.activeSince).toBe('2026-11-19T14:59:59.900Z');
    expect(kdsTicketSchema.parse(t)).toEqual(t);
  });

  it('a ready line missing readyAt falls back to preparingAt/sentAt (no throw)', () => {
    const t = build([
      kline({ lineNo: 1, status: 'ready', sentAt: T('15:00'), preparingAt: T('15:03') }),
    ])[0];
    expect(t).toMatchObject({ readyAt: T('15:03'), clearAt: T('15:08') });
  });
});

describe('deriveKdsTicketStatus', () => {
  it.each<[KdsLineStatus[], KdsLineStatus]>([
    [['ready'], 'ready'],
    [['ready', 'preparing'], 'preparing'],
    [['preparing', 'new', 'ready'], 'new'],
    [['preparing', 'preparing'], 'preparing'],
  ])('%j → %s', (s, want) => expect(deriveKdsTicketStatus(s)).toBe(want));

  it('throws on [] and unknown statuses', () => {
    expect(() => deriveKdsTicketStatus([])).toThrow(RangeError);
    expect(() => deriveKdsTicketStatus(['pending' as KdsLineStatus])).toThrow(RangeError);
  });
});

describe('kdsClearAt', () => {
  it('not ready → null (even when paid)', () => {
    expect(kdsClearAt({ status: 'new', readyAt: null, paidAt: T('15:00') })).toBeNull();
    expect(kdsClearAt({ status: 'preparing', readyAt: null, paidAt: null })).toBeNull();
  });

  it('paid exactly at readyAt counts as paid after ready', () => {
    expect(kdsClearAt({ status: 'ready', readyAt: T('15:10'), paidAt: T('15:10') })).toBe(
      T('15:10'),
    );
  });

  it('paid one ms before ready → readyAt + 5 min', () => {
    expect(
      kdsClearAt({ status: 'ready', readyAt: T('15:10'), paidAt: '2026-11-19T15:09:59.999Z' }),
    ).toBe(new Date(ms(T('15:10')) + KDS_READY_CLEAR_MS).toISOString());
  });

  it('ready without readyAt throws', () => {
    expect(() => kdsClearAt({ status: 'ready', readyAt: null, paidAt: null })).toThrow(RangeError);
  });
});

describe('isKdsTicketCleared', () => {
  it('boundary: cleared from clearAt on (inclusive)', () => {
    const clearAt = T('15:15');
    expect(isKdsTicketCleared({ clearAt }, ms(clearAt) - 1)).toBe(false);
    expect(isKdsTicketCleared({ clearAt }, ms(clearAt))).toBe(true);
    expect(isKdsTicketCleared({ clearAt: null }, ms(clearAt) + 1e9)).toBe(false);
  });
});

describe('kdsTicketMatchesStation', () => {
  it('filter null shows all; filter S shows S and the no-station ticket only', () => {
    expect(kdsTicketMatchesStation({ stationId: GRILL }, null)).toBe(true);
    expect(kdsTicketMatchesStation({ stationId: null }, null)).toBe(true);
    expect(kdsTicketMatchesStation({ stationId: GRILL }, GRILL)).toBe(true);
    expect(kdsTicketMatchesStation({ stationId: null }, GRILL)).toBe(true);
    expect(kdsTicketMatchesStation({ stationId: DRINKS }, GRILL)).toBe(false);
  });

  it('applied to built tickets: a grill KDS sees grill + unassigned items', () => {
    const tickets = build([
      kline({ lineNo: 1, station: GRILL }),
      kline({ lineNo: 2, station: DRINKS }),
      kline({ lineNo: 3, station: null }),
    ]);
    expect(
      tickets.filter((t) => kdsTicketMatchesStation(t, GRILL)).map((t) => t.stationId),
    ).toEqual([GRILL, null]);
    expect(
      tickets.filter((t) => kdsTicketMatchesStation(t, DRINKS)).map((t) => t.stationId),
    ).toEqual([DRINKS, null]);
  });
});

describe('kdsElapsedLevel', () => {
  const since = T('15:00');
  const at = (d: number) => kdsElapsedLevel(since, ms(since) + d);
  it('bands with inclusive upper boundaries', () => {
    expect(at(0)).toBe('ok');
    expect(at(KDS_WARN_AFTER_MS - 1)).toBe('ok');
    expect(at(KDS_WARN_AFTER_MS)).toBe('warn');
    expect(at(KDS_LATE_AFTER_MS - 1)).toBe('warn');
    expect(at(KDS_LATE_AFTER_MS)).toBe('late');
    expect(at(3 * 60 * 60_000)).toBe('late');
  });
  it('future activeSince (clock skew) → ok; invalid instant throws', () => {
    expect(at(-60_000)).toBe('ok');
    expect(() => kdsElapsedLevel('not a date', 0)).toThrow(RangeError);
  });
});

describe('orderKitchenSummary', () => {
  it('no lines or only pending → none', () => {
    expect(orderKitchenSummary([])).toEqual({
      state: 'none',
      sentCount: 0,
      readyCount: 0,
      readyAt: null,
      servedCount: 0,
      servedAt: null,
    });
    expect(orderKitchenSummary([kline({ lineNo: 1, status: 'pending' })])).toEqual({
      state: 'none',
      sentCount: 0,
      readyCount: 0,
      readyAt: null,
      servedCount: 0,
      servedAt: null,
    });
  });

  it('lowest status over sent lines; pending ignored; readyAt only when all ready', () => {
    expect(
      orderKitchenSummary([
        kline({ lineNo: 1, status: 'ready', readyAt: T('15:10') }),
        kline({ lineNo: 2, status: 'preparing' }),
        kline({ lineNo: 3, status: 'pending' }),
      ]),
    ).toEqual({
      state: 'preparing',
      sentCount: 2,
      readyCount: 1,
      readyAt: null,
      servedCount: 0,
      servedAt: null,
    });
  });

  it('all sent lines ready → ready at the latest readyAt (a pending line does not block)', () => {
    expect(
      orderKitchenSummary([
        kline({ lineNo: 1, status: 'ready', readyAt: T('15:10') }),
        kline({ lineNo: 2, status: 'ready', readyAt: T('15:14') }),
        kline({ lineNo: 3, status: 'pending' }),
      ]),
    ).toEqual({
      state: 'ready',
      sentCount: 2,
      readyCount: 2,
      readyAt: T('15:14'),
      servedCount: 0,
      servedAt: null,
    });
  });

  it('ready without any readyAt → readyAt null', () => {
    expect(
      orderKitchenSummary([{ kitchenStatus: 'ready', sentAt: T('15:00'), readyAt: null }]),
    ).toEqual({
      state: 'ready',
      sentCount: 1,
      readyCount: 1,
      readyAt: null,
      servedCount: 0,
      servedAt: null,
    });
  });
});

describe('M6 X2: Served (servedAt timestamp, kitchen_status stays ready)', () => {
  it('kdsClearAt: a served ticket clears at serve time (earlier than readyAt + 5 min)', () => {
    expect(
      kdsClearAt({ status: 'ready', readyAt: T('15:10'), paidAt: null, servedAt: T('15:12') }),
    ).toBe(T('15:12'));
    // paid later than served: served wins
    expect(
      kdsClearAt({
        status: 'ready',
        readyAt: T('15:10'),
        paidAt: T('15:40'),
        servedAt: T('15:11'),
      }),
    ).toBe(T('15:11'));
  });

  it('kdsClearAt: the #87 rule still wins when it is earlier than servedAt', () => {
    // paid at ready time, served later → paidAt
    expect(
      kdsClearAt({
        status: 'ready',
        readyAt: T('15:10'),
        paidAt: T('15:10'),
        servedAt: T('15:13'),
      }),
    ).toBe(T('15:10'));
    // unpaid, served after the 5-minute clear → readyAt + 5 min
    expect(
      kdsClearAt({ status: 'ready', readyAt: T('15:10'), paidAt: null, servedAt: T('15:30') }),
    ).toBe(T('15:15'));
  });

  it('kdsClearAt: servedAt absent/null keeps the pre-M6 result; not ready → null', () => {
    const base = { status: 'ready' as const, readyAt: T('15:10'), paidAt: null };
    expect(kdsClearAt(base)).toBe(T('15:15'));
    expect(kdsClearAt({ ...base, servedAt: null })).toBe(T('15:15'));
    expect(
      kdsClearAt({ status: 'preparing', readyAt: null, paidAt: null, servedAt: T('15:12') }),
    ).toBeNull();
  });

  it('buildKdsTickets: every line served → ticket servedAt = max, clearAt = servedAt', () => {
    const t = build([
      kline({ lineNo: 1, status: 'ready', readyAt: T('15:08'), servedAt: T('15:11') }),
      kline({ lineNo: 2, status: 'ready', readyAt: T('15:09'), servedAt: T('15:12') }),
    ])[0];
    expect(t).toMatchObject({
      status: 'ready',
      readyAt: T('15:09'),
      servedAt: T('15:12'),
      clearAt: T('15:12'),
    });
    expect(t?.lines.map((l) => l.servedAt)).toEqual([T('15:11'), T('15:12')]);
    expect(kdsTicketSchema.parse(t)).toEqual(t);
  });

  it('partly served (per-line bump) → ticket not served, clears by the #87 rule', () => {
    const t = build([
      kline({ lineNo: 1, status: 'ready', readyAt: T('15:08'), servedAt: T('15:11') }),
      kline({ lineNo: 2, status: 'ready', readyAt: T('15:09') }),
    ])[0];
    expect(t).toMatchObject({ servedAt: null, clearAt: T('15:14') });
    expect(t?.lines.map((l) => l.servedAt)).toEqual([T('15:11'), null]);
  });

  it('recall: a served ticket is cleared from serve time on but is still built (recall list)', () => {
    const t = build([
      kline({ lineNo: 1, status: 'ready', readyAt: T('15:08'), servedAt: T('15:11') }),
    ])[0]!;
    expect(isKdsTicketCleared(t, ms(T('15:11')) - 1)).toBe(false);
    expect(isKdsTicketCleared(t, ms(T('15:11')))).toBe(true);
    // Still a valid ticket well after clearing: the server keeps ready tickets ≥ now − 35 min
    // in the snapshot, and clients put cleared ones in the recall list.
    expect(t.lines).toHaveLength(1);
    expect(t.status).toBe('ready');
  });

  it('a second round un-serves the ticket: new lines are not served, status back to new', () => {
    const t = build([
      kline({ lineNo: 1, status: 'ready', readyAt: T('15:08'), servedAt: T('15:11') }),
      kline({ lineNo: 2, status: 'new', sentAt: T('15:20') }),
    ])[0];
    expect(t).toMatchObject({
      status: 'new',
      activeSince: T('15:20'),
      readyAt: null,
      servedAt: null,
      clearAt: null,
    });
    // the first-round line keeps its own stamp
    expect(t?.lines[0]?.servedAt).toBe(T('15:11'));
  });

  it('servedAt on a line that is not ready (impossible under the DB CHECK) is ignored', () => {
    const t = build([kline({ lineNo: 1, status: 'preparing', servedAt: T('15:11') })])[0];
    expect(t?.lines[0]?.servedAt).toBeNull();
    expect(t?.servedAt).toBeNull();
  });

  it('pre-M6 rows without the field → servedAt null everywhere', () => {
    const t = build([kline({ lineNo: 1, status: 'ready', readyAt: T('15:08') })])[0];
    expect(t?.servedAt).toBeNull();
    expect(t?.lines[0]?.servedAt).toBeNull();
  });

  it('orderKitchenSummary: servedCount and servedAt (only when every sent line is served)', () => {
    const lines = [
      kline({ lineNo: 1, status: 'ready', readyAt: T('15:08'), servedAt: T('15:11') }),
      kline({ lineNo: 2, status: 'ready', readyAt: T('15:09'), servedAt: T('15:13') }),
      kline({ lineNo: 3, status: 'pending' }), // unsent: does not block
    ];
    expect(orderKitchenSummary(lines)).toEqual({
      state: 'ready',
      sentCount: 2,
      readyCount: 2,
      readyAt: T('15:09'),
      servedCount: 2,
      servedAt: T('15:13'),
    });
    const partly = orderKitchenSummary([
      kline({ lineNo: 1, status: 'ready', readyAt: T('15:08'), servedAt: T('15:11') }),
      kline({ lineNo: 2, status: 'ready', readyAt: T('15:09'), servedAt: null }),
    ]);
    expect(partly).toMatchObject({ state: 'ready', servedCount: 1, servedAt: null });
    const secondRound = orderKitchenSummary([
      kline({ lineNo: 1, status: 'ready', readyAt: T('15:08'), servedAt: T('15:11') }),
      kline({ lineNo: 2, status: 'new', sentAt: T('15:20') }),
    ]);
    expect(secondRound).toMatchObject({ state: 'new', servedCount: 1, servedAt: null });
  });
});
