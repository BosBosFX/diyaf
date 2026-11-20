import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KDS_LINE_STATUSES, type KdsLineStatus, type KdsTicketDto } from '@diyaf/shared';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { LangToggle } from '../../components/LangToggle';
import { Logo } from '../../components/Logo';
import { Toaster } from '../../components/ui/Toaster';
import { ApiError } from '../../lib/api-client';
import { logout } from '../../lib/session';
import { useAuthStore } from '../../stores/auth-store';
import { toast } from '../../stores/toast-store';
import {
  KdsBumpError,
  bumpTicket,
  recallTicket,
  subscribeKdsNewTicket,
  useKdsBoard,
  useKdsRecall,
  useServerNow,
} from '../../sync/kds-feed';
import { useName } from '../admin/shared';
import { useDeviceStationId, useKdsStations } from './data';
import {
  isAudioUnlocked,
  playNewTicketTone,
  readMuted,
  readStation,
  unlockAudio,
  writeMuted,
  writeStation,
} from './sound';
import { TicketCard } from './TicketCard';

const colTone: Record<KdsLineStatus, string> = {
  new: 'bg-white text-ink',
  preparing: 'bg-sand text-ink',
  ready: 'bg-primary text-white',
};

function bumpErrorMessage(t: (k: string) => string, e: unknown): string {
  if (e instanceof KdsBumpError) return t(`kds.errors.${e.code}`);
  if (e instanceof ApiError) {
    const key = ['FORBIDDEN', 'NOT_FOUND', 'CONFLICT'].includes(e.code) ? e.code : 'UNKNOWN';
    return t(`kds.errors.${key}`);
  }
  return t('kds.errors.UNKNOWN');
}

