import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { requestPush } from '../../sync/push';
import { retryFailedOps } from '../../sync/outbox';
import { toast } from '../../stores/toast-store';
import { useFailedOps } from './data';
import { formatDateTimeText } from '../../lib/format';
import { useSyncStatus } from '../../sync/status';

/** Offline badge + pending-sync counter (ARCHITECTURE §11.4). Reads the sync status store only. */
export function SyncPill({ compact = false }: { compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const online = useSyncStatus((s) => s.online);
  const pending = useSyncStatus((s) => s.pending);
  const failed = useSyncStatus((s) => s.failed);
  const pushing = useSyncStatus((s) => s.pushing);
  const [open, setOpen] = useState(false);
  const last = useSyncStatus((s) => s.lastPushedAt ?? s.lastPulledAt);

  // P2-14: when the pending count drains to 0 after the connection returned, say so once.
  const prevPending = useRef(pending);
  const wasOffline = useRef(!online);
  useEffect(() => {
    if (!online) wasOffline.current = true;
    if (online && pending === 0 && prevPending.current > 0 && wasOffline.current) {
      wasOffline.current = false;
      toast.success({ key: 'pos.sync.drained' });
    }
    prevPending.current = pending;
  }, [online, pending]);

  const base =
    'inline-flex min-h-12 items-center gap-2 whitespace-nowrap rounded-full px-3 text-base font-medium';
  // Phone header: dot (+ the count when there is one); the full label moves to aria-label.
  const cbase =
    'inline-flex min-h-12 min-w-12 items-center justify-center gap-1.5 rounded-full px-3 text-base font-bold';
  const dot = (cls: string) => <span aria-hidden className={`size-2.5 rounded-full ${cls}`} />;

  return (
    <div className="flex items-center gap-2" data-testid="sync-pill">
      {!online && (
        <span
          className={`${compact ? cbase : base} bg-sand text-ink`}
          role="status"
          aria-label={compact ? t('pos.sync.offline') : undefined}
        >
          {dot('bg-ink')}
          {!compact && t('pos.sync.offline')}
        </span>
      )}
      {failed > 0 && (
        <button
          type="button"
          className={`${compact ? cbase : base} bg-danger/10 text-danger active:bg-danger/20`}
          aria-label={compact ? t('pos.sync.failed', { count: failed }) : undefined}
          onClick={() => setOpen(true)}
        >
          {dot('bg-danger')}
          {compact ? failed : t('pos.sync.failed', { count: failed })}
        </button>
      )}
      {open && <FailedOpsDialog onClose={() => setOpen(false)} />}
      {pending > 0 && (
        <span
          className={`${compact ? cbase : base} bg-sand-soft text-ink`}
          role="status"
          aria-label={compact ? t('pos.sync.pending', { count: pending }) : undefined}
        >
          {pushing ? (
            <span
              aria-hidden
              className="size-4 animate-spin rounded-full border-2 border-ink/30 border-t-ink"
            />
          ) : (
            dot('bg-sand')
          )}
          {compact ? pending : t('pos.sync.pending', { count: pending })}
        </span>
      )}
      {online && pending === 0 && failed === 0 && (
        <span
          className={`${compact ? cbase : base} bg-primary-soft text-primary-dark`}
          role="status"
          aria-label={compact ? t('pos.sync.synced') : undefined}
          title={last ? formatDateTimeText(last, i18n.language) : undefined}
        >
          {dot('bg-primary')}
          {!compact && t('pos.sync.synced')}
        </span>
      )}
    </div>
  );
}

function FailedOpsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const ops = useFailedOps();
  const [busy, setBusy] = useState(false);

  const retry = async () => {
    setBusy(true);
    try {
      const n = await retryFailedOps();
      requestPush();
      toast.success({ key: 'pos.sync.retried', params: { count: n } });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('pos.sync.failedTitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button disabled={busy || !ops?.length} onClick={() => void retry()}>
            {t('pos.sync.retry')}
          </Button>
        </>
      }
    >
      <p className="mb-4 text-base text-ink-soft">{t('pos.sync.failedBody')}</p>
      <ul className="flex flex-col gap-2">
        {ops?.map((o) => (
          <li key={o.opId} className="rounded-2xl border border-line bg-white px-4 py-3">
            <div className="font-bold">
              {t(`pos.sync.action.${o.action.split('.').pop() ?? o.action}`, {
                defaultValue: o.action,
              })}
            </div>
            <div className="text-sm text-ink-soft">
              {o.lastError
                ? t(`pos.sync.reasons.${o.lastError.code}`, {
                    defaultValue: t('pos.sync.reasonUnknown'),
                  })
                : t('pos.sync.noReason')}
            </div>
            {o.lastError && (
              <bdi dir="ltr" className="text-xs text-ink-soft/70">
                {o.lastError.code}
              </bdi>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
