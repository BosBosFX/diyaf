import { describe, expect, it } from 'vitest';
import { idFactory, uid } from '../internal/fixtures';
import type { ModifierDto } from '../schemas/catalog';
import {
  buildOrderLineDraft,
  computeLineBase,
  defaultModifierSelection,
  modifierSelectionIssues,
  nextLineNo,
  type ModifierGroupWithModifiers,
} from './lines';
import { formatTicketLabel, nextTicketSeq } from './ticket';
import { OrderMathError } from './types';

function mod(id: string, groupId: string, o: Partial<ModifierDto> = {}): ModifierDto {
  return {
    id,
    groupId,
    nameAr: `م ${id.slice(-2)}`,
    nameEn: `M ${id.slice(-2)}`,
    priceDelta: 0,
    isDefault: false,
    isActive: true,
    sortOrder: 0,
    version: 1,
    ...o,
  };
}

const SIZE = uid(0x10);
const EXTRAS = uid(0x20);
const SAUCE = uid(0x30);
const groups: ModifierGroupWithModifiers[] = [
  {
    id: SIZE,
    nameAr: 'الحجم',
    nameEn: 'Size',
    selection: 'single',
    minSelect: 1,
    maxSelect: 1,
    sortOrder: 0,
    version: 1,
    modifiers: [
      mod(uid(0x11), SIZE, { nameEn: 'Small', sortOrder: 0 }),
      mod(uid(0x12), SIZE, { nameEn: 'Medium', sortOrder: 1, isDefault: true, priceDelta: 200 }),
      mod(uid(0x13), SIZE, { nameEn: 'Large', sortOrder: 2, isDefault: true, priceDelta: 400 }),
    ],
  },
  {
    id: EXTRAS,
    nameAr: 'إضافات',
    nameEn: 'Extras',
    selection: 'multi',
    minSelect: 0,
    maxSelect: 2,
    sortOrder: 1,
    version: 1,
    modifiers: [
      // deliberately out of display order: (sortOrder, id) decides
      mod(uid(0x23), EXTRAS, { sortOrder: 1, isDefault: true, priceDelta: 300 }),
      mod(uid(0x22), EXTRAS, { sortOrder: 0, isDefault: true, priceDelta: 150 }),
      mod(uid(0x21), EXTRAS, { sortOrder: 1, isDefault: true, priceDelta: 100 }),
      mod(uid(0x24), EXTRAS, { sortOrder: 0, isActive: false, isDefault: true }),
    ],
  },
  {
    id: SAUCE,
    nameAr: 'صوص',
    nameEn: 'Sauce',
    selection: 'multi',
    minSelect: 1,
    maxSelect: 3,
    sortOrder: 2,
    version: 1,
    modifiers: [mod(uid(0x31), SAUCE), mod(uid(0x32), SAUCE)],
  },
];

describe('defaultModifierSelection', () => {
  it('single → first default; multi → defaults in (sortOrder, id) order capped at max; inactive skipped; required w/o default empty', () => {
    expect(defaultModifierSelection(groups)).toEqual([uid(0x12), uid(0x22), uid(0x21)]);
  });
  it('no groups → []', () => {
    expect(defaultModifierSelection([])).toEqual([]);
  });
});

describe('modifierSelectionIssues', () => {
  it('valid selection → []', () => {
    expect(modifierSelectionIssues(groups, [uid(0x11), uid(0x31)])).toEqual([]);
  });

  it('below_min for required groups (one issue per group)', () => {
    expect(modifierSelectionIssues(groups, [])).toEqual([
      { groupId: SIZE, code: 'below_min' },
      { groupId: SAUCE, code: 'below_min' },
    ]);
  });

  it('above_max for single (2 sizes) and multi (3 extras > 2)', () => {
    expect(
      modifierSelectionIssues(groups, [
        uid(0x11),
        uid(0x12),
        uid(0x21),
        uid(0x22),
        uid(0x23),
        uid(0x31),
      ]),
    ).toEqual([
      { groupId: SIZE, code: 'above_max' },
      { groupId: EXTRAS, code: 'above_max' },
    ]);
  });

  it('unknown and inactive ids → unknown_modifier (groupId null); duplicates → duplicate_modifier', () => {
    expect(
      modifierSelectionIssues(groups, [uid(0x11), uid(0x31), uid(0x99), uid(0x24), uid(0x31)]),
    ).toEqual([
      { groupId: null, code: 'unknown_modifier', modifierId: uid(0x99) },
      { groupId: null, code: 'unknown_modifier', modifierId: uid(0x24) },
      { groupId: SAUCE, code: 'duplicate_modifier', modifierId: uid(0x31) },
    ]);
  });
});

