import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import {
  KDS_LINE_STATUSES,
  KDS_READY_CLEAR_MS,
  KDS_RECALL_MAX,
  KDS_RECALL_WINDOW_MS,
  deriveKdsTicketStatus,
  isKdsTicketCleared,
  kdsClearAt,
  kdsSnapshotSchema,
  kdsStatusResponseSchema,
  kdsTicketMatchesStation,
  streamHelloSchema,
  ticketEventSchema,
  ticketRemovedEventSchema,
} from '@diyaf/shared';
import type {
  KdsLineStatus,
  KdsStatusBody,
  KdsStatusBodyTarget,
  KdsTicketDto,
  KdsStatusResponse,
} from '@diyaf/shared';
import type { ApiError } from '../lib/api-client';
import { connectSse, type SseConnection, type SseMessage, type SseState } from '../lib/sse';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { deviceRequest } from './http';
import { SYNC_TIMEOUTS, isOnline } from './reachability';
import { accessBlockedCode, markAccessBlocked } from './access-blocked';
import { handleDeviceRevoked, isDeviceAuthLost } from './revoked';

/*
 * KDS live board (M3.0 contract; offline-sync-engineer, M3.3b). ARCHITECTURE §12.1–§12.2.
 * ONLINE-ONLY: state lives in memory (this Zustand store), nothing in Dexie.
 *
 * startKdsFeed() opens ONE `GET /kds/stream` (lib/sse.ts, device token) per tab, ref-counted:
 *  - `hello` → serverOffsetMs = Date.parse(serverTime) − Date.now();
 *  - `snapshot` (kdsSnapshotSchema) → REPLACE tickets and recent, synced = true;
 *  - `ticket` → upsert; if the id was unknown, or the ticket's status went back to 'new' with a
 *    line that was not there before (a second round), notify subscribeKdsNewTicket listeners
 *    (never for snapshots);
 *  - `ticket_removed` → delete; reason paid|cleared with a ticket → prepend to recent (dedupe by
 *    id, cap KDS_RECALL_MAX); cancelled|removed → also drop it from recent;
 *  - every 5 s (and on each change) a sweep moves tickets with isKdsTicketCleared(t, serverNow)
 *    (and expired recalls) from `tickets` to `recent` — the server has no timers (decision #86);
 *  - payloads are parsed with the shared zod schemas; an invalid payload is ignored and logged;
 *  - SseState 'unauthorized' with a 401 DEVICE_REVOKED/UNAUTHENTICATED from the server
 *    (isDeviceAuthLost, #118) → handleDeviceRevoked(); with a 403 TENANT_SUSPENDED/BRANCH_INACTIVE
 *    (§20.4) → markAccessBlocked() (binding kept; lib/sse reconnects when the block clears).
 * Station filtering (kdsTicketMatchesStation) happens in the hooks, so changing the filter never
 * reconnects. Columns are sorted by activeSince ascending (oldest first), then ticketLabel.
 * M6 X2 "Served" (§15.3, #130): served is a timestamp on ready lines, not a status. The server
 * clears a served ticket (`ticket_removed` reason 'cleared', clearAt = servedAt), so it lands in
 * the recall list like any cleared ticket; `bumpTicket({ status: 'served' })` does the same
 * optimistically.
 */

export interface KdsFeedState {
  connection: SseState;
  /** Set while connection is 'unauthorized' or after a failed attempt. */
  error: { code: string; message: string } | null;
  /** Visible tickets by id, every station. */
  tickets: Record<string, KdsTicketDto>;
  /** Recall list, newest clear first, ≤ KDS_RECALL_MAX. */
  recent: KdsTicketDto[];
  /** Recalled tickets: id → server-time ms until which they show in the Ready column again. */
  recalledUntil: Record<string, number>;
  /** Date.parse(hello.serverTime) − Date.now() (0 until the first hello). */
  serverOffsetMs: number;
  /** true once the current connection's snapshot was applied (false while reconnecting). */
  synced: boolean;
}

export const initialKdsFeedState: KdsFeedState = {
  connection: 'closed',
  error: null,
  tickets: {},
  recent: [],
  recalledUntil: {},
  serverOffsetMs: 0,
  synced: false,
};

/** Written only by this module; screens read it through the hooks below. */
export const useKdsFeed = create<KdsFeedState>(() => ({ ...initialKdsFeedState }));

