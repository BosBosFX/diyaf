import { toInstant } from '../internal/instant';
import { formatTicketLabel } from '../order/ticket';
import {
  KDS_LATE_AFTER_MS,
  KDS_LINE_STATUSES,
  KDS_READY_CLEAR_MS,
  KDS_WARN_AFTER_MS,
  kdsTicketId,
  type KdsLineStatus,
  type KdsTicketDto,
  type KdsTicketLine,
  type OrderKitchenState,
} from '../schemas/kds';
import type { OrderDto, OrderLineWithModifiers } from '../schemas/sales';

/*
 * KDS ticket domain (M3.3a, ARCHITECTURE §12.1). Pure and synchronous: the server builds tickets
 * with it (snapshot, stream, status endpoint) and the web app uses the summary, clear and elapsed
 * helpers. Timestamps are compared as instants (an invalid one throws RangeError) and returned as
 * the input strings; only kdsClearAt's `readyAt + 5 min` is a new string (toISOString, ms, 'Z').
 */

/** The order fields a ticket needs. */
export type KdsOrderInput = Pick<
  OrderDto,
  | 'id'
  | 'branchId'
  | 'deviceId'
  | 'ticketNo'
  | 'type'
  | 'status'
  | 'tableId'
  | 'guests'
  | 'customerName'
  | 'note'
  | 'paidAt'
>;

export type BuildKdsTicketsInput = {
  order: KdsOrderInput;
  /** The order's LIVE lines (any kitchen status); pending (unsent) lines are ignored. */
  lines: readonly OrderLineWithModifiers[];
  /** devices.code of order.deviceId. */
  deviceCode: string;
  /** tables.name of order.tableId (soft-deleted tables keep their name), else null. */
  tableName: string | null;
};

const RANK: Readonly<Record<KdsLineStatus, number>> = { new: 0, preparing: 1, ready: 2 };

function isKdsLineStatus(s: string): s is KdsLineStatus {
  return (KDS_LINE_STATUSES as readonly string[]).includes(s);
}

function ms(iso: string): number {
  return toInstant(iso).getTime();
}

/** The earliest (or latest) ISO string as an instant; ties keep the first. undefined on []. */
function pickInstant(values: readonly string[], latest: boolean): string | undefined {
  let best: string | undefined;
  let bestMs = 0;
  for (const v of values) {
    const t = ms(v);
    if (best === undefined || (latest ? t > bestMs : t < bestMs)) {
      best = v;
      bestMs = t;
    }
  }
  return best;
}

type SentLine = OrderLineWithModifiers & { sentAt: string; kitchenStatus: KdsLineStatus };

function isSent(l: OrderLineWithModifiers): l is SentLine {
  return l.sentAt !== null && isKdsLineStatus(l.kitchenStatus);
}

/**
 * Groups the order's live SENT lines (sentAt ≠ null, kitchenStatus ≠ 'pending') by stationId and
 * returns one KdsTicketDto per group, sorted by stationId ascending with null LAST. No lines sent
 * → []. Does not look at order.status: callers drop cancelled orders and apply visibility.
 * Per ticket: id = kdsTicketId(order.id, stationId); ticketLabel = formatTicketLabel(deviceCode,
 * ticketNo); customerName only for takeaway/delivery (else null); orderNote = order.note;
 * lines sorted by lineNo, modifiers mapped to { nameAr, nameEn, qty } in stored order;
 * status = deriveKdsTicketStatus(line statuses); sentAt = min(line.sentAt);
 * activeSince = min(sentAt of lines whose status ≠ 'ready'), or sentAt when all are ready;
 * readyAt = status 'ready' ? max(line.readyAt) : null; paidAt = order.paidAt;
 * servedAt (M6 X2, #130) = status 'ready' AND every line served ? max(line.servedAt) : null
 * (a second round adds unserved lines, so the ticket is no longer served);
 * clearAt = kdsClearAt({ status, readyAt, paidAt, servedAt }).
 * Line servedAt is copied when the line is 'ready' (absent → null); a served stamp on a line that
 * is not ready (impossible under the DB CHECK) is ignored as data repair.
 * Timestamps compared as instants (Date.parse), returned as the input strings.
 * Data repair: a 'ready' line without readyAt (never written by the server) counts as ready at its
 * preparingAt, else its sentAt, so one bad row cannot make the whole snapshot throw.
 */
