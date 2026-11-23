import { useTranslation } from 'react-i18next';
import type { AiChart } from '@diyaf/shared';
import { formatMoneyText } from '../../lib/format';

/*
 * Inline SVG chart of an assistant answer (ARCHITECTURE §21.9): no chart dependency. Bars or a
 * line over `chart.points`, brand colours, and the same reading direction as the dashboard trend
 * (oldest at the inline start, so the x axis is mirrored in RTL). Money values go through the
 * shared money formatter (halalas, never floats). Charts of ranked names (`labelType: 'text'`)
 * are horizontal bars, one row per name, so long names stay readable on a phone.
 */

type Lang = 'ar' | 'en';

const W = 300;
const H = 150;
const PAD = { top: 22, bottom: 24, side: 8 };

const locOf = (lang: Lang) => (lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB');

/** Axis label of one point, per `labelType`, in the UI language. */
export function chartPointLabel(point: AiChart['points'][number], type: AiChart['labelType'], lang: Lang): string {
  const own = lang === 'ar' ? point.labelAr : point.labelEn;
  const fmt = (o: Intl.DateTimeFormatOptions, d: Date) =>
    new Intl.DateTimeFormat(locOf(lang), { ...o, timeZone: 'UTC' }).format(d);
  switch (type) {
    case 'text':
      return own ?? point.labelAr ?? point.labelEn ?? point.key;
    case 'date':
    case 'week': {
      const d = new Date(`${point.key.slice(0, 10)}T00:00:00Z`);
      return Number.isNaN(d.getTime()) ? (own ?? point.key) : fmt({ day: 'numeric', month: 'short' }, d);
    }
    case 'month': {
      const d = new Date(`${point.key.slice(0, 7)}-01T00:00:00Z`);
      return Number.isNaN(d.getTime()) ? (own ?? point.key) : fmt({ month: 'short', year: '2-digit' }, d);
    }
    case 'hour': {
      const h = Number(point.key);
      return Number.isInteger(h) && h >= 0 && h <= 23 ? `${h}:00` : (own ?? point.key);
    }
    case 'weekday': {
      const n = Number(point.key); // 0 = Sunday … 6 = Saturday (AI_WEEK_START_DAY)
      // 2024-01-07 is a Sunday.
      return Number.isInteger(n) && n >= 0 && n <= 6
        ? fmt({ weekday: 'short' }, new Date(Date.UTC(2024, 0, 7 + n)))
        : (own ?? point.key);
    }
  }
}

export function chartValueText(value: number, unit: AiChart['unit'], lang: Lang): string {
  return unit === 'halalas'
    ? formatMoneyText(value, lang)
    : new Intl.NumberFormat(locOf(lang)).format(value);
}

/** x of point i out of n, mirrored for RTL so the first (oldest) point sits at the inline start. */
export function chartX(i: number, n: number, rtl: boolean, width = W): number {
  const inner = width - PAD.side * 2;
  const slot = inner / Math.max(n, 1);
  const idx = rtl ? n - 1 - i : i;
  return PAD.side + slot * idx + slot / 2;
}

export function AiChartView({ chart }: { chart: AiChart }) {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language === 'en' ? 'en' : 'ar';
  const rtl = lang === 'ar';
  const pts = chart.points;
  const title = t(`assistant.chart.${chart.tool}.${chart.metric}`, {
    defaultValue: t(`assistant.chart.metric.${chart.metric}`),
  });
  const values = pts.map((p) => p.value);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const peak = pts.reduce((a, p) => (p.value > a.value ? p : a), pts[0] ?? { value: 0, key: '', labelAr: null, labelEn: null });
  const summary = t('assistant.chart.summary', {
    title,
    count: pts.length,
    peak: chartPointLabel(peak, chart.labelType, lang),
    value: chartValueText(peak.value, chart.unit, lang),
  });

  return (
    <figure
      data-testid="ai-chart"
      className="mt-3 rounded-2xl border border-line bg-white p-3"
      aria-label={summary}
    >
      <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-bold text-ink">{title}</span>
        <bdi dir="ltr" className="text-ink-soft tabular-nums">
          {chart.period.from} → {chart.period.to}
        </bdi>
      </figcaption>
      {pts.length === 0 ? (
        <p className="py-4 text-center text-sm text-ink-soft">{t('assistant.chart.empty')}</p>
      ) : chart.labelType === 'text' ? (
        <ol className="flex flex-col gap-2" data-testid="ai-chart-rows">
          {pts.map((p) => {
            const pct = Math.max(2, Math.round((Math.max(0, p.value) / max) * 100));
            return (
              <li key={p.key} className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 flex-1 truncate text-ink">
                    {chartPointLabel(p, 'text', lang)}
                  </span>
                  <bdi dir="ltr" className="shrink-0 font-medium text-ink tabular-nums">
                    {chartValueText(p.value, chart.unit, lang)}
                  </bdi>
                </div>
                <svg
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  className="mt-1 h-2 w-full"
                  aria-hidden
                >
                  <rect x="0" y="0" width="100" height="6" rx="3" className="fill-ivory" />
                  <rect
                    x={rtl ? 100 - pct : 0}
                    y="0"
                    width={pct}
                    height="6"
                    rx="3"
                    className="fill-primary"
                  />
                </svg>
              </li>
            );
          })}
        </ol>
      ) : (
        <TimeChart chart={chart} lang={lang} rtl={rtl} max={max} min={min} />
      )}
    </figure>
  );
}

function TimeChart({
  chart,
  lang,
  rtl,
  max,
  min,
}: {
  chart: AiChart;
  lang: Lang;
  rtl: boolean;
  max: number;
  min: number;
}) {
  const pts = chart.points;
  const n = pts.length;
  const plotH = H - PAD.top - PAD.bottom;
  const span = Math.max(1, max - min);
  const y = (v: number) => PAD.top + plotH - ((v - min) / span) * plotH;
  const baseY = y(Math.max(0, min));
  const slot = (W - PAD.side * 2) / n;
  const barW = Math.max(2, Math.min(28, slot * 0.7));
  const step = Math.max(1, Math.ceil(n / 6));
  const peakIdx = pts.reduce((best, p, i) => (p.value > (pts[best]?.value ?? -Infinity) ? i : best), 0);
  const lastIdx = n - 1;
  const showValues = n <= 8;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full"
      aria-hidden
      data-kind={chart.kind}
    >
      <line
        x1={PAD.side}
        x2={W - PAD.side}
        y1={baseY}
        y2={baseY}
        className="stroke-line"
        strokeWidth="1"
      />
      {chart.kind === 'bar' &&
        pts.map((p, i) => {
          const cx = chartX(i, n, rtl);
          const top = Math.min(y(p.value), baseY);
          const h = Math.max(1.5, Math.abs(baseY - y(p.value)));
          return (
            <rect
              key={p.key}
              data-testid="ai-bar"
              x={cx - barW / 2}
              y={top}
              width={barW}
              height={h}
              rx="3"
              className={i === lastIdx ? 'fill-primary' : 'fill-sand'}
            />
          );
        })}
      {chart.kind === 'line' && (
        <>
          <polyline
            data-testid="ai-line"
            fill="none"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            className="stroke-primary"
            points={pts.map((p, i) => `${chartX(i, n, rtl)},${y(p.value)}`).join(' ')}
          />
          {pts.map((p, i) => (
            <circle
              key={p.key}
              cx={chartX(i, n, rtl)}
              cy={y(p.value)}
              r={n <= 14 ? 3 : 2}
              className="fill-primary"
            />
          ))}
        </>
      )}
      {pts.map((p, i) =>
        showValues || i === peakIdx ? (
          <text
            key={`v-${p.key}`}
            x={chartX(i, n, rtl)}
            y={Math.max(11, y(p.value) - 5)}
            textAnchor="middle"
            fontSize="9"
            className="fill-ink-soft"
          >
            {chartValueText(p.value, chart.unit, lang)}
          </text>
        ) : null,
      )}
      {pts.map((p, i) =>
        i % step === 0 ? (
          <text
            key={`l-${p.key}`}
            x={chartX(i, n, rtl)}
            y={H - 8}
            textAnchor="middle"
            fontSize="10"
            className="fill-ink"
          >
            {chartPointLabel(p, chart.labelType, lang)}
          </text>
        ) : null,
      )}
    </svg>
  );
}