/** Board columns (KDS_LINE_STATUSES order). A recalled ticket shows in `ready`. */
export type KdsColumns = Record<KdsLineStatus, KdsTicketDto[]>;

// ───────────────────────────── internals ─────────────────────────────

/** Sweep period for local auto-clear (decision #86: the server has no timers). */
export const KDS_SWEEP_INTERVAL_MS = 5_000;

const RANK: Record<KdsLineStatus, number> = { new: 0, preparing: 1, ready: 2 };

let refCount = 0;
let conn: SseConnection | null = null;
let sweepTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribeDevice: (() => void) | null = null;
const newTicketListeners = new Set<(ticket: KdsTicketDto) => void>();

const serverNow = () => Date.now() + useKdsFeed.getState().serverOffsetMs;

function parse<T>(
  schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
  data: string,
  event: string,
): T | null {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    console.warn(`[kds-feed] ignored ${event}: invalid JSON`);
    return null;
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    console.warn(`[kds-feed] ignored ${event}: payload does not match the schema`);
    return null;
  }
  return r.data;
}

const clearedSafe = (t: KdsTicketDto, nowMs: number): boolean => {
  try {
    return isKdsTicketCleared(t, nowMs);
  } catch {
    return t.clearAt !== null && nowMs >= Date.parse(t.clearAt);
  }
};

/** Prepends tickets to the recall list (dedupe by id, newest first, cap). */
function withRecent(recent: KdsTicketDto[], add: KdsTicketDto[]): KdsTicketDto[] {
  if (!add.length) return recent;
  const ids = new Set(add.map((t) => t.id));
  return [...add, ...recent.filter((t) => !ids.has(t.id))].slice(0, KDS_RECALL_MAX);
}

const clearMs = (t: KdsTicketDto) => Date.parse(t.clearAt ?? t.paidAt ?? t.readyAt ?? t.sentAt);

/**
 * Moves cleared tickets to the recall list, drops expired recalls and recall entries older than
 * the recall window. Writes the store only when something changed.
 */
function sweep(nowMs = serverNow()): void {
  const s = useKdsFeed.getState();
  const cleared = Object.values(s.tickets).filter((t) => clearedSafe(t, nowMs));
  const expired = Object.entries(s.recalledUntil).filter(([, until]) => until <= nowMs);
  const stale = s.recent.filter(
    (t) => t.clearAt !== null && nowMs - clearMs(t) > KDS_RECALL_WINDOW_MS,
  );
  if (!cleared.length && !expired.length && !stale.length) return;

  const tickets = { ...s.tickets };
  for (const t of cleared) delete tickets[t.id];
  const staleIds = new Set(stale.map((t) => t.id));
  const recent = withRecent(
    s.recent.filter((t) => !staleIds.has(t.id)),
    [...cleared].sort((a, b) => clearMs(b) - clearMs(a)),
  );
  const recalledUntil = { ...s.recalledUntil };
  for (const [id] of expired) delete recalledUntil[id];
  for (const id of Object.keys(recalledUntil)) {
    if (!recent.some((t) => t.id === id)) delete recalledUntil[id];
  }
  useKdsFeed.setState({ tickets, recent, recalledUntil });
}

function isSecondRound(prev: KdsTicketDto, next: KdsTicketDto): boolean {
  if (next.status !== 'new') return false;
  const known = new Set(prev.lines.map((l) => l.id));
  return next.lines.some((l) => !known.has(l.id));
}

function applyTicket(ticket: KdsTicketDto, opts: { notify: boolean }): void {
  const s = useKdsFeed.getState();
  const prev = s.tickets[ticket.id];
  const prevRecent = s.recent.find((t) => t.id === ticket.id);
  const nowMs = serverNow();
  const recalledUntil = { ...s.recalledUntil };
  delete recalledUntil[ticket.id];
  useKdsFeed.setState({
    tickets: { ...s.tickets, [ticket.id]: ticket },
    recent: s.recent.filter((t) => t.id !== ticket.id),
    recalledUntil,
  });
  sweep(nowMs);
  if (!opts.notify || clearedSafe(ticket, nowMs)) return;
  const reference = prev ?? prevRecent;
  const isNew = reference ? isSecondRound(reference, ticket) : true;
  if (isNew) {
    for (const l of [...newTicketListeners]) {
      try {
        l(ticket);
      } catch (e) {
        console.error('[kds-feed] new-ticket listener failed', e);
      }
    }
  }
}

