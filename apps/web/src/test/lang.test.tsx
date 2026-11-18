import { render, screen, fireEvent, act } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { LangToggle } from '../components/LangToggle';
import ar from '../i18n/locales/ar.json';
import en from '../i18n/locales/en.json';

function keys(o: object, p = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? keys(v, `${p}${k}.`) : [`${p}${k}`],
  );
}

describe('i18n', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
  });

  it('defaults to Arabic RTL', () => {
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('toggle flips dir/lang and persists', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <LangToggle />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem('diyaf.lang')).toBe('en');
    fireEvent.click(screen.getByRole('button'));
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('ar and en have identical keys', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
  });
});
