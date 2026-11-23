import { useTranslation } from 'react-i18next';
import type { AiInsightHighlight, AiInsightResponse } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Button } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Skeleton';
import { formatBusinessDate } from '../../lib/format';
import type { BranchScope } from '../../lib/branch-scope';
import { useAiStatus, useAssistantOnline, useCanUseAssistant } from '../assistant/data';
import { useAssistantStore } from '../assistant/store';
import { useAskAssistant } from '../assistant/use-ask';
import { useAiInsight } from './insight-data';

type Lang = 'ar' | 'en';

/** 750 → "+7.5%", -1200 → "-12%". Display only; the figure comes from the server. */
export function formatChangeBp(bp: number): string {
  const v = Math.abs(bp) / 100;
  const txt = Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, '');
  return `${bp > 0 ? '+' : bp < 0 ? '-' : ''}${txt}%`;
}

function hourText(h: number, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', {
    hour: 'numeric',
    hour12: true,
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2024, 0, 1, h)));
}

const TONE = {
  up: 'text-primary',
  down: 'text-danger',
  flat: 'text-ink-soft',
} as const;

function Highlight({ h }: { h: AiInsightHighlight }) {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language === 'en' ? 'en' : 'ar';
  const itemName = h.item ? (lang === 'en' ? h.item.nameEn : h.item.nameAr) : null;
  return (
    <li
      data-testid="insight-highlight"
      data-kind={h.kind}
      className="inline-flex min-h-10 min-w-0 max-w-full flex-wrap items-center gap-x-2 rounded-2xl bg-ivory px-3 py-1.5 text-sm"
    >
      <span className="text-ink-soft">{t(`insight.highlight.${h.kind}`)}</span>
      {itemName && <span className="min-w-0 truncate font-medium text-ink">{itemName}</span>}
      {h.hour !== null && (
        <bdi dir="ltr" className="font-bold text-ink tabular-nums">
          {hourText(h.hour, lang)}
        </bdi>
      )}
      {h.amount !== null && <Amount halalas={h.amount} className="font-bold text-ink" />}
      {h.count !== null && (
        <bdi dir="ltr" className="font-bold text-ink tabular-nums">
          ×{h.count}
        </bdi>
      )}
      {h.changeBp !== null && (
        <bdi dir="ltr" className={`font-bold tabular-nums ${TONE[h.direction]}`}>
          {formatChangeBp(h.changeBp)}
        </bdi>
      )}
    </li>
  );
}

/**
 * The daily insight (ARCHITECTURE §21.9), above the dashboard KPIs. States: loading/pending →
 * skeleton; ready → texts in the UI language + up to 3 highlight chips + "Ask about this";
 * no_data → one muted line; disabled → nothing; unavailable → nothing, except the quota case
 * (a muted "resumes on <date>"). The numbers in the chips are the server's deterministic
 * highlights, the sentences are the model's.
 */
export function InsightCard({ scope }: { scope: BranchScope }) {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language === 'en' ? 'en' : 'ar';
  const can = useCanUseAssistant();
  const status = useAiStatus();
  const online = useAssistantOnline();
  const ask = useAskAssistant();
  const busy = useAssistantStore((s) => s.busy);
  const setOpen = useAssistantStore((s) => s.setOpen);
  const on = can && !!status.data?.enabled && status.data.insightEnabled;
  const q = useAiInsight(scope, on);
  if (!on) return null;
  const quota = status.data?.quota;

  if (q.isPending) return <InsightSkeleton />;
  const d: AiInsightResponse | undefined = q.data;
  if (!d) return null; // a failed request and nothing cached: stay out of the way
  if (d.state === 'pending') return <InsightSkeleton />;
  if (d.state === 'disabled') return null;
  if (d.state === 'no_data') {
    return (
      <p data-testid="insight-muted" className="rounded-2xl bg-white px-4 py-3 text-ink-soft">
        {t('insight.noData')}
      </p>
    );
  }
  if (d.state === 'unavailable') {
    if (d.reason !== 'quota') return null;
    return (
      <p data-testid="insight-muted" className="rounded-2xl bg-white px-4 py-3 text-ink-soft">
        {quota ? t('insight.resumesOn', { date: formatBusinessDate(quota.resetsOn, lang) }) : null}
      </p>
    );
  }

  const text = lang === 'en' ? d.en : d.ar;
  const askAbout = () => {
    if (busy) setOpen(true);
    else ask(t('assistant.suggestions.today_vs_yesterday'), 'today_vs_yesterday');
  };
  return (
    <section
      data-testid="insight-card"
      aria-labelledby="insight-title"
      className="min-w-0 rounded-3xl border border-sand bg-sand-soft/50 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="text-sm font-medium text-primary">
          {t('insight.title')} ·{' '}
          <span className="text-ink-soft">
            {t('insight.subjectDate', { date: formatBusinessDate(d.subjectDate, lang) })}
          </span>
        </p>
        {!online && (
          <p className="text-sm text-ink-soft" data-testid="insight-offline">
            {t('insight.offline')}
          </p>
        )}
      </div>
      <h2 id="insight-title" dir="auto" className="mt-1 text-xl font-bold text-ink">
        {text.title}
      </h2>
      <p dir="auto" className="mt-1 text-base leading-relaxed text-ink [overflow-wrap:anywhere]">
        {text.body}
      </p>
      {d.highlights.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {d.highlights.map((h) => (
            <Highlight key={h.kind} h={h} />
          ))}
        </ul>
      )}
      <div className="mt-3">
        <Button
          variant="outline"
          disabled={!online || quota?.state === 'reached'}
          onClick={askAbout}
          data-testid="insight-ask"
          className="max-sm:w-full"
        >
          {t('insight.ask')}
        </Button>
      </div>
    </section>
  );
}

function InsightSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-label={t('app.loading')}
      data-testid="insight-skeleton"
      className="rounded-3xl border border-line bg-white p-4 sm:p-5"
    >
      <Skeleton className="h-4 w-32 rounded-lg" />
      <Skeleton className="mt-3 h-6 w-2/3 rounded-lg" />
      <Skeleton className="mt-2 h-4 w-full rounded-lg" />
      <Skeleton className="mt-3 h-10 w-48 rounded-2xl" />
    </div>
  );
}