function handleMessage(msg: SseMessage): void {
  switch (msg.event) {
    case 'hello': {
      const h = parse(streamHelloSchema, msg.data, msg.event);
      if (h) useKdsFeed.setState({ serverOffsetMs: Date.parse(h.serverTime) - Date.now() });
      return;
    }
    case 'snapshot': {
      const snap = parse(kdsSnapshotSchema, msg.data, msg.event);
      if (!snap) return;
      const recent = snap.recent.slice(0, KDS_RECALL_MAX);
      const keep = new Set(recent.map((t) => t.id));
      const recalledUntil = Object.fromEntries(
        Object.entries(useKdsFeed.getState().recalledUntil).filter(([id]) => keep.has(id)),
      );
      useKdsFeed.setState({
        tickets: Object.fromEntries(snap.tickets.map((t) => [t.id, t])),
        recent,
        recalledUntil,
        synced: true,
        error: null,
      });
      sweep();
      return;
    }
    case 'ticket': {
      const ev = parse(ticketEventSchema, msg.data, msg.event);
      if (ev) applyTicket(ev.ticket, { notify: true });
      return;
    }
    case 'ticket_removed': {
      const ev = parse(ticketRemovedEventSchema, msg.data, msg.event);
      if (!ev) return;
      const s = useKdsFeed.getState();
      const tickets = { ...s.tickets };
      delete tickets[ev.ticketId];
      let recent = s.recent;
      const recalledUntil = { ...s.recalledUntil };
      if ((ev.reason === 'paid' || ev.reason === 'cleared') && ev.ticket) {
        recent = withRecent(recent, [ev.ticket]);
      } else if (ev.reason === 'cancelled' || ev.reason === 'removed') {
        recent = recent.filter((t) => t.id !== ev.ticketId);
        delete recalledUntil[ev.ticketId];
      }
      useKdsFeed.setState({ tickets, recent, recalledUntil });
      sweep();
      return;
    }
    default:
      return; // unknown or POS-only events
  }
}

function onState(state: SseState, info: { attempt: number; error?: ApiError }): void {
  const patch: Partial<KdsFeedState> = { connection: state };
  if (state !== 'open') patch.synced = false;
  if (info.error) patch.error = { code: info.error.code, message: info.error.message };
  else if (state === 'open') patch.error = null;
  useKdsFeed.setState(patch);
  if (state !== 'unauthorized') return;
  // 403 TENANT_SUSPENDED / BRANCH_INACTIVE (§20.4): blocked, never revoked; lib/sse resumes the
  // stream when the block clears.
  const blocked = accessBlockedCode(info.error);
  if (blocked) {
    markAccessBlocked(blocked);
    return;
  }
  // A missing token is reported as a local 401 too: only a bound device can lose its auth.
  if (isDeviceAuthLost(info.error) && useDeviceStore.getState().deviceToken) {
    void handleDeviceRevoked();
  }
}

function openFeed(): void {
  useKdsFeed.setState({ connection: 'connecting', synced: false, error: null });
  conn = connectSse({
    // Always the KDS view, so a POS device opening /kds still gets tickets.
    path: '/kds/stream?view=kds',
    getToken: () => useDeviceStore.getState().deviceToken,
    onMessage: handleMessage,
    onStateChange: onState,
  });
  sweepTimer = setInterval(() => sweep(), KDS_SWEEP_INTERVAL_MS);
  let token = useDeviceStore.getState().deviceToken;
  unsubscribeDevice = useDeviceStore.subscribe((d) => {
    if (d.deviceToken === token) return;
    token = d.deviceToken;
    if (token) conn?.reconnectNow(); // re-registered: leave 'unauthorized'
  });
}

function closeFeed(): void {
  conn?.close();
  conn = null;
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = null;
  unsubscribeDevice?.();
  unsubscribeDevice = null;
  useKdsFeed.setState({ connection: 'closed', synced: false });
}

// ───────────────────────────── public API ─────────────────────────────

/** Opens (or joins) the tab's KDS stream; returns a release function (closes at refcount 0). */
export function startKdsFeed(): () => void {
  refCount++;
  if (refCount === 1) openFeed();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    refCount--;
    if (refCount === 0) closeFeed();
  };
}

const byActiveSince = (a: KdsTicketDto, b: KdsTicketDto) => {
  const d = Date.parse(a.activeSince) - Date.parse(b.activeSince);
  return d !== 0 ? d : a.ticketLabel.localeCompare(b.ticketLabel);
};

