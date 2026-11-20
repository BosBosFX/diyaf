import {
  buildOrderLineDraft,
  computeLineBase,
  discountIssue,
  type ModifierGroupWithModifiers,
  type OrderLineDraft,
} from '@diyaf/shared';

/**
 * Rebuilds an UNSENT line with a new modifier selection (decision #122). Same line id, lineNo, qty,
 * note, createdAt and item SNAPSHOT (names, unit price, VAT rate, station): the price does not
 * change. A modifier row whose modifierId stays selected keeps its old row id. The line discount is
 * kept if still valid for the new gross, else cleared.
 * @throws Error('line_sent') if line.sentAt !== null; OrderMathError('invalid_modifiers').
 */
export function replaceLineModifiers(
  line: OrderLineDraft,
  groups: readonly ModifierGroupWithModifiers[],
  selectedModifierIds: readonly string[],
  newId: () => string,
): OrderLineDraft {
  if (line.sentAt !== null) throw new Error('line_sent');
  const oldRows = new Map(line.modifiers.map((m) => [m.modifierId, m.id]));
  const built = buildOrderLineDraft({
    id: line.id,
    lineNo: line.lineNo,
    item: {
      id: line.itemId,
      nameAr: line.nameAr,
      nameEn: line.nameEn,
      price: line.unitPrice,
      vatRateBp: line.vatRateBp,
      stationId: line.stationId,
    },
    groups,
    selectedModifierIds,
    qty: line.qty,
    note: line.note,
    createdAt: line.createdAt,
    newId,
  });
  const modifiers = built.modifiers.map((m) => ({ ...m, id: oldRows.get(m.modifierId) ?? m.id }));
  const next: OrderLineDraft = {
    ...line,
    modifiers,
  };
  if (line.discountType !== null && line.discountValue !== null) {
    const { gross } = computeLineBase({ ...next, discountType: null, discountValue: null });
    if (discountIssue({ type: line.discountType, value: line.discountValue }, gross) !== null) {
      next.discountType = null;
      next.discountValue = null;
      next.discountReason = null;
    }
  }
  return next;
}
