/*
 * M6 X5 (decision #134, ARCHITECTURE §15.6): a few weeks of past demo sales. CONTRACT STUB.
 * Owner: accounting-zatca-specialist (pure planner, no DB, deterministic). backend-dev's
 * seed/demo-history.ts validates every op with the shared syncOpSchema and applies it through the
 * real push handlers (applyShiftOpen, applyCashMovementCreate, applyOrderSettle, applyOrderRefund,
 * applyShiftClose), so totals, invoice chain, hash (#82) and posting (#108) take the live path.
 */
import {
  DEFAULT_PIH,
  DISCOUNT_REASON_PRESETS,
  businessDateOf,
  buildOrderLineDraft,
  computeShiftReport,
  defaultModifierSelection,
  expectedCash,
  issueInvoice,
  localDateTimeParts,
  modifierSelectionIssues,
  planPayments,
  planRefundPayments,
  recomputeOrder,
  requiresManagerApproval,
  suggestCashTenders,
  type BranchDto,
  type CashMovementDto,
  type InvoiceChainState,
  type InvoiceDto,
  type ItemDto,
  type ItemModifierGroupDto,
  type ModifierGroupWithModifiers,
  type OrderAggregate,
  type OrderBase,
  type OrderDto,
  type OrderLineDraft,
  type OrderType,
  type PaymentDto,
  type SyncOp,
  type TableDto,
  type TenantDto,
  type TenderInput,
} from '@diyaf/shared';

/** Days of history before `today` (today itself stays empty for the live demo). */
export const DEMO_HISTORY_DAYS = 21;
/**
 * Device code of the seed-only POS device. Reserved prefix DEMO_HISTORY_DEVICE_PREFIX ('H', shared
 * constants; the back office labels it via isDemoHistoryDeviceCode). Not 'P' or 'K', so the first
 * real tablet stays P01 (#117).
 */
export const DEMO_HISTORY_DEVICE_CODE = 'H01';
/** Fixed PRNG seed: the same `today` always yields the same history. */
export const DEMO_HISTORY_SEED = 20261120;

/*
 * M13 second demo branch (Jeddah, ARCHITECTURE §19.8, decision #151). Contract only: the planner
 * honours these through the optional DemoHistoryInput fields below (M13.2, specialist); the seed
 * (M13.1, backend-dev) passes them for branch B02.
 */
/** Seed-only history device of the second branch (reserved 'H' prefix, so real tablets stay P01…). */
export const DEMO_HISTORY_BRANCH2_DEVICE_CODE = 'H02';
/** Days of history for the second branch (today − 14 … today − 1). */
export const DEMO_BRANCH2_HISTORY_DAYS = 14;
/** Its own PRNG seed, so Jeddah's sales differ from Riyadh's on the same dates. */
export const DEMO_BRANCH2_HISTORY_SEED = 20261122;
/** Order volume vs. the main branch, in basis points (7000 = 70 % of the orders per day). */
export const DEMO_BRANCH2_VOLUME_BP = 7000;
export type DemoHistoryDeviceCode =
  typeof DEMO_HISTORY_DEVICE_CODE | typeof DEMO_HISTORY_BRANCH2_DEVICE_CODE;

export interface DemoHistoryInput {
  /** Tenant business date of "now" ('YYYY-MM-DD'); history covers today − DEMO_HISTORY_DAYS … today − 1. */
  today: string;
  /** tenants.timezone (Asia/Riyadh). */
  timeZone: string;
  tenant: Pick<TenantDto, 'id' | 'nameAr' | 'vatNumber' | 'discountApprovalBp'>;
  branch: Pick<BranchDto, 'id'>;
  /** M13: 'H01' (main branch) or 'H02' (second branch); each device has its own invoice chain from 0. */
  device: { id: string; code: DemoHistoryDeviceCode };
  /** M13: number of days (default DEMO_HISTORY_DAYS); history covers today − days … today − 1. */
  days?: number;
  /** M13: PRNG seed (default DEMO_HISTORY_SEED). */
  prngSeed?: number;
  /**
   * M13: orders per day scaled by this many basis points, rounded half-up, at least 1 (default
   * 10000). The weekly refund/cash-in/cash-out/variance patterns are unchanged.
   */
  volumeBp?: number;
  /** Seeded cashiers (rotated per day) and the manager (approver of refunds, cash-outs, variances). */
  cashierIds: readonly string[];
  managerId: string;
  /** Live, active catalog rows of the demo menu. */
  items: readonly ItemDto[];
  modifierGroups: readonly ModifierGroupWithModifiers[];
  itemModifierGroups: readonly ItemModifierGroupDto[];
  /** Live, active tables of the branch (dine-in). */
  tables: readonly Pick<TableDto, 'id' | 'name'>[];
  /** UUIDv7 generator (newId); called in chronological order so ids sort like the history. */
  newId: () => string;
  /**
   * Optional (M6.3b follow-up): display names by user id for the Z reports (openedBy, closedBy,
   * approvers, byCashier, cash movements). Omitted → names print as '—'; nothing else changes.
   */
  userNames?: ReadonlyMap<string, { nameAr: string; nameEn: string }>;
}

