import {
  DEFAULT_PIH,
  buildOrderLineDraft,
  issueInvoice,
  newId,
  orderDiscountBase,
  planPayments,
  recomputeOrder,
  type InvoiceChainState,
  type ItemDto,
  type ModifierDto,
  type ModifierGroupDto,
  type OrderBase,
  type OrderLineDraft,
  type TenderInput,
} from '@diyaf/shared';
import { json } from './m1-helpers';
import {
  BUSINESS_DATE,
  SELLER_VAT,
  nowIso,
  op,
  type Fixture,
  type Op,
  type PosDevice,
} from './m2-helpers';

/** Deterministic PRNG (mulberry32) so a failing seed reproduces. */
export function rng(seed: number) {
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
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    chance: (p: number) => next() < p,
  };
}
export type Rng = ReturnType<typeof rng>;

export type GroupWithMods = ModifierGroupDto & { modifiers: ModifierDto[] };
export interface RandomCatalog {
  items: { item: ItemDto; groups: GroupWithMods[] }[];
}

/** Items with awkward prices (rounding-prone) and a required single + optional multi modifier group. */
export async function createRandomCatalog(f: Fixture): Promise<RandomCatalog> {
  const cat = json(await f.A.post('/categories', { nameAr: 'عشوائي', nameEn: 'Random' }));
  const mkGroup = async (
    name: string,
    selection: 'single' | 'multi',
    min: number,
    max: number,
    deltas: number[],
  ): Promise<GroupWithMods> => {
    const g = json<ModifierGroupDto>(
      await f.A.post('/modifier-groups', {
        nameAr: name,
        nameEn: name,
        selection,
        minSelect: min,
        maxSelect: max,
      }),
    );
    const modifiers: ModifierDto[] = [];
    for (const [i, d] of deltas.entries())
      modifiers.push(
        json<ModifierDto>(
          await f.A.post(`/modifier-groups/${g.id}/modifiers`, {
            nameAr: `${name}${i}`,
            nameEn: `${name}${i}`,
            priceDelta: d,
            ...(selection === 'single' && i === 0 ? { isDefault: true } : {}),
          }),
        ),
      );
    return { ...g, modifiers };
  };
  const portion = await mkGroup('Portion', 'single', 1, 1, [0, 1833, 4217]);
  const extras = await mkGroup('Extras', 'multi', 0, 3, [1, 99, 333, 800, 1250]);
  const prices = [150, 333, 999, 1499, 2750, 3333, 3599, 9999];
  const items: RandomCatalog['items'] = [];
  for (const [i, price] of prices.entries()) {
    const item = json<ItemDto>(
      await f.A.post('/items', {
        categoryId: cat.id,
        nameAr: `صنف${i}`,
        nameEn: `Item${i}`,
        price,
      }),
    );
    const groups = i % 3 === 0 ? [] : i % 3 === 1 ? [portion, extras] : [extras];
    const put = await f.A.put(`/items/${item.id}/modifier-groups`, {
      groups: groups.map((g, k) => ({ groupId: g.id, sortOrder: k })),
    });
    if (put.statusCode !== 200) throw new Error(`link groups: ${put.statusCode} ${put.body}`);
    items.push({ item, groups });
  }
  return { items };
}

export interface BuiltSale {
  /** The order.settle op. */
  op: Op;
  invoiceId: string;
  orderId: string;
  total: number;
  /** Σ tendered (cash) + card amounts, and the change handed back. */
  paidIn: number;
  change: number;
  nextChain: InvoiceChainState;
  discounted: boolean;
}

