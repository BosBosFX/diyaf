import type { Halalas } from '../money';
import type { ItemDto, ModifierDto, ModifierGroupDto } from '../schemas/catalog';
import { MAX_LINE_QTY, type OrderLineModifierDto } from '../schemas/sales';
import { lineBase } from './base';
import { OrderMathError, type OrderLineDraft } from './types';

/*
 * Line building and modifier selection (M2.2, owner: accounting-zatca-specialist).
 */

/**
 * A modifier group as offered for one item: its ACTIVE modifiers in display order
 * (sortOrder, id). The web `ItemModifierGroup` (catalogRepo.modifierGroupsForItem) satisfies it.
 */
export type ModifierGroupWithModifiers = ModifierGroupDto & { modifiers: ModifierDto[] };

export type ModifierSelectionIssueCode =
  | 'below_min' // fewer than group.minSelect selected
  | 'above_max' // more than group.maxSelect selected
  | 'unknown_modifier' // id not among the offered (active) modifiers of any group
  | 'duplicate_modifier'; // the same id selected twice
export type ModifierSelectionIssue = {
  /** null for unknown/duplicate ids that belong to no offered group. */
  groupId: string | null;
  code: ModifierSelectionIssueCode;
  modifierId?: string;
};

/** Display order inside a group: (sortOrder, id), active modifiers only. */
function offered(group: ModifierGroupWithModifiers): ModifierDto[] {
  return group.modifiers
    .filter((m) => m.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A single group allows one modifier whatever maxSelect says (catalog enforces maxSelect = 1). */
function effectiveMax(group: ModifierGroupDto): number {
  return group.selection === 'single' ? Math.min(1, group.maxSelect) : group.maxSelect;
}

/**
 * The preselection for the modifier sheet, in group order then modifier order:
 * single group → the first isDefault modifier by (sortOrder, id), if any;
 * multi group → every isDefault modifier, capped at maxSelect (first ones win).
 * Required groups without a default stay empty (the sheet blocks "Add" until chosen).
 */
export function defaultModifierSelection(groups: readonly ModifierGroupWithModifiers[]): string[] {
  const out: string[] = [];
  for (const g of groups) {
    const defaults = offered(g).filter((m) => m.isDefault);
    const cap = Math.max(0, effectiveMax(g));
    for (const m of defaults.slice(0, cap)) out.push(m.id);
  }
  return out;
}

/**
 * Validates a selection against each group's minSelect/maxSelect. Returns [] when valid.
 * Groups are checked in the given order; one issue per violated group, plus one per bad id.
 */
export function modifierSelectionIssues(
  groups: readonly ModifierGroupWithModifiers[],
  selectedModifierIds: readonly string[],
): ModifierSelectionIssue[] {
  const groupOf = new Map<string, string>();
  for (const g of groups)
    for (const m of offered(g)) if (!groupOf.has(m.id)) groupOf.set(m.id, g.id);

  const counts = new Map<string, number>();
  const idIssues: ModifierSelectionIssue[] = [];
  const seen = new Set<string>();
  for (const id of selectedModifierIds) {
    const groupId = groupOf.get(id) ?? null;
    if (seen.has(id)) {
      idIssues.push({ groupId, code: 'duplicate_modifier', modifierId: id });
      continue;
    }
    seen.add(id);
    if (groupId === null) {
      idIssues.push({ groupId: null, code: 'unknown_modifier', modifierId: id });
      continue;
    }
    counts.set(groupId, (counts.get(groupId) ?? 0) + 1);
  }

  const issues: ModifierSelectionIssue[] = [];
  for (const g of groups) {
    const n = counts.get(g.id) ?? 0;
    if (n < g.minSelect) issues.push({ groupId: g.id, code: 'below_min' });
    else if (n > effectiveMax(g)) issues.push({ groupId: g.id, code: 'above_max' });
  }
  return [...issues, ...idIssues];
}

export type BuildLineInput = {
  /** New UUIDv7 for the line. */
  id: string;
  /** nextLineNo(current lines). */
  lineNo: number;
  item: Pick<ItemDto, 'id' | 'nameAr' | 'nameEn' | 'price' | 'vatRateBp' | 'stationId'>;
  /** The item's offered groups (same input as the modifier sheet). */
  groups: readonly ModifierGroupWithModifiers[];
  selectedModifierIds: readonly string[];
  /** 1..MAX_LINE_QTY. */
  qty: number;
  note: string | null;
  /** ISO, device clock. */
  createdAt: string;
  /** Id factory for the modifier rows (newId in production, deterministic in tests). */
  newId: () => string;
};

/**
 * Builds a cart line from an item + modifier selection: snapshots names/prices/station/VAT rate,
 * one OrderLineModifierDto per selected modifier (qty 1, ordered by group order then modifier
 * order), no discount, kitchenStatus 'pending', sentAt/preparingAt/readyAt null.
 * @throws OrderMathError('invalid_modifiers') if modifierSelectionIssues(...) is non-empty;
 *         OrderMathError('invalid_qty') if qty is not an integer in 1..MAX_LINE_QTY.
 */
export function buildOrderLineDraft(input: BuildLineInput): OrderLineDraft {
  const { item, qty } = input;
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > MAX_LINE_QTY) {
    throw new OrderMathError('invalid_qty');
  }
  if (modifierSelectionIssues(input.groups, input.selectedModifierIds).length > 0) {
    throw new OrderMathError('invalid_modifiers');
  }
  const selected = new Set(input.selectedModifierIds);
  const modifiers: OrderLineModifierDto[] = [];
  for (const g of input.groups) {
    for (const m of offered(g)) {
      if (!selected.has(m.id)) continue;
      selected.delete(m.id); // a modifier offered by two groups is taken once (first group)
      modifiers.push({
        id: input.newId(),
        orderLineId: input.id,
        modifierId: m.id,
        groupId: g.id,
        nameAr: m.nameAr,
        nameEn: m.nameEn,
        priceDelta: m.priceDelta,
        qty: 1,
      });
    }
  }
  const draft: OrderLineDraft = {
    id: input.id,
    lineNo: input.lineNo,
    itemId: item.id,
    nameAr: item.nameAr,
    nameEn: item.nameEn,
    stationId: item.stationId,
    qty,
    unitPrice: item.price,
    discountType: null,
    discountValue: null,
    discountReason: null,
    vatRateBp: item.vatRateBp,
    note: input.note === '' ? null : input.note,
    kitchenStatus: 'pending',
    sentAt: null,
    preparingAt: null,
    readyAt: null,
    createdAt: input.createdAt,
    modifiers,
  };
  lineBase(draft); // validates prices (safe, non-negative integers)
  return draft;
}

/** max(lineNo) + 1 over the given lines (removed lines are not passed); 1 for none. */
export function nextLineNo(lines: ReadonlyArray<Pick<OrderLineDraft, 'lineNo'>>): number {
  let max = 0;
  for (const l of lines) if (l.lineNo > max) max = l.lineNo;
  return max + 1;
}

/**
 * Per-line amounts before the order discount:
 * modifiersUnitTotal = Σ priceDelta × qty; gross = (unitPrice + modifiersUnitTotal) × qty;
 * lineDiscount = 0 | percentOf(gross, bp) | amount.
 * @throws OrderMathError('line_discount_exceeds_gross' | 'percent_out_of_range' | 'amount_not_positive').
 */
export function computeLineBase(
  line: Pick<OrderLineDraft, 'qty' | 'unitPrice' | 'modifiers' | 'discountType' | 'discountValue'>,
): { modifiersUnitTotal: Halalas; gross: Halalas; lineDiscount: Halalas } {
  return lineBase(line);
}