/** Server-owned kitchen fields to stamp on a history line after its order is settled. */
export interface DemoHistoryKitchenStamp {
  lineId: string;
  preparingAt: string;
  readyAt: string;
  servedAt: string;
}

export interface DemoHistoryDay {
  businessDate: string;
  /**
   * Ops in apply order, each accepted by syncOpSchema: shift.open, then (chronologically)
   * order.settle / order.refund / cash_movement.create, then shift.close (Z computed with
   * computeShiftReport over exactly these rows).
   */
  ops: SyncOp[];
  kitchen: DemoHistoryKitchenStamp[];
}

export interface DemoHistoryPlan {
  days: DemoHistoryDay[];
  /** Chain head after the last document (backend checks invoice_counters equals it). */
  lastCounter: number;
  lastHash: string;
}

/**
 * Builds the whole history in memory (pure; no Date.now(): every timestamp derives from `today`).
 * Rules (§15.6): one shift per day 11:00–23:30 Riyadh, float 500.00; weekday 22–30 orders,
 * Thu/Fri 32–40; lunch 12:30–15:30 and dinner 19:00–23:00 peaks; type mix ≈ 45 % dine-in,
 * 40 % takeaway, 15 % delivery (Saudi mobile + name); 1–4 lines, modifiers per their groups
 * (defaultModifierSelection + random valid picks); ≈ 8 % orders with a 10 % order discount and a
 * preset reason (X4; ≤ threshold, no approval); payments ≈ 60 % card, 30 % cash (tendered from
 * suggestCashTenders, so change happens), 10 % split; every invoice through issueInvoice in counter
 * order starting at { lastCounter: 0, lastHash: DEFAULT_PIH }; ≈ 1 refund per 3 days (manager
 * approver, same shift, planRefundPayments); ≈ 1 cash-out per 4 days (ice/supplies, ≤ expected
 * cash, manager approver) and 1 cash-in per week; close counted = expected except 2 days with a
 * small variance (−5.00, +2.50) approved by the manager.
 *
 * Decisions (accounting-zatca-specialist, M6.3b):
 *  - Determinism: every random choice comes from mulberry32 PRNGs seeded per business date with
 *    DEMO_HISTORY_SEED (one stream for the orders, one for the rest), so a calendar date always
 *    gets the same sales whatever `today` is. The
 *    weekly patterns (refund, cash-out, cash-in, variance days) are fixed by the day index
 *    (oldest = 0), so their counts never depend on the PRNG. Ids come only from `input.newId`,
 *    called in the order the ops are applied (inject a counter to get identical output).
 *  - Ops are emitted in time order (settle at paidAt, refund at its time, cash movements), so the
 *    invoice counters rise with issuedAt and every op's clientTs is its own event time.
 *  - The ZATCA chain is built only with shared issueInvoice: counter n+1, previousHash = the
 *    previous document's hash, first PIH = DEFAULT_PIH. Credit notes take the next counter.
 *  - Timestamps are whole seconds (ISO, 'Z'); the hash's issuedAt is identical to the stored one.
 *  - Amounts come only from shared code (buildOrderLineDraft, recomputeOrder, planPayments,
 *    suggestCashTenders, planRefundPayments, expectedCash, computeShiftReport). Nothing here
 *    adds, rounds or splits money by hand except picking tender amounts.
 *  - Dine-in: created ≤ 23:00, paid 25–55 min later, never after 23:25; kitchen stamps
 *    (preparing 1–3 min after the send, ready 6–15 min later, served 1–4 min later) always fall
 *    before payment and before the close (23:30).
 *  - Z report: computeShiftReport over exactly this shift's rows; names from `userNames`
 *    (optional; omitted → '—').
 *
 * M13.2 parameters (§19.8, #151; all optional, omitted = the M6 output byte for byte):
 *  - `days` (integer 1…366, default DEMO_HISTORY_DAYS): history covers today − days … today − 1.
 *    The day index (oldest = 0) still drives the weekly patterns, so a 14-day history gets the
 *    refund/cash-out/cash-in days and both variance days (indices 5 and 13).
 *  - `prngSeed` (uint32, default DEMO_HISTORY_SEED): replaces the base of the per-date seed, so a
 *    second branch gets different sales on the same dates; still deterministic per (seed, date).
 *  - `volumeBp` (integer 1…100000, default 10000): the day's order count is drawn exactly as in
 *    M6 (same PRNG consumption), then scaled: max(1, round_half_up(count × volumeBp / 10000)) in
 *    integer arithmetic. 10000 is the identity. Order contents are not scaled.
 *  - `device.code` 'H01' or 'H02'; each device's chain starts at counter 1 with DEFAULT_PIH, so
 *    its invoices are '<code>-000001'…
 * @throws Error / RangeError on an unusable input (no VAT number, no cashier, no sellable item,
 *         malformed `today`) or if a shared invariant fails (a planner bug).
 */
