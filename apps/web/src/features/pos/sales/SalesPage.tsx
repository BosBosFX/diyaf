import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { REASON_MAX } from '@diyaf/shared';
import { Amount } from '../../../components/ui/Amount';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { EmptyState } from '../../../components/ui/EmptyState';
import { salesRepo, useOpenShift } from '../../../db/repos';
import { MetaLine } from './MetaLine';
import { useAuthStore } from '../../../stores/auth-store';
import { toast } from '../../../stores/toast-store';
import { salesErrorMessage } from '../errors';
import { ManagerPinDialog } from '../ManagerPinDialog';
import { useShiftSales, type SaleRow } from './data';

/** /pos/sales: this shift's paid and refunded invoices; reprint a receipt or refund (manager PIN). */
export function SalesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const shift = useOpenShift();
  const sales = useShiftSales(shift?.id);
  const userId = useAuthStore((s) => s.user?.id ?? '');
  const [params] = useSearchParams();
  const [query, setQuery] = useState(() => params.get('q') ?? '');
  const [target, setTarget] = useState<SaleRow | null>(null);
  const [reason, setReason] = useState('');
  const [askPin, setAskPin] = useState(false);
  const [busy, setBusy] = useState(false);

  const q = query.trim().toLowerCase();
  const shown = (sales ?? []).filter(
    (s) =>
      q === '' ||
      s.invoice.invoiceNumber.toLowerCase().includes(q) ||
      (s.creditNote?.invoiceNumber.toLowerCase().includes(q) ?? false),
  );

  const closeAll = () => {
    setTarget(null);
    setReason('');
    setAskPin(false);
  };

  const refund = async (approvedBy: string) => {
    if (!target || busy) return;
    setBusy(true);
    try {
      const res = await salesRepo.refundOrder({
        orderId: target.aggregate.order.id,
        expectedVersion: target.aggregate.order.version,
        reason: reason.trim(),
        approvedBy,
        userId,
      });
      toast.success({ key: 'pos.sales.done' });
      closeAll();
      void navigate(`/pos/receipt/${res.creditNote.id}?autoprint=1`);
    } catch (e) {
      toast.error((t) => salesErrorMessage(t, e));
      closeAll();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page-pad">
      <div className="sticky top-0 z-10 -mx-[var(--page-pad)] -mt-[var(--page-pad)] mb-4 flex flex-wrap items-center gap-3 bg-ivory px-[var(--page-pad)] pt-[var(--page-pad)] pb-3">
        <h1 className="text-2xl font-bold text-primary">{t('pos.sales.title')}</h1>
        <input
          type="search"
          dir="ltr"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('pos.sales.search')}
          aria-label={t('pos.sales.search')}
          className="min-h-12 w-full rounded-2xl md:ms-auto md:w-72 border border-line bg-white px-4 text-lg"
        />
      </div>

      {sales === undefined && <p>{t('app.loading')}</p>}
      {sales && sales.length === 0 && <EmptyState title={t('pos.sales.empty')} />}
      {sales && sales.length > 0 && shown.length === 0 && (
        <EmptyState
          size="compact"
          title={t('pos.sales.noMatch')}
          action={
            <Button variant="outline" onClick={() => setQuery('')}>
              {t('pos.sales.clearSearch')}
            </Button>
          }
        />
      )}

      <ul className="grid gap-3 lg:grid-cols-2">
        {shown.map((s) => {
          const refunded = s.aggregate.order.status === 'refunded';
          return (
            <li
              key={s.invoice.id}
              data-testid="sale-row"
              className="flex items-center gap-4 rounded-3xl bg-white p-4 shadow-sm max-md:flex-col max-md:items-stretch"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <bdi dir="ltr" className="text-xl font-bold text-primary">
                    {s.invoice.invoiceNumber}
                  </bdi>
                  <Badge tone={refunded ? 'danger' : 'green'}>
                    {t(refunded ? 'pos.sales.refunded' : 'pos.sales.paid')}
                  </Badge>
                </div>
                <MetaLine iso={s.invoice.issuedAt} />
                <div className="mt-1 text-lg font-bold">
                  <Amount halalas={s.invoice.total} />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 md:flex-col max-md:[&>button]:flex-1">
                <Button
                  variant="outline"
                  onClick={() => void navigate(`/pos/receipt/${s.invoice.id}?copy=1`)}
                >
                  {t('pos.sales.receipt')}
                </Button>
                {s.creditNote && (
                  <Button
                    variant="outline"
                    onClick={() => void navigate(`/pos/receipt/${s.creditNote?.id}?copy=1`)}
                  >
                    {t('pos.sales.creditNote')}
                  </Button>
                )}
                {!refunded && (
                  <Button variant="danger-outline" onClick={() => setTarget(s)}>
                    {t('pos.sales.refund')}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <Dialog
        open={target !== null && !askPin}
        onClose={closeAll}
        title={t('pos.sales.refundTitle', { number: target?.invoice.invoiceNumber ?? '' })}
        footer={
          <>
            <Button variant="outline" onClick={closeAll}>
              {t('common.cancel')}
            </Button>
            <Button disabled={reason.trim() === ''} onClick={() => setAskPin(true)}>
              {t('pos.sales.continue')}
            </Button>
          </>
        }
      >
        <label htmlFor="refund-reason" className="mb-2 block text-lg font-medium">
          {t('pos.sales.reason')}
        </label>
        <textarea
          id="refund-reason"
          value={reason}
          maxLength={REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          className="w-full rounded-xl border border-line px-4 py-3 text-lg"
        />
        <p className="mt-1 text-sm text-ink-soft">{t('pos.sales.reasonHint')}</p>
      </Dialog>

      <ManagerPinDialog
        open={target !== null && askPin}
        title={t('pos.sales.approveTitle')}
        context={
          target && (
            <>
              {t('pos.sales.approveContext')} <bdi dir="ltr">{target.invoice.invoiceNumber}</bdi>
              {' · '}
              <Amount halalas={target.invoice.total} />
            </>
          )
        }
        onApproved={(id) => void refund(id)}
        onClose={() => setAskPin(false)}
      />
    </div>
  );
}