const matches = (t: KdsTicketDto, filter: string | null): boolean => {
  try {
    return kdsTicketMatchesStation(t, filter);
  } catch {
    return filter === null || t.stationId === null || t.stationId === filter;
  }
};

/** Pure board builder (exported for tests). */
export function buildKdsColumns(
  state: Pick<KdsFeedState, 'tickets' | 'recent' | 'recalledUntil'>,
  stationFilter: string | null,
): KdsColumns {
  const columns = Object.fromEntries(
    KDS_LINE_STATUSES.map((s) => [s, []]),
  ) as unknown as KdsColumns;
  for (const t of Object.values(state.tickets)) {
    if (matches(t, stationFilter)) columns[t.status].push(t);
  }
  for (const t of state.recent) {
    if (
      state.recalledUntil[t.id] !== undefined &&
      !state.tickets[t.id] &&
      matches(t, stationFilter)
    ) {
      columns.ready.push(t);
    }
  }
  for (const s of KDS_LINE_STATUSES) columns[s].sort(byActiveSince);
  return columns;
}

/**
 * The board for a station filter (null = all stations; else that station + unassigned tickets).
 * Starts the feed while mounted. Re-renders on store changes only (use useServerNow for timers).
 */
export function useKdsBoard(stationFilter: string | null): {
  columns: KdsColumns;
  connection: SseState;
  synced: boolean;
} {
  useEffect(() => startKdsFeed(), []);
  const tickets = useKdsFeed((s) => s.tickets);
  const recent = useKdsFeed((s) => s.recent);
  const recalledUntil = useKdsFeed((s) => s.recalledUntil);
  const connection = useKdsFeed((s) => s.connection);
  const synced = useKdsFeed((s) => s.synced);
  const columns = useMemo(
    () => buildKdsColumns({ tickets, recent, recalledUntil }, stationFilter),
    [tickets, recent, recalledUntil, stationFilter],
  );
  return { columns, connection, synced };
}

/** The recall list for a station filter (same filter rule), newest clear first. */
export function useKdsRecall(stationFilter: string | null): KdsTicketDto[] {
  useEffect(() => startKdsFeed(), []);
  const recent = useKdsFeed((s) => s.recent);
  return useMemo(() => recent.filter((t) => matches(t, stationFilter)), [recent, stationFilter]);
}

/** Server-adjusted epoch ms, re-rendering every `intervalMs` (default 1000): elapsed timers. */
export function useServerNow(intervalMs?: number): number {
  const offset = useKdsFeed((s) => s.serverOffsetMs);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs ?? 1000);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now + offset;
}

/** Shows a recent ticket in the Ready column again for KDS_READY_CLEAR_MS (local only, no API). */
export function recallTicket(ticketId: string): void {
  const s = useKdsFeed.getState();
  if (!s.recent.some((t) => t.id === ticketId)) return;
  useKdsFeed.setState({
    recalledUntil: { ...s.recalledUntil, [ticketId]: serverNow() + KDS_READY_CLEAR_MS },
  });
}

/** Notified for NEW tickets from live events (sound). Returns unsubscribe. */
export function subscribeKdsNewTicket(listener: (ticket: KdsTicketDto) => void): () => void {
  newTicketListeners.add(listener);
  return () => {
    newTicketListeners.delete(listener);
  };
}

export const KDS_BUMP_ERROR_CODES = [
  'OFFLINE', // OS offline or server unreachable (§14.11): KDS actions are online-only
  'NO_SESSION', // no signed-in user in the auth store
  'DEVICE_NOT_BOUND', // no device token
] as const;
export type KdsBumpErrorCode = (typeof KDS_BUMP_ERROR_CODES)[number];

export class KdsBumpError extends Error {
  readonly code: KdsBumpErrorCode;
  constructor(code: KdsBumpErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'KdsBumpError';
    this.code = code;
  }
}

export interface BumpTicketInput {
  /** The ticket as shown (orderId + stationId are taken from it). */
  ticket: Pick<KdsTicketDto, 'id' | 'orderId' | 'stationId'>;
  /** 'preparing' | 'ready' | 'served' (M6, #130: stamps servedAt on lines already ready). */
  status: KdsStatusBodyTarget;
  /** Per-line bump; omitted = the whole ticket. */
  lineIds?: string[];
}