export function buildDemoHistory(input: DemoHistoryInput): DemoHistoryPlan {
  const ctx = prepare(input);
  let chain: InvoiceChainState = { lastCounter: 0, lastHash: DEFAULT_PIH };
  const days: DemoHistoryDay[] = [];
  for (let i = 0; i < ctx.days; i++) {
    const businessDate = addDays(input.today, i - ctx.days);
    const planned = planDay(ctx, i, businessDate, chain);
    days.push(planned.day);
    chain = planned.chain;
  }
  return { days, lastCounter: chain.lastCounter, lastHash: chain.lastHash };
}

// ───────────────────────────── constants ─────────────────────────────

const OPENING_FLOAT = 50_000; // 500.00 SAR
/** volumeBp identity (100 %). */
const FULL_VOLUME_BP = 10_000;
const ORDER_DISCOUNT_BP = 1000; // 10 %
/** Day index (oldest = 0) → close variance in halalas (approved by the manager). */
const VARIANCE_DAYS: Readonly<Record<number, number>> = { 5: -500, 13: 250 };
const isRefundDay = (i: number) => i % 3 === 2;
const isCashOutDay = (i: number) => i % 4 === 1;
const isCashInDay = (i: number) => i % 7 === 3;
/** Above this price a dish counts as a main (first line of an order). */
const MAIN_MIN_PRICE = 2500;

const MIN = 60_000;
const at = (h: number, m: number) => h * 60 + m;
const OPEN_MIN = at(11, 0);
const CLOSE_MIN = at(23, 30);
const LAST_DINE_IN_PAY = at(23, 25);

const DELIVERY_NAMES = ['أبو فهد', 'نورة', 'عبدالله', 'سارة', 'محمد', 'ريم', 'خالد', 'هيا'];
const LINE_NOTES = ['بدون ملح', 'حار زيادة', 'الصوص على جنب', 'مستوي زيادة'];
const DISCOUNT_PRESET_KEYS = ['vip_guest', 'promotion', 'service_delay', 'customer_complaint'];
const REFUND_REASONS = ['طلب خاطئ', 'العميل ألغى الطلب', 'تأخر الطلب'];
const CASH_OUT_REASONS = ['شراء ثلج', 'مستلزمات تنظيف', 'خبز إضافي من المخبز'];
const CASH_OUT_AMOUNTS = [2500, 3500, 4000, 6000];
const CASH_IN_REASON = 'تعزيز الفكة من الخزنة';
const CASH_IN_AMOUNT = 20_000;

// ───────────────────────────── PRNG ─────────────────────────────

/** mulberry32: small, fast, deterministic. */
function makeRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** Integer in [lo, hi]. */
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => {
      if (xs.length === 0) throw new Error('demo history: pick from an empty list');
      return xs[Math.floor(next() * xs.length)] as T;
    },
    chance: (p: number) => next() < p,
  };
}
type Rng = ReturnType<typeof makeRng>;

