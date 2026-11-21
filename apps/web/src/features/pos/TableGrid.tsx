import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { TableDto } from '@diyaf/shared';
import { ScrollFade } from '../../components/ui/ScrollFade';
import { Amount } from '../../components/ui/Amount';
import { useKitchenSummaries, useTableOccupancy, type TableOccupancy } from '../../db/repos';
import { KitchenStatus } from './cart/KitchenStatus';
import { useName } from '../admin/shared';
import { useAreaTables, useAreas } from './data';

const tone = {
  free: 'border-primary/30 bg-primary-soft text-primary-dark',
  occupied: 'border-sand bg-sand-soft text-ink',
  awaiting_payment: 'border-danger/40 bg-danger/10 text-danger',
} as const;

/** Elapsed since `iso`, refreshed every 60 s (one timer for the whole grid). */
function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function sinceLabel(t: TFunction, now: number, since: string): string {
  const mins = Math.max(0, Math.floor((now - Date.parse(since)) / 60000));
  if (mins < 60) return t('pos.tables.since', { min: mins });
  return t('pos.tables.sinceHours', {
    h: Math.floor(mins / 60),
    min: String(mins % 60).padStart(2, '0'),
  });
}

const dot = {
  free: 'bg-primary-soft border-primary/30',
  occupied: 'bg-sand-soft border-sand',
  awaiting_payment: 'bg-danger/10 border-danger/40',
} as const;

/**
 * Areas as tabs, tables coloured free / occupied / awaiting payment from the open orders.
 * `onFree` for a free table; `onOccupied` for a taken one (omit to disable them, e.g. when picking).
 */
export function TableGrid({
  onFree,
  onOccupied,
}: {
  onFree: (table: TableDto) => void;
  onOccupied?: (occupancy: TableOccupancy, table: TableDto) => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const areas = useAreas();
  const occupancy = useTableOccupancy();
  const kitchen = useKitchenSummaries();
  const [picked, setPicked] = useState<string | null>(null);
  const areaId = picked ?? areas?.[0]?.id ?? null;
  const tables = useAreaTables(areaId);
  const now = useMinuteNow();

  if (areas === undefined || occupancy === undefined)
    return <p className="p-6">{t('app.loading')}</p>;
  if (areas.length === 0) return <p className="p-6 text-ink-soft">{t('pos.tables.none')}</p>;

  return (
    <div className="flex flex-col">
      <ScrollFade role="tablist" className="pb-2">
        {areas.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={a.id === areaId}
            onClick={() => setPicked(a.id)}
            className={`min-h-12 shrink-0 rounded-2xl px-6 text-lg font-medium ${
              a.id === areaId ? 'bg-primary text-white' : 'bg-white text-ink active:bg-primary-soft'
            }`}
          >
            {nameOf(a)}
          </button>
        ))}
      </ScrollFade>
      <div className="mb-3 flex flex-wrap gap-2" data-testid="tables-legend">
        {(['free', 'occupied', 'awaiting_payment'] as const).map((k) => (
          <span
            key={k}
            className="inline-flex min-h-8 items-center gap-2 rounded-full border border-line bg-white px-3 text-sm text-ink"
          >
            <span className={`size-3 rounded-full border ${dot[k]}`} />
            {t(`pos.tables.${k}`)}
          </span>
        ))}
      </div>
      <div className="grid auto-rows-max grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] content-start gap-3">
        {tables?.map((tb) => {
          const occ = occupancy[tb.id];
          const state = occ ? occ.status : 'free';
          const disabled = occ ? !onOccupied : false;
          return (
            <button
              key={tb.id}
              type="button"
              disabled={disabled}
              data-state={state}
              onClick={() => (occ ? onOccupied?.(occ, tb) : onFree(tb))}
              className={`flex min-h-28 flex-col items-center justify-center gap-1 rounded-3xl border-2 p-3 disabled:opacity-50 ${tone[state]}`}
            >
              <span className="text-2xl font-bold">{tb.name}</span>
              <span className="text-sm">
                {occ ? (
                  <Amount halalas={occ.total} />
                ) : (
                  t('pos.tables.seats', { count: tb.capacity })
                )}
              </span>
              <span className="text-sm font-medium">{t(`pos.tables.${state}`)}</span>
              {occ && (
                <span className="text-sm tabular-nums" data-testid="table-since">
                  {sinceLabel(t, now, occ.since)}
                </span>
              )}
              {occ && <KitchenStatus summary={kitchen?.[occ.orderId]} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
