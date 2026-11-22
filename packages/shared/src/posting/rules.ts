import { VAT_RATE_BP, type JournalSourceType, type PaidFrom } from '../constants';
import type { Halalas } from '../money';
import { splitVatInclusive } from '../vat';
import { businessDateDayNumber } from '../schemas/common';
import type { CashMovementDto, OrderLineDto, PaymentDto } from '../schemas/sales';
import type { PostingAccountKey } from './chart-of-accounts';

/*
 * Journal posting rules (M4.0 contract; M4.1 accounting-zatca-specialist implements the stubs).
 * ARCHITECTURE §8 and §13.2. Pure and synchronous: the server (apps/api/src/services/posting.ts)
 * loads the source rows, calls buildJournalEntry inside the same DB transaction, resolves account
 * keys to ids and inserts the entry ON CONFLICT (tenant_id, source_type, source_id) DO NOTHING.
 * The client never posts.
 *
 * Rules every draft obeys (asserted by assertBalancedEntry before returning):
 *  - Σ debit = Σ credit = draft.total > 0. All amounts are safe non-negative integers.
 *  - Each line has exactly one non-zero side (DB CHECK journal_lines_amount_check); zero lines are
 *    dropped; lines with the same account AND side are merged (one line per account per side).
 *  - Line order is fixed by each rule (debits first, then credits, in the order documented below);
 *    lineNo = 1..n in that order.
 *  - Nothing to post (every amount 0, e.g. a zero amount or a shift variance of 0) → null (no
 *    entry; postEvent returns PostingOutcome { status: 'empty' }).
 *  - Errors: a bad input amount or date → PostingError('INCONSISTENT_INPUT'); 'UNBALANCED' comes
 *    only from assertBalancedEntry (see the validation policy below).
 *  - entryDate is the source's business date (invoice/credit note/cash movement/shift businessDate,
 *    expense expenseDate; a reversal keeps the original's entryDate, decision #101; opening_balance
 *    the input entryDate).
 *  - memo is a neutral reference, never translated text (the UI translates sourceType):
 *    sale/refund → invoiceNumber; cash_in/out → reason; shift_* → '<deviceCode> <businessDate>';
 *    expense → description; reversal → the original's memo; opening_balance → input memo (seed:
 *    null). Line memos are null in M4.
 */

// ───────────────────────────── draft shape ─────────────────────────────

/** System accounts by key; chosen accounts (expense category, reversal lines) by id. */
export type AccountRef = { key: PostingAccountKey } | { id: string };

export type JournalLineDraft = {
  lineNo: number;
  account: AccountRef;
  debit: Halalas;
  credit: Halalas;
  memo: string | null;
};

export type JournalEntryDraft = {
  sourceType: JournalSourceType;
  /** invoice id / credit-note id / cash movement id / shift id / expense id (reversal: the original's sourceId; opening_balance: input id). */
  sourceId: string;
  /** The source row's branch (never the caller's). */
  branchId: string;
  /** YYYY-MM-DD. */
  entryDate: string;
  memo: string | null;
  /** reversal only: the reversed journal_entries.id; else null. */
  reversesEntryId: string | null;
  /** Σ debits (= Σ credits). */
  total: Halalas;
  lines: JournalLineDraft[];
};

// ───────────────────────────── event inputs ─────────────────────────────

/** Header fields of a fiscal document (invoices row). */
export type PostingDocument = {
  id: string;
  branchId: string;
  businessDate: string;
  invoiceNumber: string;
  grossTotal: Halalas;
  discountTotal: Halalas;
  total: Halalas;
  vatTotal: Halalas;
  netTotal: Halalas;
};

/** A live order line of the invoiced order (order_lines with deleted_at IS NULL). */
export type SalePostingLine = Pick<OrderLineDto, 'gross' | 'total' | 'net' | 'vat' | 'vatRateBp'>;

/** A payment row of THIS document (payments.invoice_id = document id). */
export type PostingPayment = Pick<PaymentDto, 'kind' | 'method' | 'amount'>;

/** Simplified invoice. lines: Σ gross/total/net/vat must equal the header; payments kind 'payment'. */
export type SalePostingInput = PostingDocument & {
  lines: readonly SalePostingLine[];
  payments: readonly PostingPayment[];
};

/** Credit note (full refund). payments: kind 'refund' rows of the credit note. */
export type RefundPostingInput = PostingDocument & {
  payments: readonly PostingPayment[];
};