/**
 * POST /kds/tickets/:orderId/status with the DEVICE token and body
 * { stationId, status, lineIds?, userId: auth-store user.id } (decision #85: no user JWT, so an
 * offline-started PIN session can bump as soon as the network is back). On 200 the returned
 * ticket is applied to the store at once (the stream event follows and is idempotent); a ticket
 * already past clearAt goes to `recent`; a ticket no longer on the board (removed by a stream event
 * while the request was in flight) is not re-added.
 * 'served' (#130): the optimistic ticket stamps servedAt on its ready lines (narrowed by lineIds);
 * when every line is served it gets servedAt = clearAt = now and moves to `recent` at once (it
 * comes back on failure). Lines that are not ready are never touched (no implicit ready). Throws KdsBumpError (OFFLINE, NO_SESSION,
 * DEVICE_NOT_BOUND) before the request, or ApiError (FORBIDDEN user_not_allowed, NOT_FOUND,
 * CONFLICT order_cancelled, NETWORK (incl. a SYNC_TIMEOUTS.pullMs timeout), DEVICE_REVOKED or
 * UNAUTHENTICATED → handleDeviceRevoked(), 403 TENANT_SUSPENDED/BRANCH_INACTIVE →
 * markAccessBlocked()). No automatic retry.
 */
export async function bumpTicket(input: BumpTicketInput): Promise<KdsTicketDto> {
  if (!isOnline()) throw new KdsBumpError('OFFLINE');
  const user = useAuthStore.getState().user;
  if (!user) throw new KdsBumpError('NO_SESSION');
  if (!useDeviceStore.getState().deviceToken) throw new KdsBumpError('DEVICE_NOT_BOUND');

  const { ticket, status, lineIds } = input;
  const before = useKdsFeed.getState().tickets[ticket.id];
  const optimistic = before ? optimisticBump(before, status, lineIds) : null;
  if (optimistic) placeTicket(optimistic);

  const body: KdsStatusBody = {
    stationId: ticket.stationId,
    status,
    ...(lineIds && lineIds.length ? { lineIds } : {}),
    userId: user.id,
  };
  let res: KdsStatusResponse;
  try {
    res = await deviceRequest<KdsStatusResponse>(`/kds/tickets/${ticket.orderId}/status`, {
      method: 'POST',
      body,
      timeoutMs: SYNC_TIMEOUTS.pullMs,
      pendingOps: false,
    });
  } catch (e) {
    // Roll back only our own optimistic state (a stream event may have replaced it meanwhile).
    if (optimistic && before) rollBack(before, optimistic);
    if (isDeviceAuthLost(e)) void handleDeviceRevoked();
    else {
      const blocked = accessBlockedCode(e);
      if (blocked) markAccessBlocked(blocked);
    }
    throw e;
  }

  const parsed = kdsStatusResponseSchema.safeParse(res);
  const next = parsed.success ? parsed.data.ticket : res.ticket;
  applyBumpResult(next, optimistic);
  return next;
}

/** Puts a locally built ticket where it belongs: on the board, or in `recent` once cleared. */
function placeTicket(t: KdsTicketDto): void {
  const s = useKdsFeed.getState();
  if (clearedSafe(t, serverNow())) {
    const tickets = { ...s.tickets };
    delete tickets[t.id];
    useKdsFeed.setState({ tickets, recent: withRecent(s.recent, [t]) });
    return;
  }
  useKdsFeed.setState({ tickets: { ...s.tickets, [t.id]: t } });
}

/** Undoes our optimistic ticket if it is still the one shown (on the board or in `recent`). */
function rollBack(before: KdsTicketDto, optimistic: KdsTicketDto): void {
  const s = useKdsFeed.getState();
  if (s.tickets[before.id] === optimistic) {
    useKdsFeed.setState({ tickets: { ...s.tickets, [before.id]: before } });
  } else if (!s.tickets[before.id] && s.recent.some((t) => t === optimistic)) {
    useKdsFeed.setState({
      tickets: { ...s.tickets, [before.id]: before },
      recent: s.recent.filter((t) => t !== optimistic),
    });
  }
}

const maxIso = (xs: readonly (string | null | undefined)[]): string | null =>
  xs.reduce<string | null>((m, x) => (x && (!m || Date.parse(x) > Date.parse(m)) ? x : m), null);