/** /kds: three-column kitchen board (ARCHITECTURE §12.6). Online-only; the feed owns the data. */
export function KdsPage() {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const name = user ? (i18n.language === 'ar' ? user.nameAr : user.nameEn) : '';
  const nameOf = useName();
  const stations = useKdsStations();
  const deviceStation = useDeviceStationId();

  const [chosen, setChosen] = useState<string | null | undefined>(readStation);
  const filter = chosen !== undefined ? chosen : (deviceStation ?? null);
  const { columns, connection, synced } = useKdsBoard(filter);
  const recall = useKdsRecall(filter);
  const now = useServerNow(1000);

  const [muted, setMuted] = useState(readMuted);
  const [audioOk, setAudioOk] = useState(isAudioUnlocked);
  const [recallOpen, setRecallOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(
    () =>
      subscribeKdsNewTicket(() => {
        if (!readMuted()) playNewTicketTone();
      }),
    [],
  );

  const live = connection === 'open' && synced;

  const pickStation = (v: string) => {
    const id = v === 'all' ? null : v;
    setChosen(id);
    writeStation(id);
  };

  const toggleSound = async () => {
    const ok = await unlockAudio();
    setAudioOk(ok);
    const next = audioOk ? !muted : false;
    setMuted(next);
    writeMuted(next);
    if (ok && !next) playNewTicketTone();
  };

  const bump = async (ticket: KdsTicketDto, lineId?: string) => {
    // The first tap on the board also unlocks audio (autoplay policy).
    if (!audioOk) void unlockAudio().then(setAudioOk);
    const status =
      lineId !== undefined
        ? ticket.lines.find((l) => l.id === lineId)?.kitchenStatus === 'new'
          ? 'preparing'
          : 'ready'
        : ticket.status === 'new'
          ? 'preparing'
          : 'ready';
    setBusyId(ticket.id);
    try {
      await bumpTicket({ ticket, status, ...(lineId ? { lineIds: [lineId] } : {}) });
    } catch (e) {
      toast.error((t) => bumpErrorMessage(t, e));
    } finally {
      setBusyId(null);
    }
  };

  const connTone = live
    ? 'bg-white/20 text-white'
    : connection === 'unauthorized'
      ? 'bg-danger text-white'
      : 'bg-sand text-ink';

  return (
    <div className="flex h-dvh flex-col bg-ivory">
      <header className="flex min-h-16 shrink-0 flex-wrap items-center gap-3 bg-primary px-4 py-2 text-white">
        <Logo size={36} />
        <h1 className="text-xl font-bold">{t('kds.title')}</h1>
        <label className="ms-2 flex items-center gap-2 text-base">
          <span>{t('kds.station')}</span>
          <select
            aria-label={t('kds.station')}
            value={filter ?? 'all'}
            onChange={(e) => pickStation(e.target.value)}
            className="min-h-12 rounded-2xl border border-line bg-white px-3 text-lg text-ink"
          >
            <option value="all">{t('kds.allStations')}</option>
            {stations?.map((s) => (
              <option key={s.id} value={s.id}>
                {nameOf(s)}
              </option>
            ))}
          </select>
        </label>
        <span
          role="status"
          data-testid="kds-connection"
          data-state={live ? 'open' : connection}
          className={`inline-flex min-h-12 items-center gap-2 rounded-2xl px-4 text-base font-medium ${connTone}`}
        >
          <span aria-hidden className={`size-3 rounded-full ${live ? 'bg-sand' : 'bg-white/70'}`} />
          {t(`kds.conn.${live ? 'open' : connection === 'open' ? 'connecting' : connection}`)}
        </span>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => void toggleSound()}
          aria-pressed={!muted}
          className="min-h-12 rounded-2xl bg-white/15 px-4 text-lg font-medium active:bg-white/30"
        >
          {!audioOk && !muted ? t('kds.enableSound') : muted ? t('kds.soundOff') : t('kds.soundOn')}
        </button>
        <button
          type="button"
          onClick={() => setRecallOpen(true)}
          className="min-h-12 rounded-2xl bg-white/15 px-4 text-lg font-medium active:bg-white/30"
        >
          {t('kds.recall')}
        </button>
        <span className="text-base">{name}</span>
        <LangToggle className="text-ink" />
        <button
          type="button"
          onClick={() => void logout()}
          className="min-h-12 rounded-2xl bg-white/15 px-4 text-lg font-medium active:bg-white/30"
        >
          {t('common.logout')}
        </button>
      </header>

      {!live && (
        <p role="alert" className="shrink-0 bg-sand-soft px-4 py-2 text-center text-base">
          {t('kds.banner')}
        </p>
      )}

      <main className={`grid min-h-0 flex-1 grid-cols-3 gap-3 p-3 ${live ? '' : 'opacity-70'}`}>
        {KDS_LINE_STATUSES.map((status) => (
          <section
            key={status}
            aria-label={t(`kds.col.${status}`)}
            data-testid={`kds-col-${status}`}
            className="flex min-h-0 flex-col rounded-3xl bg-line/40"
          >
            <h2
              className={`flex items-center justify-between rounded-t-3xl px-4 py-3 text-xl font-bold ${colTone[status]}`}
            >
              <span>{t(`kds.col.${status}`)}</span>
              <bdi dir="ltr" className="tabular-nums">
                {columns[status].length}
              </bdi>
            </h2>
            <div className="flex-1 space-y-3 overflow-y-auto p-3">
              {columns[status].length === 0 && (
                <p className="py-6 text-center text-ink-soft">{t('kds.empty')}</p>
              )}
              {columns[status].map((tk) => (
                <TicketCard
                  key={tk.id}
                  ticket={tk}
                  now={now}
                  disabled={!live}
                  busy={busyId === tk.id}
                  onBump={(x) => void bump(x)}
                  onBumpLine={(x, id) => void bump(x, id)}
                />
              ))}
            </div>
          </section>
        ))}
      </main>

      <Dialog open={recallOpen} onClose={() => setRecallOpen(false)} title={t('kds.recallTitle')}>
        {recall.length === 0 ? (
          <p className="text-ink-soft">{t('kds.recallNone')}</p>
        ) : (
          <ul className="space-y-3">
            {recall.map((tk) => (
              <li key={tk.id} className="flex items-center gap-3 rounded-2xl bg-white p-3">
                <div className="min-w-0 flex-1">
                  <bdi dir="ltr" className="block text-xl font-bold text-primary">
                    {tk.ticketLabel}
                  </bdi>
                  <div className="text-base text-ink-soft">
                    {[t(`pos.type.${tk.orderType}`), tk.tableName].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => {
                    recallTicket(tk.id);
                    setRecallOpen(false);
                  }}
                >
                  {t('kds.recallAction')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
      <Toaster />
    </div>
  );
}