export type CashMovementPostingInput = Pick<
  CashMovementDto,
  'id' | 'branchId' | 'businessDate' | 'type' | 'amount' | 'reason'
>;

/** shifts row + devices.code. countedCash/variance are null while the shift is open. */
export type ShiftPostingInput = {
  id: string;
  branchId: string;
  businessDate: string;
  deviceCode: string;
  openingFloat: Halalas;
  countedCash: Halalas | null;
  /** counted − expected (signed). */
  variance: number | null;
};

export type ExpensePostingInput = {
  id: string;
  branchId: string;
  expenseDate: string;
  /** The expense category account (expense type, postable). */
  accountId: string;
  description: string;
  total: Halalas;
  vatAmount: Halalas;
  netAmount: Halalas;
  paidFrom: PaidFrom;
};

/** The stored entry being reversed (journal_entries row + its lines by lineNo). */
export type ReversalPostingInput = {
  id: string;
  sourceType: Exclude<JournalSourceType, 'reversal'>;
  sourceId: string;
  branchId: string;
  entryDate: string;
  memo: string | null;
  lines: readonly { accountId: string; debit: Halalas; credit: Halalas; memo: string | null }[];
};

/**
 * Accounts an opening-balance line may reference by KEY (M4.5, decision #112; the demo seed).
 * Deliberately not cash_on_hand (POS drawers net to zero per closed shift, #99), not
 * opening_equity (the rule adds that line itself), and no P&L account. M14 (#162) widens
 * OpeningBalanceLine.account to `| { id }`: the server validates id accounts with shared
 * isOpeningBalanceAccount (posting/opening-balance.ts) before posting; the rule cannot see types.
 */
export const OPENING_BALANCE_ACCOUNT_KEYS = [
  'petty_cash',
  'bank',
] as const satisfies readonly PostingAccountKey[];
export type OpeningBalanceAccountKey = (typeof OPENING_BALANCE_ACCOUNT_KEYS)[number];

/**
 * One opening balance: exactly one side > 0 (an overdrawn bank is a credit); both 0 → dropped.
 * M14 (#162): `{ id }` = any account the server validated with isOpeningBalanceAccount.
 */
export type OpeningBalanceLine = {
  account: { key: OpeningBalanceAccountKey } | { id: string };
  debit: Halalas;
  credit: Halalas;
};

/**
 * Opening balances of one branch (no source table: the caller passes the input itself).
 * `id` becomes journal_entries.source_id. The demo seed uses the BRANCH id (one seeded opening
 * entry per branch, idempotent through UNIQUE(tenant_id, source_type, source_id)); the M14
 * opening-balances screen uses a new UUIDv7 document id per save (#161).
 */
export type OpeningBalancePostingInput = {
  id: string;
  branchId: string;
  /** YYYY-MM-DD, on or before the first dated business activity it funds. */
  entryDate: string;
  /** Neutral reference or null (the seed passes null; the UI shows the translated sourceType). */
  memo: string | null;
  lines: readonly OpeningBalanceLine[];
};

/** Discriminated by sourceType (the journal_entries.source_type the draft will carry). */
export type PostingEventInput =
  | { sourceType: 'sale'; invoice: SalePostingInput }
  | { sourceType: 'refund'; creditNote: RefundPostingInput }
  | { sourceType: 'cash_in' | 'cash_out'; cashMovement: CashMovementPostingInput }
  | { sourceType: 'shift_open' | 'shift_close' | 'shift_variance'; shift: ShiftPostingInput }
  | { sourceType: 'expense'; expense: ExpensePostingInput }
  | { sourceType: 'reversal'; original: ReversalPostingInput }
  | { sourceType: 'opening_balance'; openingBalance: OpeningBalancePostingInput };

// ───────────────────────────── errors ─────────────────────────────

export const POSTING_ERROR_CODES = [
  /** Σ debit ≠ Σ credit, a negative/unsafe amount, or a line with both/neither side set. */
  'UNBALANCED',
  /** The input contradicts itself (line sums ≠ header, payments ≠ total, cash type ≠ sourceType, a reversal of a reversal, …). */
  'INCONSISTENT_INPUT',
] as const;
export type PostingErrorCode = (typeof POSTING_ERROR_CODES)[number];

