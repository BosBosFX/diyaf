import { useTranslation } from 'react-i18next';
import { formatBusinessDate, formatDateParts } from '../../lib/format';

/**
 * Every rendered date or time (ARCHITECTURE 15.1.4). Riyadh time, 12-hour, no seconds, Latin digits.
 * AR: date and time are LTR isolates and the ص/م sits after them (number first). EN: one LTR isolate.
 * Pass exactly one of `iso` (instant) or `date` (business date 'YYYY-MM-DD').
 */
export function DateTime({
  iso,
  date,
  kind = 'datetime',
  className = '',
}: {
  iso?: string;
  date?: string;
  kind?: 'datetime' | 'date' | 'time';
  className?: string;
}) {
  const { i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'ar';

  if (date !== undefined) {
    return (
      <bdi dir="ltr" className={`whitespace-nowrap tabular-nums ${className}`}>
        {formatBusinessDate(date, lang)}
      </bdi>
    );
  }
  const p = formatDateParts(iso ?? '', lang);
  if (!p.date) return null;

  if (lang === 'en') {
    const text =
      kind === 'date'
        ? p.date
        : kind === 'time'
          ? `${p.time} ${p.period}`
          : `${p.date}, ${p.time} ${p.period}`;
    return (
      <bdi dir="ltr" className={`whitespace-nowrap tabular-nums ${className}`}>
        {text}
      </bdi>
    );
  }
  if (kind === 'date') {
    return (
      <bdi dir="ltr" className={`whitespace-nowrap tabular-nums ${className}`}>
        {p.date}
      </bdi>
    );
  }
  const time = (
    <>
      <bdi dir="ltr" className="tabular-nums">
        {p.time}
      </bdi>{' '}
      {p.period}
    </>
  );
  return (
    <bdi dir="rtl" className={`whitespace-nowrap ${className}`}>
      {kind === 'time' ? (
        time
      ) : (
        <>
          <bdi dir="ltr" className="tabular-nums">
            {p.date}
          </bdi>{' '}
          · {time}
        </>
      )}
    </bdi>
  );
}