export function buildKdsTickets(input: BuildKdsTicketsInput): KdsTicketDto[] {
  const { order, deviceCode, tableName } = input;
  const groups = new Map<string | null, SentLine[]>();
  for (const l of input.lines) {
    if (!isSent(l)) continue;
    const g = groups.get(l.stationId);
    if (g) g.push(l);
    else groups.set(l.stationId, [l]);
  }
  const stations = [...groups.keys()].sort((a, b) => {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a < b ? -1 : 1;
  });
  const ticketLabel = formatTicketLabel(deviceCode, order.ticketNo);
  const customerName =
    order.type === 'takeaway' || order.type === 'delivery' ? order.customerName : null;

  return stations.map((stationId) => {
    const lines = [...(groups.get(stationId) ?? [])].sort((a, b) => a.lineNo - b.lineNo);
    const status = deriveKdsTicketStatus(lines.map((l) => l.kitchenStatus));
    const sentAt = pickInstant(
      lines.map((l) => l.sentAt),
      false,
    ) as string; // lines is non-empty
    const notReady = lines.filter((l) => l.kitchenStatus !== 'ready').map((l) => l.sentAt);
    const activeSince = pickInstant(notReady, false) ?? sentAt;
    const readyAt =
      status === 'ready'
        ? (pickInstant(
            lines.map((l) => l.readyAt ?? l.preparingAt ?? l.sentAt),
            true,
          ) as string)
        : null;
    const lineServedAt = (l: SentLine): string | null =>
      l.kitchenStatus === 'ready' ? (l.servedAt ?? null) : null;
    const served = lines.map(lineServedAt);
    const servedAt =
      status === 'ready' && served.every((x) => x !== null)
        ? (pickInstant(served as string[], true) as string)
        : null;
    const ticketLines: KdsTicketLine[] = lines.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      itemId: l.itemId,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
      qty: l.qty,
      note: l.note,
      modifiers: l.modifiers.map((m) => ({ nameAr: m.nameAr, nameEn: m.nameEn, qty: m.qty })),
      kitchenStatus: l.kitchenStatus,
      sentAt: l.sentAt,
      preparingAt: l.preparingAt,
      readyAt: l.readyAt,
      servedAt: lineServedAt(l),
    }));
    return {
      id: kdsTicketId(order.id, stationId),
      orderId: order.id,
      stationId,
      branchId: order.branchId,
      deviceId: order.deviceId,
      deviceCode,
      ticketNo: order.ticketNo,
      ticketLabel,
      orderType: order.type,
      orderStatus: order.status,
      tableId: order.tableId,
      tableName,
      guests: order.guests,
      customerName,
      orderNote: order.note,
      status,
      sentAt,
      activeSince,
      readyAt,
      paidAt: order.paidAt,
      servedAt,
      clearAt: kdsClearAt({ status, readyAt, paidAt: order.paidAt, servedAt }),
      lines: ticketLines,
    };
  });
}

/** The lowest status in rank order new < preparing < ready. @throws RangeError on []. */
export function deriveKdsTicketStatus(statuses: readonly KdsLineStatus[]): KdsLineStatus {
  let lowest: KdsLineStatus | undefined;
  for (const s of statuses) {
    if (!isKdsLineStatus(s)) throw new RangeError(`Unknown KDS line status: ${String(s)}`);
    if (lowest === undefined || RANK[s] < RANK[lowest]) lowest = s;
  }
  if (lowest === undefined) throw new RangeError('deriveKdsTicketStatus: no statuses');
  return lowest;
}

/**
 * When a ticket leaves the board (ISO string) or null while it is not ready:
 *  - status ≠ 'ready' → null;
 *  - paidAt set and paidAt ≥ readyAt (paid after it was ready, e.g. dine-in) → paidAt;
 *  - otherwise (not paid, or paid before it was ready: pay-first takeaway) → readyAt + KDS_READY_CLEAR_MS.
 * M6 X2 (#130): when `servedAt` is set (the ticket was served), the earlier of servedAt and the
 * rule above, i.e. the ticket leaves the board at serve time at the latest. A servedAt on a ticket
 * that is not ready is ignored (null).
 * @throws RangeError when status is 'ready' and readyAt is null.
 */