export class PostingError extends Error {
  readonly code: PostingErrorCode;
  constructor(code: PostingErrorCode, message: string) {
    super(message);
    this.name = 'PostingError';
    this.code = code;
  }
}

// ───────────────────────────── rules ─────────────────────────────

/**
 * Builds the journal entry for one event, or null when every amount is 0.
 * Throws PostingError on inconsistent input or an unbalanced result (never returns one).
 *
 * Line-by-line (Dr = debit, Cr = credit; amounts in halalas; zero lines dropped):
 *
 * sale (simplified invoice):
 *   grossExVat    = Σ over lines of (line.gross − splitVatInclusive(line.gross, line.vatRateBp).vat)
 *   discountExVat = grossExVat − invoice.netTotal              (≥ 0; < 0 → INCONSISTENT_INPUT)
 *   Dr cash_on_hand     Σ amount of payments with method 'cash' (applied amounts; change never counts)
 *   Dr card_clearing    Σ amount of payments with method 'card'
 *   Dr sales_discounts  discountExVat
 *   Cr sales_revenue    grossExVat
 *   Cr vat_output       invoice.vatTotal
 *   Checks: every payment kind 'payment'; Σ payments = total; Σ lines gross/total/net/vat = header
 *   gross/total/net/vat; total = net + vat. Mixed split payments → one line per method.
 *   Balances because cash + card = total = net + vat and net + discountExVat = grossExVat.
 *   A zero-total invoice (100 % discount) has no payments: Dr discounts = Cr revenue.
 *
 * refund (credit note; full refund, totals = the original's):
 *   Dr sales_returns    creditNote.netTotal
 *   Dr vat_output       creditNote.vatTotal
 *   Cr cash_on_hand     Σ amount of refund payments with method 'cash'
 *   Cr card_clearing    Σ amount of refund payments with method 'card'
 *   Checks: every payment kind 'refund'; Σ payments = total; total = net + vat.
 *
 * cash_in:   Dr cash_on_hand amount, Cr petty_cash amount   (cashMovement.type must be 'in')
 * cash_out:  Dr petty_cash amount,   Cr cash_on_hand amount (type must be 'out')
 * shift_open:  Dr cash_on_hand openingFloat, Cr petty_cash openingFloat
 * shift_close: Dr petty_cash countedCash,    Cr cash_on_hand countedCash   (countedCash null → INCONSISTENT_INPUT)
 * shift_variance (variance = counted − expected; null → INCONSISTENT_INPUT):
 *   variance > 0: Dr cash_on_hand v,   Cr cash_over_short v
 *   variance < 0: Dr cash_over_short |v|, Cr cash_on_hand |v|
 *   (open + sales − refunds + in − out + variance − close = 0: the drawer account nets to zero per
 *   closed shift once every op of the shift has synced, decision #99.)
 *
 * expense:
 *   Dr { id: accountId }  netAmount
 *   Dr vat_input          vatAmount
 *   Cr petty_cash (paidFrom 'cash') | bank (paidFrom 'bank')   total
 *   Check: total = netAmount + vatAmount.
 *
 * reversal (of `original`): the original's lines in the same order with debit and credit swapped,
 *   accounts as { id }, sourceType 'reversal', sourceId = original.sourceId,
 *   reversesEntryId = original.id, entryDate = original.entryDate, memo = original.memo.
 *
 * opening_balance (M4.5, decision #112; sourceId = openingBalance.id, entryDate = its entryDate,
 *   memo = its memo, reversesEntryId null):
 *   each line in input order: Dr { key } debit / Cr { key } credit   (both 0 → dropped)
 *   d = Σ debit − Σ credit:  d > 0 → Cr opening_equity d;  d < 0 → Dr opening_equity |d|  (last line)
 *   Checks: id/branchId non-empty; entryDate a real date; every amount a safe non-negative integer;
 *   a line with BOTH sides > 0, or a key not in OPENING_BALANCE_ACCOUNT_KEYS → INCONSISTENT_INPUT.
 *   M14 (#162): a line may be `{ id }` (non-empty string; type checks are the
 *   server's); the same account twice in the input (same key, or same id) → INCONSISTENT_INPUT
 *   (never merged); an `{ id }` line is never merged with a `{ key }` line (ids and keys are
 *   different refs by construction; the server rejects an id whose system_key is opening_equity or
 *   cash_on_hand before calling the rule).
 *   No lines / all zero → null. (Requires 'opening_equity' in POSTING_ACCOUNT_KEYS.)
 */
