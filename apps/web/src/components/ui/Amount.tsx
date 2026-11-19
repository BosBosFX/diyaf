import { useTranslation } from 'react-i18next';
import { formatMoney } from '../../lib/format';

/** Every amount in the UI goes through this: LTR isolate so digits and sign never reorder in RTL. */
export function Amount({ halalas, className = '' }: { halalas: number; className?: string }) {
  const { i18n } = useTranslation();
  return (
    <bdi dir="ltr" className={`tabular-nums ${className}`}>
      {formatMoney(halalas, i18n.language)}
    </bdi>
  );
}
