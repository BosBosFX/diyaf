import { formatMoneyParts } from '@diyaf/shared';
import { useTranslation } from 'react-i18next';
import { useMoneyDisplay } from '../../lib/money-display';
import { CurrencySign } from './CurrencySign';

/**
 * Every amount in the UI goes through this (ARCHITECTURE 15.1.1). Sign mode: one LTR isolate,
 * `⃁ 1,250.00`. Text mode: `1,250.00 ر.س` (AR, RTL isolate around an LTR number) / `1,250.00 SAR`.
 * `currency={false}` renders only the number, for dense columns whose header states the currency.
 */
export function Amount({
  halalas,
  currency = true,
  lang,
  className = '',
}: {
  halalas: number;
  currency?: boolean;
  lang?: 'ar' | 'en';
  className?: string;
}) {
  const { i18n } = useTranslation();
  const display = useMoneyDisplay();
  const l = lang ?? (i18n.language === 'en' ? 'en' : 'ar');
  const parts = formatMoneyParts(halalas, { locale: l, display });
  if (!currency) {
    return (
      <bdi dir="ltr" className={`tabular-nums ${className}`}>
        {parts.number}
      </bdi>
    );
  }
  if (display === 'sign') {
    return (
      <bdi dir="ltr" className={`whitespace-nowrap tabular-nums ${className}`}>
        <CurrencySign lang={l} /> {parts.number}
      </bdi>
    );
  }
  return (
    <bdi dir={parts.dir} className={`whitespace-nowrap ${className}`}>
      <bdi dir="ltr" className="tabular-nums">
        {parts.number}
      </bdi>{' '}
      {parts.currency}
    </bdi>
  );
}