export function buildJournalEntry(event: PostingEventInput): JournalEntryDraft | null {
  switch (event.sourceType) {
    case 'sale':
      return postSale(event.invoice);
    case 'refund':
      return postRefund(event.creditNote);
    case 'cash_in':
    case 'cash_out':
      return postCashMovement(event.sourceType, event.cashMovement);
    case 'shift_open':
    case 'shift_close':
    case 'shift_variance':
      return postShift(event.sourceType, event.shift);
    case 'expense':
      return postExpense(event.expense);
    case 'reversal':
      return postReversal(event.original);
    case 'opening_balance':
      return postOpeningBalance(event.openingBalance);
    default:
      return inconsistent(
        `unknown sourceType '${String((event as { sourceType: unknown }).sourceType)}'`,
      );
  }
}

/** Throws PostingError('UNBALANCED') unless the draft obeys every rule in this file's header. */
export function assertBalancedEntry(draft: JournalEntryDraft): void {
  const fail = (msg: string): never => {
    throw new PostingError('UNBALANCED', `${draft.sourceType} ${draft.sourceId}: ${msg}`);
  };
  if (!isAmount(draft.total) || draft.total <= 0) fail(`total must be > 0, got ${draft.total}`);
  if (draft.lines.length < 2) fail(`needs at least 2 lines, got ${draft.lines.length}`);
  let debit = 0;
  let credit = 0;
  const seen = new Set<string>();
  draft.lines.forEach((l, i) => {
    if (l.lineNo !== i + 1) fail(`line ${i + 1}: lineNo ${l.lineNo} is out of sequence`);
    if (!isAmount(l.debit) || !isAmount(l.credit)) {
      fail(`line ${l.lineNo}: amounts must be non-negative safe integers`);
    }
    if (l.debit > 0 === l.credit > 0) {
      fail(`line ${l.lineNo}: exactly one of debit/credit must be > 0`);
    }
    const k = `${l.debit > 0 ? 'D' : 'C'}|${accountKeyOf(l.account)}`;
    if (seen.has(k)) fail(`line ${l.lineNo}: duplicate account and side (${k})`);
    seen.add(k);
    debit += l.debit;
    credit += l.credit;
  });
  if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) fail('sum is not safe');
  if (debit !== credit) fail(`debits ${debit} != credits ${credit}`);
  if (debit !== draft.total) fail(`total ${draft.total} != debits ${debit}`);
}

// ───────────────────────────── implementation ─────────────────────────────
//
// Validation policy (M4.1): every input amount must be a safe non-negative integer (a signed safe
// integer for shift variance) and every date a real 'YYYY-MM-DD' calendar date, otherwise
// INCONSISTENT_INPUT. UNBALANCED is reserved for the draft-level checks in assertBalancedEntry,
// which every draft passes through before it is returned (so a rule bug can never leak an
// unbalanced entry).

type Side = 'debit' | 'credit';
type Leg = { account: AccountRef; side: Side; amount: Halalas; memo: string | null };
type DraftHeader = Omit<JournalEntryDraft, 'total' | 'lines'>;

const METHOD_ACCOUNT: Readonly<Record<string, PostingAccountKey>> = {
  cash: 'cash_on_hand',
  card: 'card_clearing',
};
/** Tender lines are written in this order (PAYMENT_METHODS order). */
const METHOD_ORDER = ['cash', 'card'] as const;

function inconsistent(message: string): never {
  throw new PostingError('INCONSISTENT_INPUT', message);
}

function isAmount(v: unknown): v is Halalas {
  return Number.isSafeInteger(v) && (v as number) >= 0;
}

function amount(v: unknown, label: string): Halalas {
  if (!isAmount(v)) inconsistent(`${label} must be a non-negative safe integer, got ${String(v)}`);
  return v;
}

function safeSum(values: readonly number[], label: string): Halalas {
  let s = 0;
  for (const v of values) s += v;
  if (!Number.isSafeInteger(s)) inconsistent(`${label} exceeds the safe integer range`);
  return s;
}

function nonEmpty(v: unknown, label: string): string {
  if (typeof v !== 'string' || v.length === 0) inconsistent(`${label} must be a non-empty string`);
  return v;
}

