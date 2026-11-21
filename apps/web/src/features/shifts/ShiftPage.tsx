import { useState } from 'react';
import { APPROVER_ROLES } from '@diyaf/shared';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Amount } from '../../components/ui/Amount';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { useCashMovements, useLastClosedShift, useOpenShift } from '../../db/repos';
import { DateTime } from '../../components/ui/DateTime';
import { useAuthStore } from '../../stores/auth-store';
import { ManagerPinDialog } from '../pos/ManagerPinDialog';
import { CashDialog } from './CashDialog';
import { hasXApproval, rememberXApproval } from './x-approval';

/** /pos/shift: shift facts (the expected drawer total stays hidden: blind count), cash movements, actions. */
export function ShiftPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const shift = useOpenShift();
  const movements = useCashMovements(shift?.id);
  const lastClosed = useLastClosedShift();
  const [dialog, setDialog] = useState<'in' | 'out' | null>(null);
  const [askX, setAskX] = useState(false);
  const role = useAuthStore((s) => s.user?.role);
  const isApprover = !!role && (APPROVER_ROLES as readonly string[]).includes(role);

  if (!shift) return <p className="p-6">{t('app.loading')}</p>;

  const action =
    'flex min-h-20 items-center justify-center rounded-3xl text-xl font-bold active:opacity-80';
  return (
    <div className="page-pad grid gap-4 lg:grid-cols-[2fr_3fr]">
      <section className="space-y-4">
        <div className="rounded-3xl bg-white p-5 shadow-sm">
          <h1 className="mb-3 text-2xl font-bold text-primary">{t('shifts.title')}</h1>
          <dl className="space-y-2 text-lg">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-soft">{t('shifts.openedAt')}</dt>
              <dd>
                <DateTime iso={shift.openedAt} />
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-soft">{t('shifts.openingFloat')}</dt>
              <dd className="font-bold">
                <Amount halalas={shift.openingFloat} />
              </dd>
            </div>
          </dl>
          <p className="mt-3 rounded-xl bg-sand-soft px-4 py-2 text-sm">{t('shifts.blindNote')}</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            className={`${action} bg-primary text-white`}
            onClick={() => setDialog('in')}
          >
            {t('shifts.cashIn')}
          </button>
          <button
            type="button"
            className={`${action} bg-sand text-ink`}
            onClick={() => setDialog('out')}
          >
            {t('shifts.cashOut')}
          </button>
          <button
            type="button"
            className={`${action} bg-white text-primary shadow-sm`}
            onClick={() => {
              const url = `/pos/shift/report/${shift.id}?kind=x`;
              if (isApprover || hasXApproval(shift.id)) void navigate(url);
              else setAskX(true);
            }}
          >
            {t('shifts.xReport')}
          </button>
          <button
            type="button"
            className={`${action} border border-danger/40 bg-white text-danger active:bg-danger-soft`}
            onClick={() => void navigate('/pos/shift/close')}
          >
            {t('shifts.closeShift')}
          </button>
        </div>
        {lastClosed && (
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => void navigate(`/pos/shift/report/${lastClosed.id}?kind=z`)}
          >
            {t('shifts.lastZ')}
          </Button>
        )}
      </section>

      <section className="rounded-3xl bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-xl font-bold">{t('shifts.movements')}</h2>
        {movements === undefined ? (
          <p>{t('app.loading')}</p>
        ) : movements.length === 0 ? (
          <EmptyState size="compact" title={t('shifts.noMovements')} />
        ) : (
          <ul className="divide-y divide-line" data-testid="cash-movements">
            {movements.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-3">
                <Badge tone={m.type === 'in' ? 'green' : 'sand'}>
                  {t(m.type === 'in' ? 'shifts.in' : 'shifts.out')}
                </Badge>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-lg">{m.reason}</div>
                  <div className="text-sm text-ink-soft">
                    <DateTime iso={m.createdAt} />
                  </div>
                </div>
                <span className="text-lg font-bold">
                  <Amount halalas={m.type === 'in' ? m.amount : -m.amount} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ManagerPinDialog
        open={askX}
        title={t('shifts.xApprove')}
        context={t('shifts.xApproveContext')}
        onClose={() => setAskX(false)}
        onApproved={(approvedBy) => {
          setAskX(false);
          rememberXApproval(shift.id, approvedBy);
          void navigate(`/pos/shift/report/${shift.id}?kind=x`, { state: { approvedBy } });
        }}
      />
      {dialog && <CashDialog type={dialog} open onClose={() => setDialog(null)} />}
    </div>
  );
}
