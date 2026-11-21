import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { DiscountDialog } from '../features/pos/DiscountDialog';
import { KitchenStatus } from '../features/pos/cart/KitchenStatus';

const T = (k: string, o: Record<string, unknown> = {}) => i18n.t(k, o) as string;

function renderDialog(onApply = vi.fn(), base = 14800) {
  render(
    <I18nextProvider i18n={i18n}>
      <DiscountDialog
        title="t"
        base={base}
        current={{ type: null, value: null, reason: null }}
        onApply={onApply}
        onRemove={vi.fn()}
        onClose={vi.fn()}
      />
    </I18nextProvider>,
  );
  return onApply;
}

describe('M6 discount dialog (X4 chips, P2-27)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });

  it('keeps Apply disabled until the value is above 0 and a reason is set', () => {
    renderDialog();
    const apply = screen.getByRole('button', { name: T('pos.discount.apply') });
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '20%' }));
    expect(apply).toBeDisabled(); // reason still blank
    fireEvent.click(screen.getByRole('button', { name: 'ضيف مميز' }));
    expect(apply).toBeEnabled();
  });

  it('shows the six preset reasons and a chip fills the (editable) reason field', () => {
    renderDialog();
    const chips = [
      'ضيف مميز',
      'وجبة موظف',
      'تعويض عن تأخير',
      'شكوى عميل',
      'عرض ترويجي',
      'تقدير المدير',
    ];
    for (const c of chips) expect(screen.getByRole('button', { name: c })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'وجبة موظف' }));
    const field = screen.getByLabelText(T('pos.discount.reason')) as HTMLInputElement;
    expect(field.value).toBe('وجبة موظف');
    fireEvent.change(field, { target: { value: 'وجبة موظف + عائلة' } });
    expect(field.value).toBe('وجبة موظف + عائلة');
  });

  it('previews the amount off and the new total from shared math, then applies the stored label', () => {
    const onApply = renderDialog(vi.fn(), 14800);
    fireEvent.click(screen.getByRole('button', { name: '20%' }));
    // 20% of 148.00 = 29.60, new total 118.40
    const preview = screen.getByTestId('discount-preview').textContent ?? '';
    expect(preview).toContain('29.60');
    expect(preview).toContain('118.40');
    // R1: the minus and its amount are one LTR unit
    expect(
      screen.getByTestId('discount-preview').querySelector('bdi[dir="ltr"]')?.textContent,
    ).toContain('−');
    fireEvent.click(screen.getByRole('button', { name: 'ضيف مميز' }));
    fireEvent.click(screen.getByRole('button', { name: T('pos.discount.apply') }));
    expect(onApply).toHaveBeenCalledWith({ type: 'percent', value: 2000, reason: 'ضيف مميز' });
  });

  it('uses the English preset labels in English', async () => {
    await i18n.changeLanguage('en');
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'VIP guest' }));
    expect((screen.getByLabelText('Reason') as HTMLInputElement).value).toBe('VIP guest');
    await i18n.changeLanguage('ar');
  });
});

describe('M6 Served badge (X2)', () => {
  const summary = (over = {}) => ({
    state: 'ready' as const,
    sentCount: 2,
    readyCount: 2,
    readyAt: '2026-11-20T10:00:00.000Z',
    servedCount: 0,
    servedAt: null as string | null,
    ...over,
  });
  const show = (s: Parameters<typeof KitchenStatus>[0]['summary']) =>
    render(
      <I18nextProvider i18n={i18n}>
        <KitchenStatus summary={s} />
      </I18nextProvider>,
    );

  it('shows Ready until every line is served, then Served instead', async () => {
    await i18n.changeLanguage('ar');
    const { unmount } = show(summary());
    expect(screen.getByTestId('kitchen-badge').textContent).toBe(T('pos.kitchen.ready'));
    unmount();
    show(summary({ servedCount: 2, servedAt: '2026-11-20T10:05:00.000Z' }));
    const badge = screen.getByTestId('kitchen-badge');
    expect(badge.dataset.state).toBe('served');
    expect(badge.textContent).toBe(T('pos.kitchen.served'));
  });

  it('renders nothing without a kitchen state', () => {
    show(null);
    expect(screen.queryByTestId('kitchen-badge')).toBeNull();
  });
});