function calendarDate(v: unknown, label: string): string {
  if (typeof v !== 'string' || Number.isNaN(businessDateDayNumber(v))) {
    inconsistent(`${label} must be a real YYYY-MM-DD date, got ${String(v)}`);
  }
  return v;
}

function accountKeyOf(ref: AccountRef): string {
  return 'key' in ref ? `key:${ref.key}` : `id:${ref.id}`;
}

/**
 * Drops zero legs, merges legs with the same account and side (first occurrence keeps its place
 * and memo), numbers the lines, and asserts the result. All legs zero → null.
 */
function finish(header: DraftHeader, legs: readonly Leg[]): JournalEntryDraft | null {
  const merged: Leg[] = [];
  const index = new Map<string, number>();
  for (const leg of legs) {
    if (leg.amount === 0) continue;
    const k = `${leg.side}|${accountKeyOf(leg.account)}`;
    const at = index.get(k);
    if (at === undefined) {
      index.set(k, merged.length);
      merged.push({ ...leg });
    } else {
      const m = merged[at] as Leg;
      m.amount = safeSum([m.amount, leg.amount], `merged ${k}`);
    }
  }
  if (merged.length === 0) return null;
  const lines: JournalLineDraft[] = merged.map((l, i) => ({
    lineNo: i + 1,
    account: l.account,
    debit: l.side === 'debit' ? l.amount : 0,
    credit: l.side === 'credit' ? l.amount : 0,
    memo: l.memo,
  }));
  const total = safeSum(
    lines.map((l) => l.debit),
    'entry total',
  );
  const draft: JournalEntryDraft = { ...header, total, lines };
  assertBalancedEntry(draft);
  return draft;
}

const dr = (account: AccountRef, amt: Halalas): Leg => ({
  account,
  side: 'debit',
  amount: amt,
  memo: null,
});
const cr = (account: AccountRef, amt: Halalas): Leg => ({
  account,
  side: 'credit',
  amount: amt,
  memo: null,
});
const key = (k: PostingAccountKey): AccountRef => ({ key: k });

/** Header checks shared by sale and refund. Returns the validated totals. */
function checkDocument(doc: PostingDocument, what: string) {
  nonEmpty(doc.id, `${what}.id`);
  nonEmpty(doc.branchId, `${what}.branchId`);
  calendarDate(doc.businessDate, `${what}.businessDate`);
  const gross = amount(doc.grossTotal, `${what}.grossTotal`);
  const discount = amount(doc.discountTotal, `${what}.discountTotal`);
  const total = amount(doc.total, `${what}.total`);
  const vat = amount(doc.vatTotal, `${what}.vatTotal`);
  const net = amount(doc.netTotal, `${what}.netTotal`);
  if (gross - discount !== total) {
    inconsistent(
      `${what} ${doc.id}: grossTotal ${gross} − discountTotal ${discount} != total ${total}`,
    );
  }
  if (net + vat !== total) {
    inconsistent(`${what} ${doc.id}: netTotal ${net} + vatTotal ${vat} != total ${total}`);
  }
  return { gross, discount, total, vat, net };
}

/** Σ amount per tender method; checks kind and Σ = expected total. */
function tenderSums(
  payments: readonly PostingPayment[],
  kind: 'payment' | 'refund',
  expectedTotal: Halalas,
  what: string,
): Record<(typeof METHOD_ORDER)[number], Halalas> {
  const sums = { cash: 0, card: 0 };
  payments.forEach((p, i) => {
    if (p.kind !== kind)
      inconsistent(`${what}: payments[${i}].kind must be '${kind}', got '${p.kind}'`);
    if (!(p.method in METHOD_ACCOUNT))
      inconsistent(`${what}: payments[${i}] unknown method '${p.method}'`);
    const a = amount(p.amount, `${what}: payments[${i}].amount`);
    sums[p.method] = safeSum([sums[p.method], a], `${what}: Σ ${p.method}`);
  });
  const all = safeSum([sums.cash, sums.card], `${what}: Σ payments`);
  if (all !== expectedTotal) inconsistent(`${what}: Σ payments ${all} != total ${expectedTotal}`);
  return sums;
}

