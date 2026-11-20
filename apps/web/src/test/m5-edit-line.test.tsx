import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import {
  OrderMathError,
  type ModifierDto,
  type ModifierGroupWithModifiers,
  type OrderLineDraft,
} from '@diyaf/shared';
import i18n from '../i18n';
import { replaceLineModifiers } from '../features/pos/cart/edit-line';
import { useCartStore } from '../features/pos/cart/cart-store';
import { LineActionsDialog } from '../features/pos/LineDialog';
import { line } from './sales-fixtures';

const mod = (id: string, groupId: string, priceDelta: number, order: number): ModifierDto =>
  ({
    id,
    groupId,
    nameAr: `م${id}`,
    nameEn: `m${id}`,
    priceDelta,
    sortOrder: order,
    isActive: true,
    version: 1,
  }) as ModifierDto;

const group = (id: string, minSelect: number, mods: ModifierDto[]): ModifierGroupWithModifiers =>
  ({
    id,
    nameAr: id,
    nameEn: id,
    selection: 'multi',
    minSelect,
    maxSelect: 3,
    isActive: true,
    sortOrder: 0,
    version: 1,
    modifiers: mods,
  }) as unknown as ModifierGroupWithModifiers;

const g1 = group('g1', 0, [mod('a', 'g1', 100, 1), mod('b', 'g1', 200, 2), mod('c', 'g1', 0, 3)]);

const base = (over: Partial<OrderLineDraft> = {}): OrderLineDraft =>
  line({
    qty: 2,
    note: 'n',
    unitPrice: 1500,
    modifiers: [
      {
        id: 'row-a',
        orderLineId: 'x',
        modifierId: 'a',
        groupId: 'g1',
        nameAr: 'مa',
        nameEn: 'ma',
        priceDelta: 100,
        qty: 1,
      },
    ],
    ...over,
  });

let n = 0;
const nid = () => `new-${++n}`;

describe('replaceLineModifiers (decision #122)', () => {
  it('keeps identity, snapshot, qty and note; reuses surviving modifier row ids', () => {
    const l = base();
    const out = replaceLineModifiers(l, [g1], ['a', 'b'], nid);
    expect(out).toMatchObject({
      id: l.id,
      lineNo: l.lineNo,
      qty: 2,
      note: 'n',
      createdAt: l.createdAt,
      unitPrice: 1500,
      nameAr: l.nameAr,
    });
    expect(out.modifiers.map((m) => m.modifierId)).toEqual(['a', 'b']);
    expect(out.modifiers[0]!.id).toBe('row-a');
    expect(out.modifiers[1]!.id).toMatch(/^new-/);
  });

  it('refuses a sent line and an invalid selection', () => {
    expect(() =>
      replaceLineModifiers(base({ sentAt: '2026-01-01T00:00:00.000Z' }), [g1], [], nid),
    ).toThrow('line_sent');
    const req = group('g2', 1, [mod('z', 'g2', 0, 1)]);
    expect(() => replaceLineModifiers(base(), [req], [], nid)).toThrow(OrderMathError);
  });

  it('keeps a still-valid line discount and clears one that no longer fits', () => {
    const l = base({ discountType: 'amount', discountValue: 500, discountReason: 'r' });
    expect(replaceLineModifiers(l, [g1], ['a'], nid).discountValue).toBe(500);
    const big = base({ discountType: 'amount', discountValue: 3250, discountReason: 'r' });
    // gross with modifier a = (1500+100)*2 = 3200 < 3250 once the modifier is dropped/kept
    const out = replaceLineModifiers(big, [g1], ['a'], nid);
    expect(out).toMatchObject({ discountType: null, discountValue: null, discountReason: null });
  });
});

describe('cart replaceLine', () => {
  it('swaps the line in place, marks dirty and clears the approval', () => {
    const l = base();
    useCartStore.setState({
      lines: [l],
      dirty: false,
      header: { ...useCartStore.getState().header, discountApprovedBy: 'mgr' },
    });
    useCartStore.getState().replaceLine(l.id, { ...l, modifiers: [] });
    const s = useCartStore.getState();
    expect(s.lines[0]!.modifiers).toEqual([]);
    expect(s.dirty).toBe(true);
    expect(s.header.discountApprovedBy).toBeNull();
  });
});

describe('line actions dialog', () => {
  const T = (k: string) => i18n.t(k);
  const open = (sent: boolean, canEditOptions: boolean) =>
    render(
      <I18nextProvider i18n={i18n}>
        <LineActionsDialog
          title="x"
          sent={sent}
          canEditOptions={canEditOptions}
          onNote={() => {}}
          onDiscount={() => {}}
          onEditOptions={() => {}}
          onRemove={() => {}}
          onClose={() => {}}
        />
      </I18nextProvider>,
    );

  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
  });

  it('offers Edit options on an unsent line whose item has modifiers', () => {
    open(false, true);
    expect(screen.getByRole('button', { name: T('pos.cart.editOptions') })).toBeInTheDocument();
  });

  it('never offers it on a sent line (remove + re-add instead)', () => {
    open(true, true);
    expect(screen.queryByRole('button', { name: T('pos.cart.editOptions') })).toBeNull();
    expect(screen.getByRole('button', { name: T('common.remove') })).toBeInTheDocument();
  });

  it('hides it when the item has no offered modifiers', () => {
    open(false, false);
    expect(screen.queryByRole('button', { name: T('pos.cart.editOptions') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T('pos.cart.note') }));
  });
});
