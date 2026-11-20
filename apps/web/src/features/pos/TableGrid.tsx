import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TableDto } from '@diyaf/shared';
import { ScrollFade } from '../../components/ui/ScrollFade';
import { Amount } from '../../components/ui/Amount';
import { useKitchenSummaries, useTableOccupancy, type TableOccupancy } from '../../db/repos';
import { KitchenBadge } from '../kds/KitchenBadge';
import { useName } from '../admin/shared';
import { useAreaTables, useAreas } from './data';

const tone = {
  free: 'border-primary/30 bg-primary-soft text-primary-dark',
  occupied: 'border-sand bg-sand-soft text-ink',
  awaiting_payment: 'border-danger/40 bg-danger/10 text-danger',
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

  if (areas === undefined || occupancy === undefined)
    return <p className="p-6">{t('app.loading')}</p>;
  if (areas.length === 0) return <p className="p-6 text-ink-soft">{t('pos.tables.none')}</p>;

  return (
    <div className="flex h-full min-h-0 flex-col">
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
      <div className="mb-3 flex flex-wrap gap-4 text-sm text-ink-soft" aria-hidden>
        {(['free', 'occupied', 'awaiting_payment'] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-2">
            <span className={`size-4 rounded-md border ${tone[k]}`} />
            {t(`pos.tables.${k}`)}
          </span>
        ))}
      </div>
      <div className="grid flex-1 auto-rows-max grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] content-start gap-3 overflow-y-auto">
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
              {occ && <KitchenBadge state={kitchen?.[occ.orderId]?.state} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