describe('buildOrderLineDraft', () => {
  const item = {
    id: uid(0x500),
    nameAr: 'برجر',
    nameEn: 'Burger',
    price: 2500,
    vatRateBp: 1500,
    stationId: uid(0x600),
  };
  const input = {
    id: uid(0x700),
    lineNo: 3,
    item,
    groups,
    // given out of order: the result follows group order then modifier order
    selectedModifierIds: [uid(0x31), uid(0x21), uid(0x13), uid(0x22)],
    qty: 2,
    note: 'بدون بصل',
    createdAt: '2026-11-19T15:00:00.000Z',
    newId: idFactory(0x900),
  };

  it('snapshots item and modifiers in group/display order with qty 1, pending, no discount', () => {
    const d = buildOrderLineDraft({ ...input, newId: idFactory(0x900) });
    expect(d).toMatchObject({
      id: uid(0x700),
      lineNo: 3,
      itemId: item.id,
      nameAr: 'برجر',
      nameEn: 'Burger',
      stationId: item.stationId,
      qty: 2,
      unitPrice: 2500,
      vatRateBp: 1500,
      discountType: null,
      discountValue: null,
      discountReason: null,
      note: 'بدون بصل',
      kitchenStatus: 'pending',
      sentAt: null,
      preparingAt: null,
      readyAt: null,
    });
    expect(
      d.modifiers.map((m) => [m.modifierId, m.groupId, m.priceDelta, m.qty, m.orderLineId]),
    ).toEqual([
      [uid(0x13), SIZE, 400, 1, uid(0x700)],
      [uid(0x22), EXTRAS, 150, 1, uid(0x700)],
      [uid(0x21), EXTRAS, 100, 1, uid(0x700)],
      [uid(0x31), SAUCE, 0, 1, uid(0x700)],
    ]);
    expect(d.modifiers.map((m) => m.id)).toEqual([uid(0x900), uid(0x901), uid(0x902), uid(0x903)]);
    expect(computeLineBase(d)).toEqual({
      modifiersUnitTotal: 650,
      gross: (2500 + 650) * 2,
      lineDiscount: 0,
    });
  });

  it('maps an empty note to null', () => {
    expect(buildOrderLineDraft({ ...input, note: '', newId: idFactory() }).note).toBeNull();
  });

  it('throws invalid_modifiers / invalid_qty', () => {
    expect(() =>
      buildOrderLineDraft({ ...input, selectedModifierIds: [], newId: idFactory() }),
    ).toThrow(expect.objectContaining({ code: 'invalid_modifiers' }));
    for (const qty of [0, 1000, 1.5]) {
      expect(() => buildOrderLineDraft({ ...input, qty, newId: idFactory() })).toThrow(
        expect.objectContaining({ code: 'invalid_qty' }),
      );
    }
  });
});

describe('computeLineBase', () => {
  const base = { qty: 3, unitPrice: 1000, discountType: null, discountValue: null, modifiers: [] };
  it('modifier qty multiplies its delta per unit', () => {
    const modifiers = [
      {
        id: uid(1),
        orderLineId: uid(2),
        modifierId: uid(3),
        groupId: uid(4),
        nameAr: 'أ',
        nameEn: 'a',
        priceDelta: 150,
        qty: 2,
      },
    ];
    expect(computeLineBase({ ...base, modifiers })).toEqual({
      modifiersUnitTotal: 300,
      gross: 3900,
      lineDiscount: 0,
    });
  });
  it('percent and amount line discounts', () => {
    expect(
      computeLineBase({ ...base, discountType: 'percent', discountValue: 3333 }).lineDiscount,
    ).toBe(1000); // 999.9
    expect(
      computeLineBase({ ...base, discountType: 'amount', discountValue: 3000 }).lineDiscount,
    ).toBe(3000);
    expect(() => computeLineBase({ ...base, discountType: 'amount', discountValue: 3001 })).toThrow(
      OrderMathError,
    );
  });
  it('a free item (price 0) with a percent discount is fine, with an amount discount is not', () => {
    expect(
      computeLineBase({ ...base, unitPrice: 0, discountType: 'percent', discountValue: 5000 })
        .gross,
    ).toBe(0);
    expect(() =>
      computeLineBase({ ...base, unitPrice: 0, discountType: 'amount', discountValue: 1 }),
    ).toThrow(expect.objectContaining({ code: 'line_discount_exceeds_gross' }));
  });
  it('rejects non-integer prices', () => {
    expect(() => computeLineBase({ ...base, unitPrice: 10.5 })).toThrow(RangeError);
  });
});

describe('nextLineNo', () => {
  it('max + 1, gaps kept, 1 for none', () => {
    expect(nextLineNo([])).toBe(1);
    expect(nextLineNo([{ lineNo: 1 }, { lineNo: 4 }, { lineNo: 2 }])).toBe(5);
  });
});

describe('ticket numbers', () => {
  it('starts at 1, increments within a shift, resets on another shift', () => {
    const s1 = nextTicketSeq(null, 'A');
    expect(s1).toEqual({ shiftId: 'A', last: 1 });
    expect(nextTicketSeq(undefined, 'A').last).toBe(1);
    expect(nextTicketSeq({ shiftId: 'A', last: 41 }, 'A')).toEqual({ shiftId: 'A', last: 42 });
    expect(nextTicketSeq({ shiftId: 'A', last: 41 }, 'B')).toEqual({ shiftId: 'B', last: 1 });
    expect(nextTicketSeq({ shiftId: null, last: 0 }, 'A')).toEqual({ shiftId: 'A', last: 1 });
  });
  it("formats 'P01-7' without padding", () => {
    expect(formatTicketLabel('P01', 7)).toBe('P01-7');
    expect(formatTicketLabel('P12', 120)).toBe('P12-120');
  });
});
