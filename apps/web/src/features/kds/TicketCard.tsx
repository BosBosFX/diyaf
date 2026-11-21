import { Button } from '../../components/ui/Button';
import { useTranslation } from 'react-i18next';
import { kdsElapsedLevel, type KdsElapsedLevel, type KdsTicketDto } from '@diyaf/shared';

const levelTone: Record<KdsElapsedLevel, string> = {
  ok: 'bg-primary-soft text-primary-dark',
  warn: 'bg-sand text-ink',
  late: 'bg-danger text-white',
};

const levelBorder: Record<KdsElapsedLevel, string> = {
  ok: 'border-transparent',
  warn: 'border-sand',
  late: 'border-danger',
};

function mmss(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * One KDS ticket: label, type/table, elapsed timer coloured at 10/20 min, lines with modifiers
 * and notes. Tapping a line bumps that line; the big card button bumps the whole ticket.
 * All handlers are passed in; this component does no I/O.
 */
export function TicketCard({
  ticket,
  now,
  disabled,
  busy,
  onBump,
  onBumpLine,
  onServe,
  stationLabel = null,
  splitCount = 1,
}: {
  ticket: KdsTicketDto;
  /** Server-adjusted epoch ms (one clock for the whole board). */
  now: number;
  disabled: boolean;
  busy: boolean;
  onBump: (ticket: KdsTicketDto) => void;
  onBumpLine: (ticket: KdsTicketDto, lineId: string) => void;
  /** X2: mark a Ready ticket Served (the ticket then leaves the board). */
  onServe?: (ticket: KdsTicketDto) => void;
  /** P1-05: station name chip; null = hidden (the filter already names the station). */
  stationLabel?: string | null;
  /** P1-05: how many tickets this order has on the board (>1 shows the split note). */
  splitCount?: number;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const isReady = ticket.status === 'ready';
  const level = isReady ? 'ok' : kdsElapsedLevel(ticket.activeSince, now);
  const elapsed = now - Date.parse(ticket.activeSince);

  const where = [
    t(`pos.type.${ticket.orderType}`),
    ticket.tableName,
    ticket.guests ? t('kds.guests', { count: ticket.guests }) : null,
    ticket.customerName,
  ].filter(Boolean);

  return (
    <article
      data-testid="kds-ticket"
      data-status={ticket.status}
      data-level={level}
      className={`rounded-3xl border-2 bg-white p-3 shadow-sm ${levelBorder[level]} ${
        disabled ? 'opacity-60' : ''
      }`}
    >
      <header className="mb-2 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <bdi dir="ltr" className="text-2xl font-bold text-primary">
              {ticket.ticketLabel}
            </bdi>
            {stationLabel && (
              <span
                data-testid="kds-station-chip"
                className="rounded-full bg-sand-soft px-3 py-1 text-base text-ink"
              >
                {stationLabel}
              </span>
            )}
            <span className="text-base text-ink-soft">{where.join(' · ')}</span>
          </div>
          {splitCount > 1 && (
            <div data-testid="kds-split-note" className="text-base text-ink-soft">
              {t('kds.splitNote', { count: splitCount })}
            </div>
          )}
        </div>
        {!isReady && (
          <span
            data-testid="kds-timer"
            className={`shrink-0 rounded-2xl px-3 py-1 text-xl font-bold ${levelTone[level]}`}
          >
            <bdi dir="ltr" className="tabular-nums">
              {mmss(elapsed)}
            </bdi>
          </span>
        )}
      </header>

      {ticket.orderNote && (
        <p className="mb-2 rounded-xl bg-sand-soft px-3 py-2 text-base">{ticket.orderNote}</p>
      )}

      <ul className="divide-y divide-line">
        {ticket.lines.map((l) => {
          const next = l.kitchenStatus === 'new' ? 'lineStart' : 'lineReady';
          const done = l.kitchenStatus === 'ready';
          return (
            <li key={l.id}>
              <button
                type="button"
                disabled={disabled || busy || done}
                aria-label={done ? undefined : `${t(`kds.${next}`)}: ${ar ? l.nameAr : l.nameEn}`}
                onClick={() => onBumpLine(ticket, l.id)}
                className="flex min-h-12 w-full items-start gap-3 py-2 text-start disabled:opacity-100"
              >
                <bdi dir="ltr" className="min-w-8 text-xl font-bold tabular-nums">
                  {l.qty}×
                </bdi>
                <span className="min-w-0 flex-1">
                  <span
                    className={`block text-xl font-medium ${done ? 'text-ink-soft line-through' : ''}`}
                  >
                    {ar ? l.nameAr : l.nameEn}
                  </span>
                  {l.modifiers.length > 0 && (
                    <span className="block text-base text-ink-soft">
                      {l.modifiers
                        .map((m) => `${ar ? m.nameAr : m.nameEn}${m.qty > 1 ? ` ×${m.qty}` : ''}`)
                        .join('، ')}
                    </span>
                  )}
                  {l.note && (
                    <span className="block text-base font-medium text-danger">{l.note}</span>
                  )}
                </span>
                {l.kitchenStatus === 'preparing' && (
                  <span className="shrink-0 rounded-full bg-sand-soft px-2 py-0.5 text-sm">
                    {t('kds.col.preparing')}
                  </span>
                )}
                {done && <span className="shrink-0 text-primary">✓</span>}
              </button>
            </li>
          );
        })}
      </ul>

      {isReady && onServe && !ticket.servedAt && (
        <Button
          variant="outline"
          size="xl"
          className="mt-3 w-full"
          disabled={disabled || busy}
          onClick={() => onServe(ticket)}
        >
          {t('kds.served')}
        </Button>
      )}

      {isReady && (
        <p className="mt-2 text-center text-sm text-ink-soft" data-testid="kds-clear-hint">
          {ticket.clearAt
            ? t('kds.clearsIn', {
                min: Math.max(1, Math.ceil((Date.parse(ticket.clearAt) - now) / 60000)),
              })
            : t('kds.clearsWhenPaid')}
        </p>
      )}

      {!isReady && (
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => onBump(ticket)}
          className="mt-3 flex min-h-14 w-full items-center justify-center rounded-2xl bg-primary text-xl font-bold text-white active:bg-primary-dark disabled:opacity-50"
        >
          {ticket.status === 'new' ? t('kds.start') : t('kds.markReady')}
        </button>
      )}
    </article>
  );
}