export function kdsClearAt(t: {
  status: KdsLineStatus;
  readyAt: string | null;
  paidAt: string | null;
  servedAt?: string | null;
}): string | null {
  if (t.status !== 'ready') return null;
  if (t.readyAt === null) throw new RangeError('kdsClearAt: a ready ticket needs readyAt');
  const readyMs = ms(t.readyAt);
  const byRule =
    t.paidAt !== null && ms(t.paidAt) >= readyMs
      ? t.paidAt
      : new Date(readyMs + KDS_READY_CLEAR_MS).toISOString();
  if (t.servedAt === undefined || t.servedAt === null) return byRule;
  return ms(t.servedAt) < ms(byRule) ? t.servedAt : byRule;
}

/** clearAt ≠ null and nowMs ≥ Date.parse(clearAt). `nowMs` is SERVER time on clients (hello offset). */
export function isKdsTicketCleared(t: Pick<KdsTicketDto, 'clearAt'>, nowMs: number): boolean {
  return t.clearAt !== null && nowMs >= ms(t.clearAt);
}

/**
 * Station filter: null → every ticket; else tickets whose stationId = filter OR stationId null.
 */
export function kdsTicketMatchesStation(
  t: Pick<KdsTicketDto, 'stationId'>,
  stationFilter: string | null,
): boolean {
  return stationFilter === null || t.stationId === null || t.stationId === stationFilter;
}

export type KdsElapsedLevel = 'ok' | 'warn' | 'late';

/**
 * Colour band of the elapsed time since `sinceIso` (ticket.activeSince): < KDS_WARN_AFTER_MS →
 * 'ok', < KDS_LATE_AFTER_MS → 'warn', else 'late' (boundaries inclusive on the upper band:
 * exactly 10:00 is 'warn'). A future `sinceIso` (clock skew) → 'ok'.
 */
export function kdsElapsedLevel(sinceIso: string, nowMs: number): KdsElapsedLevel {
  const elapsed = nowMs - ms(sinceIso);
  if (!(elapsed >= KDS_WARN_AFTER_MS)) return 'ok'; // also NaN nowMs and negative (skew)
  return elapsed < KDS_LATE_AFTER_MS ? 'warn' : 'late';
}

/** Order-level kitchen state for the POS badge and the "ready" toast. */
export type OrderKitchenSummary = {
  /**
   * 'none' = no live sent line; else the lowest status among live sent lines
   * (new < preparing < ready). Pending (unsent) lines are ignored.
   */
  state: OrderKitchenState;
  /** Live sent lines. */
  sentCount: number;
  /** Of which ready. */
  readyCount: number;
  /** state 'ready' → max(readyAt) of the sent lines, else null. */
  readyAt: string | null;
  /** M6 X2 (#130): sent lines that are ready AND served. */
  servedCount: number;
  /**
   * state 'ready' AND every sent line served → max(servedAt), else null. The POS shows "Served"
   * instead of "Ready" when this is set. `state` itself never becomes 'served'.
   */
  servedAt: string | null;
};

/**
 * Summary over an order's LIVE lines (Dexie orderLines rows or server rows). A line counts as
 * sent when sentAt ≠ null and kitchenStatus is new|preparing|ready. state 'ready' with no readyAt
 * on any line (not written by the server) → readyAt null. `servedAt` is optional on the input
 * (absent ≡ null: pre-M6 rows) and only counts on a 'ready' line.
 */
export function orderKitchenSummary(
  lines: readonly {
    kitchenStatus: string;
    sentAt: string | null;
    readyAt: string | null;
    servedAt?: string | null;
  }[],
): OrderKitchenSummary {
  const statuses: KdsLineStatus[] = [];
  const readyAts: string[] = [];
  const servedAts: string[] = [];
  let readyCount = 0;
  for (const l of lines) {
    if (l.sentAt === null || !isKdsLineStatus(l.kitchenStatus)) continue;
    statuses.push(l.kitchenStatus);
    if (l.kitchenStatus === 'ready') {
      readyCount += 1;
      if (l.servedAt != null) servedAts.push(l.servedAt);
    }
    if (l.readyAt !== null) readyAts.push(l.readyAt);
  }
  if (statuses.length === 0) {
    return {
      state: 'none',
      sentCount: 0,
      readyCount: 0,
      readyAt: null,
      servedCount: 0,
      servedAt: null,
    };
  }
  const state = deriveKdsTicketStatus(statuses);
  const allServed = state === 'ready' && servedAts.length === statuses.length;
  return {
    state,
    sentCount: statuses.length,
    readyCount,
    readyAt: state === 'ready' ? (pickInstant(readyAts, true) ?? null) : null,
    servedCount: servedAts.length,
    servedAt: allServed ? (pickInstant(servedAts, true) ?? null) : null,
  };
}
