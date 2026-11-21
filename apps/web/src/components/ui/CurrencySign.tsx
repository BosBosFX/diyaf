import { CURRENCY_TEXT, SAUDI_RIYAL_SIGN, formatMoneyParts } from '@diyaf/shared';
import { useTranslation } from 'react-i18next';
import { useMoneyDisplay } from '../../lib/money-display';

/**
 * The bare currency for headers and input suffixes: the real U+20C1 sign (copies and prints as text)
 * or, when the font is unavailable, the text label (`ر.س` / `SAR`). Never a hand-written label.
 */
export function CurrencySign({ lang, className = '' }: { lang?: 'ar' | 'en'; className?: string }) {
  const { i18n } = useTranslation();
  const display = useMoneyDisplay();
  const l = lang ?? (i18n.language === 'en' ? 'en' : 'ar');
  if (display === 'text') return <span className={className}>{CURRENCY_TEXT[l]}</span>;
  const { spoken } = formatMoneyParts(0, { locale: l, display });
  return (
    <span role="img" aria-label={spoken} className={`riyal-sign ${className}`}>
      {SAUDI_RIYAL_SIGN}
    </span>
  );
}