/** Served (#130): stamps servedAt on ready, unserved lines; the ticket is served when all are. */
function optimisticServe(
  t: KdsTicketDto,
  only: ReadonlySet<string> | null,
  at: string,
): KdsTicketDto | null {
  let changed = false;
  const lines = t.lines.map((l) => {
    if (only && !only.has(l.id)) return l;
    if (l.kitchenStatus !== 'ready' || l.servedAt) return l;
    changed = true;
    return { ...l, servedAt: at };
  });
  if (!changed) return null;
  const served = t.status === 'ready' && lines.every((l) => !!l.servedAt);
  if (!served) return { ...t, lines };
  const servedAt = maxIso(lines.map((l) => l.servedAt)) ?? at;
  const clearAt = t.clearAt && Date.parse(t.clearAt) < Date.parse(servedAt) ? t.clearAt : servedAt;
  return { ...t, lines, servedAt, clearAt };
}

/** The ticket with the bump applied locally (null when nothing changes or it cannot be built). */
function optimisticBump(
  t: KdsTicketDto,
  target: KdsStatusBodyTarget,
  lineIds: readonly string[] | undefined,
): KdsTicketDto | null {
  const only = lineIds && lineIds.length ? new Set(lineIds) : null;
  const at = new Date(serverNow()).toISOString();
  if (target === 'served') return optimisticServe(t, only, at);
  let changed = false;
  const lines = t.lines.map((l) => {
    if (only && !only.has(l.id)) return l;
    if (RANK[l.kitchenStatus] >= RANK[target]) return l;
    changed = true;
    return {
      ...l,
      kitchenStatus: target,
      preparingAt: l.preparingAt ?? at,
      readyAt: target === 'ready' ? at : l.readyAt,
    };
  });
  if (!changed) return null;
  try {
    const status = deriveKdsTicketStatus(lines.map((l) => l.kitchenStatus));
    const readyAt = status === 'ready' ? maxIso(lines.map((l) => l.readyAt)) : null;
    const waiting = lines.filter((l) => l.kitchenStatus !== 'ready').map((l) => l.sentAt);
    const activeSince = waiting.length
      ? waiting.reduce((m, x) => (Date.parse(x) < Date.parse(m) ? x : m))
      : t.sentAt;
    return {
      ...t,
      lines,
      status,
      readyAt,
      activeSince,
      clearAt: kdsClearAt({ status, readyAt, paidAt: t.paidAt }),
    };
  } catch {
    return null; // shared helpers unavailable: no optimistic state, the response still applies
  }
}

/** Line progress for "is the shown state ahead of the response": status rank, then served. */
const lineRank = (l: KdsTicketDto['lines'][number]) =>
  RANK[l.kitchenStatus] + (l.kitchenStatus === 'ready' && l.servedAt ? 1 : 0);

/**
 * Applies the server's ticket unless it left the board meanwhile (a ticket_removed event already
 * put it in the right place) or a newer stream event already moved some line further.
 */
function applyBumpResult(next: KdsTicketDto, optimistic: KdsTicketDto | null): void {
  const s0 = useKdsFeed.getState();
  // Our optimistic served ticket already sits in `recent`: replace it with the server's state.
  if (optimistic && !s0.tickets[next.id] && s0.recent.some((t) => t === optimistic)) {
    useKdsFeed.setState({ recent: s0.recent.filter((t) => t !== optimistic) });
    placeTicket(next);
    return;
  }
  const cur = s0.tickets[next.id];
  // Removed (ticket_removed) while the POST was in flight: never resurrect it as a ghost.
  if (!cur) return;
  if (cur !== optimistic) {
    const nextById = new Map(next.lines.map((l) => [l.id, l]));
    // A line the response does not know is a newer round (stream event first): keep it too.
    const ahead = cur.lines.some((l) => {
      const n = nextById.get(l.id);
      return n === undefined || lineRank(l) > lineRank(n);
    });
    if (ahead) return;
  }
  const nowMs = serverNow();
  if (clearedSafe(next, nowMs)) {
    const s = useKdsFeed.getState();
    const tickets = { ...s.tickets };
    delete tickets[next.id];
    useKdsFeed.setState({ tickets, recent: withRecent(s.recent, [next]) });
    return;
  }
  useKdsFeed.setState((s) => ({ tickets: { ...s.tickets, [next.id]: next } }));
}

/** Test helper: closes the stream and resets the store and listeners. */
export function __resetKdsFeedForTests(): void {
  conn?.close();
  conn = null;
  refCount = 0;
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = null;
  unsubscribeDevice?.();
  unsubscribeDevice = null;
  newTicketListeners.clear();
  useKdsFeed.setState({ ...initialKdsFeedState });
}