/** A random cart built ONLY with shared functions, issued + settled on `dev`'s chain. */
export function buildRandomSale(
  r: Rng,
  f: Fixture,
  cat: RandomCatalog,
  dev: PosDevice,
  shiftId: string,
  chain: InvoiceChainState,
  ticketNo: number,
): BuiltSale {
  const orderId = newId();
  const now = nowIso();
  const lines: OrderLineDraft[] = [];
  const nLines = r.int(1, 5);
  for (let n = 1; n <= nLines; n++) {
    const { item, groups } = r.pick(cat.items);
    const sel: string[] = [];
    for (const g of groups) {
      const mods = g.modifiers;
      if (g.selection === 'single') sel.push(r.pick(mods).id);
      else
        for (const m of mods)
          if (sel.filter((x) => mods.some((y) => y.id === x)).length < g.maxSelect && r.chance(0.4))
            sel.push(m.id);
    }
    const d = buildOrderLineDraft({
      id: newId(),
      lineNo: n,
      item,
      groups,
      selectedModifierIds: sel,
      qty: r.chance(0.2) ? r.int(10, 40) : r.int(1, 6),
      note: null,
      createdAt: now,
      newId,
    });
    const draft: OrderLineDraft = { ...d, kitchenStatus: 'new', sentAt: now };
    if (r.chance(0.3)) {
      // gross of this line (unit + modifiers) * qty, to bound the discount
      const unit = item.price + d.modifiers.reduce((s, m) => s + m.priceDelta * m.qty, 0);
      const gross = unit * d.qty;
      if (r.chance(0.5)) {
        draft.discountType = 'percent';
        draft.discountValue = r.int(1, 9999);
      } else {
        draft.discountType = 'amount';
        draft.discountValue = r.int(1, Math.max(1, gross - 1));
      }
      draft.discountReason = 'promo';
    }
    lines.push(draft);
  }

  const header = {
    discountType: null as 'percent' | 'amount' | null,
    discountValue: null as number | null,
  };
  if (r.chance(0.4)) {
    const base = orderDiscountBase(lines);
    if (r.chance(0.5)) {
      header.discountType = 'percent';
      header.discountValue = r.int(1, 5000);
    } else if (base > 1) {
      header.discountType = 'amount';
      header.discountValue = r.int(1, Math.max(1, Math.floor(base / 2)));
    }
  }
  const hasDiscount = lines.some((l) => l.discountType) || header.discountType !== null;
  const base: OrderBase = {
    id: orderId,
    branchId: f.tenant.branchId,
    deviceId: dev.id,
    shiftId,
    ticketNo,
    type: 'takeaway',
    status: 'paid',
    tableId: null,
    guests: null,
    customerName: null,
    customerPhone: null,
    note: null,
    createdBy: f.tenant.cashierId,
    discountType: header.discountType,
    discountValue: header.discountValue,
    discountReason: header.discountType ? 'promo' : null,
    discountApprovedBy: hasDiscount ? f.managerId : null,
    sentAt: now,
    billedAt: null,
    paidAt: now,
    cancelledAt: null,
    cancelReason: null,
    cancelApprovedBy: null,
    businessDate: BUSINESS_DATE,
    createdAt: now,
    version: 2,
  };
  const agg = recomputeOrder(base, lines);
  const total = agg.order.total;

  // payment: cash exact, cash with change, card, or split
  const mode = r.int(0, 3);
  const tenders: TenderInput[] = [];
  if (mode === 0) tenders.push({ method: 'cash', amount: total });
  else if (mode === 1) tenders.push({ method: 'cash', amount: total + r.int(1, 10000) });
  else if (mode === 2) tenders.push({ method: 'card', amount: total, reference: '1234' });
  else {
    const card = r.int(1, Math.max(1, total - 1));
    tenders.push({ method: 'card', amount: Math.min(card, total) });
    tenders.push({ method: 'cash', amount: total - Math.min(card, total) + r.int(0, 500) });
  }
  const plan = planPayments(
    total,
    tenders.filter((t) => t.amount > 0),
  );
  if (!plan.complete)
    throw new Error(`plan incomplete: ${JSON.stringify({ total, tenders, plan })}`);

  const invoiceId = newId();
  const payments = plan.payments.map((p) => ({
    id: newId(),
    branchId: f.tenant.branchId,
    deviceId: dev.id,
    shiftId,
    orderId,
    invoiceId,
    kind: 'payment' as const,
    method: p.method,
    amount: p.amount,
    tendered: p.tendered,
    changeGiven: p.changeGiven,
    reference: p.reference,
    receivedBy: f.tenant.cashierId,
    businessDate: BUSINESS_DATE,
    createdAt: now,
  }));
  const { invoice, nextChainState } = issueInvoice(chain, {
    id: invoiceId,
    type: 'simplified',
    device: { id: dev.id, code: dev.code },
    branchId: f.tenant.branchId,
    shiftId,
    businessDate: BUSINESS_DATE,
    issuedAt: now,
    seller: { name: 'مطعم', vatNumber: SELLER_VAT },
    aggregate: agg,
    payments: payments.map((p) => ({ id: p.id, method: p.method, amount: p.amount })),
    receivedBy: f.tenant.cashierId,
    credit: null,
  });
  return {
    op: op('order', 'settle', { order: agg.order, lines: agg.lines, payments, invoice }),
    invoiceId,
    orderId,
    total,
    paidIn: payments.reduce((s, p) => s + (p.tendered ?? p.amount), 0),
    change: payments.reduce((s, p) => s + (p.changeGiven ?? 0), 0),
    nextChain: nextChainState,
    discounted: hasDiscount,
  };
}

export const EMPTY_CHAIN: InvoiceChainState = { lastCounter: 0, lastHash: DEFAULT_PIH };
