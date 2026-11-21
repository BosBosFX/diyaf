import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { businessDateOf } from '@diyaf/shared';
import { useBreakpoint } from '../../lib/breakpoints';
import { DateTime } from './DateTime';
import { ScrollFade } from './ScrollFade';

export type RangePreset = 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'lastMonth' | 'custom';

const PRESETS: RangePreset[] = ['today', 'yesterday', 'last7', 'thisMonth', 'lastMonth', 'custom'];

/** Day arithmetic on 'YYYY-MM-DD' strings (UTC math, never a local-time Date). */
function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The [from, to] of a preset for a business date `today` (Riyadh), or null for 'custom'. */
export function presetRange(
  preset: RangePreset,
  today: string,
): { from: string; to: string } | null {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'lastMonth': {
      const first = `${today.slice(0, 7)}-01`;
      const lastDay = addDays(first, -1);
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    default:
      return null;
  }
}

function matchPreset(from: string, to: string, today: string): RangePreset {
  for (const p of PRESETS) {
    const r = presetRange(p, today);
    if (r && r.from === from && r.to === to) return p;
  }
  return 'custom';
}

/**
 * Preset chips plus a "from .. to" summary; the two native date inputs sit behind "Custom dates"
 * (DESIGN-SPEC 5.9). UI only: callers keep their own URL params and validation.
 * `today` is the Riyadh business date (defaults to now).
 */
export function DateRangeFilter({
  from,
  to,
  onChange,
  today,
  fromLabel,
  toLabel,
}: {
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
  today?: string;
  /** Visible labels of the custom inputs (the page's own words, e.g. "From"/"To"). */
  fromLabel?: string;
  toLabel?: string;
}) {
  const { t } = useTranslation();
  const phone = useBreakpoint() === 'phone';
  const now = today ?? businessDateOf(new Date());
  const matched = matchPreset(from, to, now);
  const [custom, setCustom] = useState(matched === 'custom');
  const active: RangePreset = custom ? 'custom' : matched;

  const choose = (p: RangePreset) => {
    if (p === 'custom') {
      setCustom(true);
      return;
    }
    setCustom(false);
    const r = presetRange(p, now);
    if (r) onChange(r);
  };

  const inputCls =
    'min-h-12 rounded-2xl border border-line bg-white px-4 text-base text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/30';

  const chipList = (
    <>
      {PRESETS.map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={active === p}
          onClick={() => choose(p)}
          className={`min-h-12 shrink-0 whitespace-nowrap rounded-full border px-5 text-base font-medium focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-ivory focus-visible:outline-none ${
            active === p
              ? 'border-primary bg-primary text-white'
              : 'border-line bg-white text-ink active:bg-primary-soft'
          }`}
        >
          {t(`ui.range.${p}`)}
        </button>
      ))}
    </>
  );

  return (
    <div className="flex flex-col gap-3">
      {phone ? (
        <ScrollFade role="group" aria-label={t('ui.range.label')}>
          {chipList}
        </ScrollFade>
      ) : (
        <div role="group" aria-label={t('ui.range.label')} className="flex flex-wrap gap-2">
          {chipList}
        </div>
      )}
      {custom && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-base font-medium text-ink">
            {fromLabel ?? t('ui.range.from')}
            <input
              type="date"
              dir="ltr"
              value={from}
              max={to || undefined}
              onChange={(e) => onChange({ from: e.target.value, to })}
              className={`${inputCls} rtl:text-end`}
            />
          </label>
          <label className="flex flex-col gap-1 text-base font-medium text-ink">
            {toLabel ?? t('ui.range.to')}
            <input
              type="date"
              dir="ltr"
              value={to}
              min={from || undefined}
              onChange={(e) => onChange({ from, to: e.target.value })}
              className={`${inputCls} rtl:text-end`}
            />
          </label>
        </div>
      )}
      {from && to && (
        <p className="text-base text-ink-soft">
          {t('ui.range.from')} <DateTime date={from} kind="date" /> {t('ui.range.to')}{' '}
          <DateTime date={to} kind="date" />
        </p>
      )}
    </div>
  );
}