function postSale(inv: SalePostingInput): JournalEntryDraft | null {
  const what = `sale ${String(inv.id)}`;
  const h = checkDocument(inv, 'invoice');
  let gross = 0;
  let total = 0;
  let net = 0;
  let vat = 0;
  let grossExVat = 0;
  inv.lines.forEach((l, i) => {
    const lg = amount(l.gross, `${what}: lines[${i}].gross`);
    const lt = amount(l.total, `${what}: lines[${i}].total`);
    const ln = amount(l.net, `${what}: lines[${i}].net`);
    const lv = amount(l.vat, `${what}: lines[${i}].vat`);
    if (ln + lv !== lt) inconsistent(`${what}: lines[${i}] net ${ln} + vat ${lv} != total ${lt}`);
    if (lt > lg) inconsistent(`${what}: lines[${i}] total ${lt} > gross ${lg}`);
    if (!Number.isSafeInteger(l.vatRateBp) || l.vatRateBp < 0) {
      inconsistent(`${what}: lines[${i}].vatRateBp invalid (${String(l.vatRateBp)})`);
    }
    gross = safeSum([gross, lg], `${what}: Σ gross`);
    total = safeSum([total, lt], `${what}: Σ total`);
    net = safeSum([net, ln], `${what}: Σ net`);
    vat = safeSum([vat, lv], `${what}: Σ vat`);
    grossExVat = safeSum(
      [grossExVat, lg - splitVatInclusive(lg, l.vatRateBp).vat],
      `${what}: grossExVat`,
    );
  });
  if (gross !== h.gross || total !== h.total || net !== h.net || vat !== h.vat) {
    inconsistent(
      `${what}: Σ lines (gross ${gross}, total ${total}, net ${net}, vat ${vat}) != header ` +
        `(gross ${h.gross}, total ${h.total}, net ${h.net}, vat ${h.vat})`,
    );
  }
  const discountExVat = grossExVat - h.net;
  if (discountExVat < 0) inconsistent(`${what}: discountExVat ${discountExVat} < 0`);
  const tenders = tenderSums(inv.payments, 'payment', h.total, what);

  return finish(
    {
      sourceType: 'sale',
      sourceId: inv.id,
      branchId: inv.branchId,
      entryDate: inv.businessDate,
      memo: inv.invoiceNumber,
      reversesEntryId: null,
    },
    [
      ...METHOD_ORDER.map((m) => dr(key(METHOD_ACCOUNT[m] as PostingAccountKey), tenders[m])),
      dr(key('sales_discounts'), discountExVat),
      cr(key('sales_revenue'), grossExVat),
      cr(key('vat_output'), h.vat),
    ],
  );
}

function postRefund(cn: RefundPostingInput): JournalEntryDraft | null {
  const what = `refund ${String(cn.id)}`;
  const h = checkDocument(cn, 'creditNote');
  const tenders = tenderSums(cn.payments, 'refund', h.total, what);
  return finish(
    {
      sourceType: 'refund',
      sourceId: cn.id,
      branchId: cn.branchId,
      entryDate: cn.businessDate,
      memo: cn.invoiceNumber,
      reversesEntryId: null,
    },
    [
      dr(key('sales_returns'), h.net),
      dr(key('vat_output'), h.vat),
      ...METHOD_ORDER.map((m) => cr(key(METHOD_ACCOUNT[m] as PostingAccountKey), tenders[m])),
    ],
  );
}

function postCashMovement(
  sourceType: 'cash_in' | 'cash_out',
  m: CashMovementPostingInput,
): JournalEntryDraft | null {
  const what = `${sourceType} ${String(m.id)}`;
  nonEmpty(m.id, `${what}: id`);
  nonEmpty(m.branchId, `${what}: branchId`);
  calendarDate(m.businessDate, `${what}: businessDate`);
  const expectedType = sourceType === 'cash_in' ? 'in' : 'out';
  if (m.type !== expectedType) inconsistent(`${what}: type '${m.type}' != '${expectedType}'`);
  const a = amount(m.amount, `${what}: amount`);
  const header: DraftHeader = {
    sourceType,
    sourceId: m.id,
    branchId: m.branchId,
    entryDate: m.businessDate,
    memo: m.reason,
    reversesEntryId: null,
  };
  return sourceType === 'cash_in'
    ? finish(header, [dr(key('cash_on_hand'), a), cr(key('petty_cash'), a)])
    : finish(header, [dr(key('petty_cash'), a), cr(key('cash_on_hand'), a)]);
}