/** Per-date seed: the base seed (default DEMO_HISTORY_SEED) mixed with the day number (FNV-style). */
function daySeed(dayNumber: number, base: number): number {
  let h = base >>> 0;
  h = Math.imul(h ^ dayNumber, 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  return h;
}

// ───────────────────────────── dates ─────────────────────────────

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function dateParts(date: string): [number, number, number] {
  const m = DATE_RE.exec(date);
  if (!m) throw new RangeError(`demo history: expected YYYY-MM-DD, got '${date}'`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d)
    throw new RangeError(`demo history: not a calendar date '${date}'`);
  return [y, mo, d];
}

function addDays(date: string, n: number): string {
  const [y, m, d] = dateParts(date);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function dayNumber(date: string): number {
  const [y, m, d] = dateParts(date);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** 0 = Sunday … 4 = Thursday, 5 = Friday (the Saudi weekend peak). */
function weekday(date: string): number {
  const [y, m, d] = dateParts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * UTC epoch ms of local midnight of `date` in `timeZone` (offset taken at local noon; the demo
 * zone Asia/Riyadh has no DST). Uses the shared, Intl-based localDateTimeParts.
 */
function localMidnightMs(date: string, timeZone: string): number {
  const [y, m, d] = dateParts(date);
  const noonUtc = Date.UTC(y, m - 1, d, 12, 0, 0);
  const p = localDateTimeParts(new Date(noonUtc), timeZone);
  const [py, pm, pd] = dateParts(p.date);
  const [hh, mi, ss] = p.time.split(':').map(Number) as [number, number, number];
  const wallMs = Date.UTC(py, pm - 1, pd, hh, mi, ss);
  const offset = wallMs - noonUtc;
  return Date.UTC(y, m - 1, d) - offset;
}

const iso = (ms: number) => new Date(ms).toISOString();

// ───────────────────────────── catalog ─────────────────────────────

type SellableItem = { item: ItemDto; groups: ModifierGroupWithModifiers[] };

interface Ctx {
  input: DemoHistoryInput;
  /** Resolved M13 params (defaults applied). */
  days: number;
  prngSeed: number;
  volumeBp: number;
  seller: { name: string; vatNumber: string };
  mains: SellableItem[];
  others: SellableItem[];
  all: SellableItem[];
}

function prepare(input: DemoHistoryInput): Ctx {
  const codes: readonly string[] = [DEMO_HISTORY_DEVICE_CODE, DEMO_HISTORY_BRANCH2_DEVICE_CODE];
  if (!codes.includes(input.device.code))
    throw new Error(`demo history: device code must be one of ${codes.join(', ')}`);
  const days = input.days ?? DEMO_HISTORY_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > 366)
    throw new RangeError(`demo history: days must be an integer 1…366, got ${days}`);
  const prngSeed = input.prngSeed ?? DEMO_HISTORY_SEED;
  if (!Number.isInteger(prngSeed) || prngSeed < 0 || prngSeed > 0xffff_ffff)
    throw new RangeError(`demo history: prngSeed must be a uint32, got ${prngSeed}`);
  const volumeBp = input.volumeBp ?? FULL_VOLUME_BP;
  if (!Number.isInteger(volumeBp) || volumeBp < 1 || volumeBp > 100_000)
    throw new RangeError(`demo history: volumeBp must be an integer 1…100000, got ${volumeBp}`);
  if (!input.tenant.vatNumber) throw new Error('demo history: the tenant has no VAT number');
  if (input.cashierIds.length === 0) throw new Error('demo history: no cashier');
  dateParts(input.today);

  const groupsById = new Map(input.modifierGroups.map((g) => [g.id, g]));
  const all: SellableItem[] = [];
  const items = input.items
    .filter((it) => it.isActive && it.price > 0)
    .sort((a, b) => a.sortOrder - b.sortOrder || cmp(a.id, b.id));
  for (const item of items) {
    const groups = input.itemModifierGroups
      .filter((l) => l.itemId === item.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || cmp(a.groupId, b.groupId))
      .map((l) => groupsById.get(l.groupId))
      .filter((g): g is ModifierGroupWithModifiers => g !== undefined);
    // An item whose required group cannot be satisfied is not sellable (skip it).
    if (groups.some((g) => g.modifiers.filter((m) => m.isActive).length < g.minSelect)) continue;
    all.push({ item, groups });
  }
  if (all.length === 0) throw new Error('demo history: no sellable item');
  const mains = all.filter((s) => s.item.price >= MAIN_MIN_PRICE);
  const others = all.filter((s) => s.item.price < MAIN_MIN_PRICE);
  return {
    input,
    days,
    prngSeed,
    volumeBp,
    seller: { name: input.tenant.nameAr, vatNumber: input.tenant.vatNumber },
    mains: mains.length > 0 ? mains : all,
    others: others.length > 0 ? others : all,
    all,
  };
}

/** max(1, round_half_up(count × bp / 10000)), integers only; bp = 10000 returns count unchanged. */
export function scaleVolume(count: number, bp: number): number {
  return Math.max(1, Math.floor((count * bp + FULL_VOLUME_BP / 2) / FULL_VOLUME_BP));
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Offered (active) modifiers of a group in display order, as the modifier sheet shows them. */
function offered(g: ModifierGroupWithModifiers) {
  return g.modifiers
    .filter((m) => m.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder || cmp(a.id, b.id));
}

/**
 * A realistic, VALID selection: start from the defaults, sometimes switch a single group's choice,
 * sometimes add multi-group extras (≤ maxSelect), always meet minSelect. Falls back to the
 * defaults (then to the first offered modifiers) if a pick would be invalid.
 */
function pickModifiers(r: Rng, groups: readonly ModifierGroupWithModifiers[]): string[] {
  const out: string[] = [];
  for (const g of groups) {
    const mods = offered(g);
    const defaults = defaultModifierSelection([g]);
    if (g.selection === 'single') {
      if (mods.length === 0) continue;
      let choice = defaults[0];
      if (choice === undefined || r.chance(0.35)) {
        if (choice !== undefined || g.minSelect > 0 || r.chance(0.3)) choice = r.pick(mods).id;
      }
      if (choice !== undefined) out.push(choice);
    } else {
      const chosen = new Set(defaults);
      const max = Math.max(0, g.maxSelect);
      for (const m of mods)
        if (chosen.size < max && !chosen.has(m.id) && r.chance(0.15)) chosen.add(m.id);
      for (const m of mods) if (chosen.size < g.minSelect) chosen.add(m.id);
      out.push(...mods.filter((m) => chosen.has(m.id)).map((m) => m.id));
    }
  }
  if (modifierSelectionIssues(groups, out).length === 0) return out;
  const fallback = defaultModifierSelection(groups);
  for (const g of groups) {
    const have = offered(g).filter((m) => fallback.includes(m.id)).length;
    for (const m of offered(g).slice(0, Math.max(0, g.minSelect - have))) fallback.push(m.id);
  }
  return fallback;
}

// ───────────────────────────── one day ─────────────────────────────

type PaymentMode = 'card' | 'cash' | 'split';

interface OrderSpec {
  type: OrderType;
  createdMs: number;
  paidMs: number;
  mode: PaymentMode;
  discounted: boolean;
  ticketNo: number;
}

interface SettledOrder {
  aggregate: OrderAggregate;
  invoice: InvoiceDto;
  payments: PaymentDto[];
}

type DayEvent =
  | { kind: 'settle'; ms: number; spec: OrderSpec }
  | { kind: 'refund'; ms: number; spec: OrderSpec; reason: string }
  | { kind: 'cash_out'; ms: number; amount: number; reason: string }
  | { kind: 'cash_in'; ms: number; amount: number; reason: string };

const EVENT_RANK: Record<DayEvent['kind'], number> = {
  cash_in: 0,
  cash_out: 1,
  settle: 2,
  refund: 3,
};

function planDay(
  ctx: Ctx,
  dayIndex: number,
  businessDate: string,
  startChain: InvoiceChainState,
): { day: DemoHistoryDay; chain: InvoiceChainState } {
  const { input } = ctx;
  // Two streams: `r` drives the orders (so a date's sales never depend on the day index), `rp`
  // drives the index-based patterns (refund, cash movements) and the open/close times.
  const seed = daySeed(dayNumber(businessDate), ctx.prngSeed);
  const r = makeRng(seed);
  const rp = makeRng(seed ^ 0x9e3779b9);
  const midnight = localMidnightMs(businessDate, input.timeZone);
  const t = (minute: number, second = 0) => midnight + minute * MIN + second * 1000;
  const n = input.cashierIds.length;
  const morning = input.cashierIds[dayIndex % n] as string;
  const evening = input.cashierIds[(dayIndex + 1) % n] as string;
  const cashierAt = (ms: number) => (ms < t(at(17, 0)) ? morning : evening);
  const { id: branchId } = input.branch;
  const deviceId = input.device.id;

  // ── order specs (times, type, payment, discount) ──
  const wd = weekday(businessDate);
  const drawn = wd === 4 || wd === 5 ? r.int(32, 40) : r.int(22, 30);
  const count = scaleVolume(drawn, ctx.volumeBp);
  const specs: OrderSpec[] = [];
  for (let k = 0; k < count; k++) {
    const bucket = r.next();
    const createdMin =
      bucket < 0.4
        ? r.int(at(12, 30), at(15, 30))
        : bucket < 0.85
          ? r.int(at(19, 0), at(23, 0))
          : r.chance(0.4)
            ? r.int(at(11, 15), at(12, 29))
            : r.int(at(15, 31), at(18, 59));
    const createdMs = t(createdMin, r.int(0, 59));
    const typeRoll = r.next();
    let type: OrderType = typeRoll < 0.45 ? 'dine_in' : typeRoll < 0.85 ? 'takeaway' : 'delivery';
    if (type === 'dine_in' && input.tables.length === 0) type = 'takeaway';
    const paidMs =
      type === 'dine_in'
        ? Math.min(createdMs + r.int(25, 55) * MIN + r.int(0, 59) * 1000, t(LAST_DINE_IN_PAY))
        : createdMs + r.int(1, 3) * MIN + r.int(0, 59) * 1000;
    const payRoll = r.next();
    const mode: PaymentMode = payRoll < 0.6 ? 'card' : payRoll < 0.9 ? 'cash' : 'split';
    specs.push({ type, createdMs, paidMs, mode, discounted: r.chance(0.08), ticketNo: 0 });
  }
  // Ticket numbers follow the order of creation (meta.ticketSeq, reset per shift).
  [...specs]
    .sort((a, b) => a.createdMs - b.createdMs)
    .forEach((s, i) => {
      s.ticketNo = i + 1;
    });

  // ── the day's timeline ──
  const events: DayEvent[] = specs.map((spec) => ({ kind: 'settle', ms: spec.paidMs, spec }));
  if (isRefundDay(dayIndex)) {
    const candidates = specs
      .filter((s) => s.paidMs <= t(at(22, 0)))
      .sort((a, b) => a.ticketNo - b.ticketNo);
    if (candidates.length > 0) {
      const spec = rp.pick(candidates);
      events.push({
        kind: 'refund',
        ms: spec.paidMs + rp.int(10, 60) * MIN + rp.int(0, 59) * 1000,
        spec,
        reason: rp.pick(REFUND_REASONS),
      });
    }
  }
  if (isCashOutDay(dayIndex))
    events.push({
      kind: 'cash_out',
      ms: t(rp.int(at(16, 0), at(17, 30)), rp.int(0, 59)),
      amount: rp.pick(CASH_OUT_AMOUNTS),
      reason: rp.pick(CASH_OUT_REASONS),
    });
  if (isCashInDay(dayIndex))
    events.push({
      kind: 'cash_in',
      ms: t(rp.int(at(18, 0), at(18, 30)), rp.int(0, 59)),
      amount: CASH_IN_AMOUNT,
      reason: CASH_IN_REASON,
    });
  events.sort(
    (a, b) =>
      a.ms - b.ms ||
      EVENT_RANK[a.kind] - EVENT_RANK[b.kind] ||
      ('spec' in a && 'spec' in b ? a.spec.ticketNo - b.spec.ticketNo : 0),
  );

  // ── shift.open ──
  const ops: SyncOp[] = [];
  const kitchen: DemoHistoryKitchenStamp[] = [];
  const openedMs = t(OPEN_MIN + rp.int(0, 4), rp.int(0, 59));
  const openedAt = iso(openedMs);
  if (businessDateOf(openedAt, input.timeZone) !== businessDate)
    throw new Error(`demo history: shift of ${businessDate} opens on another business date`);
  const shiftId = input.newId();
  ops.push({
    opId: input.newId(),
    clientTs: openedAt,
    entity: 'shift',
    action: 'open',
    payload: {
      id: shiftId,
      businessDate,
      openedBy: morning,
      openedAt,
      openingFloat: OPENING_FLOAT,
    },
  });

  // Rows of this shift (what the POS would hold in Dexie), for expectedCash and the Z report.
  const orders = new Map<OrderSpec, SettledOrder>();
  const invoices: InvoiceDto[] = [];
  const payments: PaymentDto[] = [];
  const movements: CashMovementDto[] = [];
  let chain = startChain;

  const rowCommon = { branchId, deviceId, shiftId, businessDate };

  for (const ev of events) {
    const ts = iso(ev.ms);
    if (ev.kind === 'settle') {
      const sale = buildSale(ctx, r, ev.spec, rowCommon, cashierAt, chain, kitchen);
      chain = sale.chain;
      orders.set(ev.spec, sale.settled);
      invoices.push(sale.settled.invoice);
      payments.push(...sale.settled.payments);
      ops.push({
        opId: input.newId(),
        clientTs: ts,
        entity: 'order',
        action: 'settle',
        payload: {
          order: sale.settled.aggregate.order,
          lines: sale.settled.aggregate.lines,
          payments: sale.settled.payments,
          invoice: sale.settled.invoice,
        },
      });
    } else if (ev.kind === 'refund') {
      const original = orders.get(ev.spec);
      if (!original) throw new Error('demo history: refund before its sale');
      const order: OrderDto = {
        ...original.aggregate.order,
        status: 'refunded',
        version: original.aggregate.order.version + 1,
      };
      const creditNoteId = input.newId();
      const receivedBy = cashierAt(ev.ms);
      const refunds: PaymentDto[] = planRefundPayments(original.payments).map((p) => ({
        id: input.newId(),
        ...rowCommon,
        orderId: order.id,
        invoiceId: creditNoteId,
        kind: 'refund',
        method: p.method,
        amount: p.amount,
        tendered: null,
        changeGiven: null,
        reference: null,
        receivedBy,
        createdAt: ts,
      }));
      const issued = issueInvoice(chain, {
        id: creditNoteId,
        type: 'credit_note',
        device: { id: deviceId, code: input.device.code },
        branchId,
        shiftId,
        businessDate,
        issuedAt: ts,
        seller: ctx.seller,
        aggregate: { order, lines: original.aggregate.lines },
        payments: refunds,
        receivedBy,
        credit: {
          originalInvoiceId: original.invoice.id,
          reason: ev.reason,
          approvedBy: input.managerId,
        },
      });
      chain = issued.nextChainState;
      original.aggregate = { order, lines: original.aggregate.lines };
      invoices.push(issued.invoice);
      payments.push(...refunds);
      ops.push({
        opId: input.newId(),
        clientTs: ts,
        entity: 'order',
        action: 'refund',
        payload: {
          orderId: order.id,
          orderVersion: order.version,
          invoice: issued.invoice,
          payments: refunds,
        },
      });
    } else {
      const drawer = expectedCash({
        shiftId,
        openingFloat: OPENING_FLOAT,
        payments,
        cashMovements: movements,
      });
      // A cash-out may not exceed the drawer (CASH_OUT_EXCEEDS_DRAWER on the POS).
      const amount = ev.kind === 'cash_out' ? Math.min(ev.amount, drawer) : ev.amount;
      if (amount <= 0) continue;
      const movement: CashMovementDto = {
        id: input.newId(),
        ...rowCommon,
        userId: cashierAt(ev.ms),
        type: ev.kind === 'cash_out' ? 'out' : 'in',
        amount,
        reason: ev.reason,
        approvedBy: ev.kind === 'cash_out' ? input.managerId : null,
        createdAt: ts,
      };
      movements.push(movement);
      const { branchId: _b, deviceId: _d, ...payload } = movement;
      ops.push({
        opId: input.newId(),
        clientTs: ts,
        entity: 'cash_movement',
        action: 'create',
        payload,
      });
    }
  }

  // ── shift.close (blind count; Z computed over exactly these rows) ──
  const closedAt = iso(t(CLOSE_MIN, rp.int(0, 59)));
  const expected = expectedCash({
    shiftId,
    openingFloat: OPENING_FLOAT,
    payments,
    cashMovements: movements,
  });
  const variance = VARIANCE_DAYS[dayIndex] ?? 0;
  const countedCash = Math.max(0, expected + variance);
  const closeApprovedBy = countedCash !== expected ? input.managerId : null;
  const zSummary = computeShiftReport({
    kind: 'z',
    shift: {
      id: shiftId,
      branchId,
      deviceId,
      businessDate,
      openedAt,
      openedBy: morning,
      openingFloat: OPENING_FLOAT,
    },
    deviceCode: input.device.code,
    orders: [...orders.values()].map((o) => o.aggregate.order),
    invoices,
    payments,
    cashMovements: movements,
    users: input.userNames ?? new Map(),
    generatedAt: closedAt,
    close: { closedBy: evening, closedAt, countedCash, closeApprovedBy },
  });
  ops.push({
    opId: input.newId(),
    clientTs: closedAt,
    entity: 'shift',
    action: 'close',
    payload: {
      id: shiftId,
      closedBy: evening,
      closedAt,
      expectedCash: zSummary.cash.expected,
      countedCash,
      variance: zSummary.cash.variance ?? 0,
      closeApprovedBy,
      zSummary,
      version: 2,
    },
  });

  return { day: { businessDate, ops, kitchen }, chain };
}

/** One paid order: lines, totals, payments and its simplified invoice (next counter). */
function buildSale(
  ctx: Ctx,
  r: Rng,
  spec: OrderSpec,
  row: { branchId: string; deviceId: string; shiftId: string; businessDate: string },
  cashierAt: (ms: number) => string,
  chain: InvoiceChainState,
  kitchen: DemoHistoryKitchenStamp[],
): { settled: SettledOrder; chain: InvoiceChainState } {
  const { input } = ctx;
  const orderId = input.newId();
  const createdAt = iso(spec.createdMs);
  const sentMs = spec.createdMs + 60_000;
  const sentAt = iso(sentMs);
  const paidAt = iso(spec.paidMs);

  // ── lines ──
  const lineRoll = r.next();
  let nLines = lineRoll < 0.25 ? 1 : lineRoll < 0.6 ? 2 : lineRoll < 0.85 ? 3 : 4;
  if (spec.type === 'dine_in' && nLines < 4 && r.chance(0.3)) nLines += 1;
  const drafts: OrderLineDraft[] = [];
  for (let lineNo = 1; lineNo <= nLines; lineNo++) {
    const pool = lineNo === 1 ? ctx.mains : r.chance(0.6) ? ctx.others : ctx.all;
    const { item, groups } = r.pick(pool);
    const qty = r.chance(0.75) ? 1 : r.int(2, 3);
    const draft = buildOrderLineDraft({
      id: input.newId(),
      lineNo,
      item,
      groups,
      selectedModifierIds: pickModifiers(r, groups),
      qty,
      note: r.chance(0.08) ? r.pick(LINE_NOTES) : null,
      createdAt,
      newId: input.newId,
    });
    drafts.push({ ...draft, kitchenStatus: 'new', sentAt });
    const preparingMs = sentMs + r.int(1, 3) * MIN + r.int(0, 59) * 1000;
    const readyMs = preparingMs + r.int(6, 15) * MIN;
    const servedMs = readyMs + r.int(1, 4) * MIN;
    kitchen.push({
      lineId: draft.id,
      preparingAt: iso(preparingMs),
      readyAt: iso(readyMs),
      servedAt: iso(servedMs),
    });
  }

  // ── header ──
  const createdBy = cashierAt(spec.createdMs);
  const preset = DISCOUNT_REASON_PRESETS.find((p) => p.key === r.pick(DISCOUNT_PRESET_KEYS));
  const dineIn = spec.type === 'dine_in';
  const delivery = spec.type === 'delivery';
  const base: OrderBase = {
    id: orderId,
    ...row,
    ticketNo: spec.ticketNo,
    type: spec.type,
    status: 'paid',
    tableId: dineIn ? r.pick(input.tables).id : null,
    guests: dineIn ? r.int(1, 5) : null,
    customerName: delivery ? r.pick(DELIVERY_NAMES) : null,
    customerPhone: delivery ? `05${String(r.int(0, 99_999_999)).padStart(8, '0')}` : null,
    note: null,
    createdBy,
    discountType: spec.discounted ? 'percent' : null,
    discountValue: spec.discounted ? ORDER_DISCOUNT_BP : null,
    // X4: a preset reason, stored as its Arabic label (the default UI language).
    discountReason: spec.discounted ? (preset?.ar ?? DISCOUNT_REASON_PRESETS[0].ar) : null,
    discountApprovedBy: null,
    sentAt,
    billedAt: dineIn ? iso(spec.paidMs - 2 * MIN) : null,
    paidAt,
    cancelledAt: null,
    cancelReason: null,
    cancelApprovedBy: null,
    createdAt,
    // dine-in: saved + sent (1), billed (2), paid (3); takeaway/delivery: saved (1), paid (2)
    version: dineIn ? 3 : 2,
  };
  let aggregate = recomputeOrder(base, drafts);
  // 10 % is at the default threshold (no approval); a stricter tenant setting gets the manager.
  if (requiresManagerApproval(aggregate.order, input.tenant.discountApprovalBp))
    aggregate = recomputeOrder({ ...base, discountApprovedBy: input.managerId }, drafts);
  const total = aggregate.order.total;

  // ── payments (planPayments: Σ = total; change only from cash) ──
  const tenders: TenderInput[] = [];
  const cardRef = () => String(r.int(0, 9999)).padStart(4, '0');
  const cashTender = (due: number) => {
    const options = suggestCashTenders(due).slice(0, 4);
    return r.chance(0.3) ? due : r.pick(options.length > 1 ? options.slice(1) : options);
  };
  if (spec.mode === 'split' && total >= 4000) {
    const card = Math.max(1000, Math.floor((total * r.int(30, 70)) / 100 / 1000) * 1000);
    tenders.push({ method: 'card', amount: card, reference: cardRef() });
    tenders.push({ method: 'cash', amount: cashTender(total - card) });
  } else if (spec.mode === 'cash') {
    tenders.push({ method: 'cash', amount: cashTender(total) });
  } else {
    tenders.push({ method: 'card', amount: total, reference: cardRef() });
  }
  const plan = planPayments(total, tenders);
  if (!plan.complete) throw new Error(`demo history: payment plan incomplete (${plan.issues})`);
  const invoiceId = input.newId();
  const receivedBy = cashierAt(spec.paidMs);
  const payments: PaymentDto[] = plan.payments.map((p) => ({
    id: input.newId(),
    ...row,
    orderId,
    invoiceId,
    kind: 'payment',
    method: p.method,
    amount: p.amount,
    tendered: p.method === 'cash' ? p.tendered : null,
    changeGiven: p.method === 'cash' ? p.changeGiven : null,
    reference: p.method === 'card' ? p.reference : null,
    receivedBy,
    createdAt: paidAt,
  }));
  const issued = issueInvoice(chain, {
    id: invoiceId,
    type: 'simplified',
    device: { id: row.deviceId, code: input.device.code },
    branchId: row.branchId,
    shiftId: row.shiftId,
    businessDate: row.businessDate,
    issuedAt: paidAt,
    seller: ctx.seller,
    aggregate,
    payments,
    receivedBy,
    credit: null,
  });
  return {
    settled: { aggregate, invoice: issued.invoice, payments },
    chain: issued.nextChainState,
  };
}
