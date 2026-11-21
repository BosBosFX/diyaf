import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { parseSarToHalalas } from '@diyaf/shared';
import i18n from '../i18n';
import { MoneyInput } from '../components/ui/MoneyInput';
import { Amount } from '../components/ui/Amount';
import { bpToPercentInput, halalasToInput, parsePercentToBp } from '../lib/format';

function Harness({ onValue }: { onValue: (v: number | null) => void }) {
  const [v, setV] = useState<number | null>(null);
  return (
    <I18nextProvider i18n={i18n}>
      <MoneyInput
        id="p"
        label="Price"
        value={v}
        onChange={(x) => {
          setV(x);
          onValue(x);
        }}
      />
    </I18nextProvider>
  );
}

describe('SAR to halalas input', () => {
  it.each([
    ['35.5', 3550],
    ['35.50', 3550],
    ['0.07', 7],
    ['12', 1200],
    ['1,250.00', 125000],
    ['٣٥٫٥', 3550],
  ])('"%s" becomes %i halalas', (text, halalas) => {
    const seen = vi.fn();
    render(<Harness onValue={seen} />);
    fireEvent.change(screen.getByLabelText('Price'), { target: { value: text } });
    expect(seen).toHaveBeenLastCalledWith(halalas);
  });

  it('rejects more than two decimals and shows the message', () => {
    const seen = vi.fn();
    render(<Harness onValue={seen} />);
    fireEvent.change(screen.getByLabelText('Price'), { target: { value: '1.234' } });
    expect(seen).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('validation.money'));
    expect(parseSarToHalalas('1.234')).toBeNull();
  });

  it('has no float drift on awkward values', () => {
    // 0.29 * 100 === 28.999999999999996 in floating point
    expect(parseSarToHalalas('0.29')).toBe(29);
    expect(parseSarToHalalas('4.35')).toBe(435);
    expect(halalasToInput(3550)).toBe('35.50');
  });
});

describe('percent helpers', () => {
  it('converts percent text to basis points without floats', () => {
    expect(parsePercentToBp('10')).toBe(1000);
    expect(parsePercentToBp('7.5')).toBe(750);
    expect(parsePercentToBp('0.29')).toBe(29);
    expect(parsePercentToBp('100')).toBe(10000);
    expect(parsePercentToBp('100.01')).toBeNull();
    expect(parsePercentToBp('1.234')).toBeNull();
    expect(parsePercentToBp('-1')).toBeNull();
    expect(parsePercentToBp('')).toBeNull();
    expect(bpToPercentInput(750)).toBe('7.5');
    expect(bpToPercentInput(1000)).toBe('10');
    expect(bpToPercentInput(29)).toBe('0.29');
  });
});

describe('Amount', () => {
  it('renders inside an LTR isolate with the currency label', () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <Amount halalas={125050} />
      </I18nextProvider>,
    );
    // jsdom has no FontFaceSet: text display, number first ('1,250.50 ر.س'); full cases in m6-ui.test.tsx
    const bdi = container.querySelector('bdi');
    expect(bdi).toHaveAttribute('dir', 'rtl');
    expect(bdi).toHaveTextContent('1,250.50 ر.س');
    expect(container.querySelector('bdi bdi')).toHaveAttribute('dir', 'ltr');
  });
});
