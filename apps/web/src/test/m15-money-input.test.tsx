import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { MoneyInput } from '../components/ui/MoneyInput';

function setup() {
  const onChange = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <MoneyInput id="m" label="Price" value={null} onChange={onChange} />
    </I18nextProvider>,
  );
  const input = screen.getByLabelText('Price') as HTMLInputElement;
  return { onChange, input };
}

describe('MoneyInput normalising', () => {
  it('rejects a comma instead of silently scaling the amount', () => {
    const { onChange, input } = setup();
    fireEvent.change(input, { target: { value: '12,50' } });
    expect(input.value).toBe('12,50');
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(onChange).not.toHaveBeenCalledWith(125000);
    expect(onChange).not.toHaveBeenCalledWith(1250);
  });
  it('accepts the Arabic decimal separator and Arabic-Indic digits', () => {
    const { onChange, input } = setup();
    fireEvent.change(input, { target: { value: '١٢٫٥' } });
    expect(input.value).toBe('12.5');
    expect(onChange).toHaveBeenLastCalledWith(1250);
  });
  it('ignores spaces', () => {
    const { onChange, input } = setup();
    fireEvent.change(input, { target: { value: '1 250' } });
    expect(onChange).toHaveBeenLastCalledWith(125000);
  });
});