function postShift(
  sourceType: 'shift_open' | 'shift_close' | 'shift_variance',
  s: ShiftPostingInput,
): JournalEntryDraft | null {
  const what = `${sourceType} ${String(s.id)}`;
  nonEmpty(s.id, `${what}: id`);
  nonEmpty(s.branchId, `${what}: branchId`);
  nonEmpty(s.deviceCode, `${what}: deviceCode`);
  calendarDate(s.businessDate, `${what}: businessDate`);
  const header: DraftHeader = {
    sourceType,
    sourceId: s.id,
    branchId: s.branchId,
    entryDate: s.businessDate,
    memo: `${s.deviceCode} ${s.businessDate}`,
    reversesEntryId: null,
  };
  if (sourceType === 'shift_open') {
    const f = amount(s.openingFloat, `${what}: openingFloat`);
    return finish(header, [dr(key('cash_on_hand'), f), cr(key('petty_cash'), f)]);
  }
  if (sourceType === 'shift_close') {
    if (s.countedCash === null) inconsistent(`${what}: countedCash is null (shift not closed)`);
    const c = amount(s.countedCash, `${what}: countedCash`);
    return finish(header, [dr(key('petty_cash'), c), cr(key('cash_on_hand'), c)]);
  }
  if (s.variance === null) inconsistent(`${what}: variance is null (shift not closed)`);
  if (!Number.isSafeInteger(s.variance)) inconsistent(`${what}: variance must be a safe integer`);
  const v = s.variance;
  return v >= 0
    ? finish(header, [dr(key('cash_on_hand'), v), cr(key('cash_over_short'), v)])
    : finish(header, [dr(key('cash_over_short'), -v), cr(key('cash_on_hand'), -v)]);
}

function postExpense(e: ExpensePostingInput): JournalEntryDraft | null {
  const what = `expense ${String(e.id)}`;
  nonEmpty(e.id, `${what}: id`);
  nonEmpty(e.branchId, `${what}: branchId`);
  nonEmpty(e.accountId, `${what}: accountId`);
  calendarDate(e.expenseDate, `${what}: expenseDate`);
  const total = amount(e.total, `${what}: total`);
  const vat = amount(e.vatAmount, `${what}: vatAmount`);
  const net = amount(e.netAmount, `${what}: netAmount`);
  if (net + vat !== total)
    inconsistent(`${what}: netAmount ${net} + vatAmount ${vat} != total ${total}`);
  if (e.paidFrom !== 'cash' && e.paidFrom !== 'bank') {
    inconsistent(`${what}: unknown paidFrom '${String(e.paidFrom)}'`);
  }
  return finish(
    {
      sourceType: 'expense',
      sourceId: e.id,
      branchId: e.branchId,
      entryDate: e.expenseDate,
      memo: e.description,
      reversesEntryId: null,
    },
    [
      dr({ id: e.accountId }, net),
      dr(key('vat_input'), vat),
      cr(key(e.paidFrom === 'cash' ? 'petty_cash' : 'bank'), total),
    ],
  );
}

function postReversal(o: ReversalPostingInput): JournalEntryDraft | null {
  const what = `reversal of ${String(o.id)}`;
  nonEmpty(o.id, `${what}: id`);
  nonEmpty(o.sourceId, `${what}: sourceId`);
  nonEmpty(o.branchId, `${what}: branchId`);
  calendarDate(o.entryDate, `${what}: entryDate`);
  if ((o.sourceType as string) === 'reversal') inconsistent(`${what}: cannot reverse a reversal`);
  let debit = 0;
  let credit = 0;
  const legs: Leg[] = o.lines.map((l, i) => {
    nonEmpty(l.accountId, `${what}: lines[${i}].accountId`);
    const d = amount(l.debit, `${what}: lines[${i}].debit`);
    const c = amount(l.credit, `${what}: lines[${i}].credit`);
    if (d > 0 === c > 0) inconsistent(`${what}: lines[${i}] must have exactly one side set`);
    debit = safeSum([debit, d], `${what}: Σ debit`);
    credit = safeSum([credit, c], `${what}: Σ credit`);
    // The mirror: the original debit becomes a credit and vice versa.
    return d > 0
      ? { account: { id: l.accountId }, side: 'credit', amount: d, memo: l.memo }
      : { account: { id: l.accountId }, side: 'debit', amount: c, memo: l.memo };
  });
  if (debit !== credit) inconsistent(`${what}: original is unbalanced (${debit} != ${credit})`);
  return finish(
    {
      sourceType: 'reversal',
      sourceId: o.sourceId,
      branchId: o.branchId,
      entryDate: o.entryDate,
      memo: o.memo,
      reversesEntryId: o.id,
    },
    legs,
  );
}

/**
 * The account of one opening line: exactly one of `key` (in OPENING_BALANCE_ACCOUNT_KEYS) or `id`
 * (non-empty string; the server has already checked it with isOpeningBalanceAccount).
 */
function openingLineRef(l: unknown, label: string, allowed: readonly string[]): AccountRef {
  const acc = (l as { account?: unknown } | null)?.account;
  if (typeof acc !== 'object' || acc === null) inconsistent(`${label}.account is missing`);
  const hasKey = 'key' in acc;
  const hasId = 'id' in acc;
  if (hasKey === hasId) inconsistent(`${label}.account must have exactly one of key or id`);
  if (hasId) {
    const id = (acc as { id: unknown }).id;
    if (typeof id !== 'string' || id.trim().length === 0) {
      inconsistent(`${label}.account id must be a non-empty string`);
    }
    return { id };
  }
  const k = (acc as { key: unknown }).key;
  if (typeof k !== 'string' || !allowed.includes(k)) {
    inconsistent(`${label} account key '${String(k)}' is not an opening-balance account`);
  }
  return key(k as OpeningBalanceAccountKey);
}

function postOpeningBalance(ob: OpeningBalancePostingInput): JournalEntryDraft | null {
  const what = `opening_balance ${String(ob.id)}`;
  nonEmpty(ob.id, `${what}: id`);
  nonEmpty(ob.branchId, `${what}: branchId`);
  calendarDate(ob.entryDate, `${what}: entryDate`);
  if (!Array.isArray(ob.lines)) inconsistent(`${what}: lines must be an array`);
  const allowed: readonly string[] = OPENING_BALANCE_ACCOUNT_KEYS;
  let debit = 0;
  let credit = 0;
  const legs: Leg[] = [];
  const seen = new Set<string>();
  ob.lines.forEach((l, i) => {
    const ref = openingLineRef(l, `${what}: lines[${i}]`, allowed);
    // Each account at most once (#162): never merged, so the stored lines mirror the form rows.
    const refKey = accountKeyOf(ref);
    if (seen.has(refKey)) inconsistent(`${what}: lines[${i}] repeats account ${refKey}`);
    seen.add(refKey);
    const d = amount(l.debit, `${what}: lines[${i}].debit`);
    const c = amount(l.credit, `${what}: lines[${i}].credit`);
    if (d > 0 && c > 0) inconsistent(`${what}: lines[${i}] has both debit and credit set`);
    debit = safeSum([debit, d], `${what}: Σ debit`);
    credit = safeSum([credit, c], `${what}: Σ credit`);
    // Both 0 → the zero leg is dropped by finish().
    legs.push(d > 0 ? dr(ref, d) : cr(ref, c));
  });
  // The balancing line: assets debited → equity credited (and the reverse for a net overdraft).
  const diff = debit - credit;
  if (diff > 0) legs.push(cr(key('opening_equity'), diff));
  else if (diff < 0) legs.push(dr(key('opening_equity'), -diff));
  return finish(
    {
      sourceType: 'opening_balance',
      sourceId: ob.id,
      branchId: ob.branchId,
      entryDate: ob.entryDate,
      memo: ob.memo,
      reversesEntryId: null,
    },
    legs,
  );
}

// ───────────────────────────── expenses ─────────────────────────────

/**
 * Server-side expense amounts from the receipt total (user decision 2026-11-19): the form sends
 * the VAT-inclusive receipt total and an "includes 15 % VAT" flag; the server never trusts a
 * client VAT figure. vatIncluded → splitVatInclusive(total, rateBp) (half-up, per receipt);
 * otherwise vat 0 and net = total. Also used by the web form for its live preview.
 */
export function computeExpenseAmounts(
  total: Halalas,
  vatIncluded: boolean,
  rateBp: number = VAT_RATE_BP,
): { total: Halalas; vatAmount: Halalas; netAmount: Halalas } {
  if (!vatIncluded) return { total, vatAmount: 0, netAmount: total };
  const s = splitVatInclusive(total, rateBp);
  return { total: s.gross, vatAmount: s.vat, netAmount: s.net };
}
