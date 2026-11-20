import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { formatTicketLabel, type OrderAggregate } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { salesRepo, useKitchenSummaries, useOpenOrders, useOpenShift } from '../../db/repos';
import { KitchenBadge } from '../kds/KitchenBadge';
import { formatDateTime } from '../../lib/format';
import { toast } from '../../stores/toast-store';
import { useDeviceStore } from '../../stores/device-store';
import { useTableNames } from './data';
import { useShiftOrderTabs, type ClosedOrderRow, type SaleRow } from './sales/data';
import { salesErrorMessage } from './errors';

const statusTone: Record<string, BadgeTone> = { open: 'green', held: 'sand', billed: 'danger' };

const TABS = ['active', 'paid', 'closed'] as const;
type Tab = (typeof TABS)[number];

/**
 * /pos/orders: Active (open, held, awaiting payment) · Paid · Closed (cancelled + refunded) for
 * the current shift, all from Dexie (works offline). URL state `?tab=`.
 */
export function OrdersPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = TABS.find((x) => x === raw) ?? 'active';
  const active = useOpenOrders();
  const shift = useOpenShift();
  const tabs = useShiftOrderTabs(shift?.id);
  const counts: Record<Tab, number | undefined> = {
    active: active?.length,
    paid: tabs?.paid.length,
    closed: tabs?.closed.length,
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 px-4 pt-4">
        <h1 className="text-2xl font-bold text-primary">{t('pos.orders.title')}</h1>
        <div role="tablist" aria-label={t('pos.orders.title')} className="flex gap-2">
          {TABS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setParams(k === 'active' ? {} : { tab: k }, { replace: true })}
              className={`min-h-12 rounded-2xl px-5 text-lg font-medium ${
                tab === k ? 'bg-primary text-white' : 'bg-white text-ink active:bg-primary-soft'
              }`}
            >
              {t(`pos.orders.tab.${k}`)}
              <bdi dir="ltr" className="ms-2 text-base opacity-80">
                {counts[k] ?? '…'}
              </bdi>
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {tab === 'active' && <ActiveOrders orders={active} />}
        {tab === 'paid' && <PaidOrders rows={tabs?.paid} />}
        {tab === 'closed' && <ClosedOrders rows={tabs?.closed} />}
      </div>
    </div>
  );
}

function PaidOrders({ rows }: { rows: SaleRow[] | undefined }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const tableNames = useTableNames();
  const code = useDeviceStore((s) => s.info?.code ?? '');
  if (rows === undefined) return <p className="p-6">{t('app.loading')}</p>;
  if (rows.length === 0)
    return (
      <div className="p-6">
        <EmptyState title={t('pos.orders.paidEmpty')} />
      </div>
    );
  return (
    <ul className="grid h-full gap-3 overflow-y-auto p-4 lg:grid-cols-2" data-testid="paid-list">
      {rows.map((r) => {
        const o = r.aggregate.order;
        return (
          <li
            key={o.id}
            data-testid="paid-row"
            className="flex items-center gap-4 rounded-3xl bg-white p-4 shadow-sm"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <bdi dir="ltr" className="text-xl font-bold text-primary">
                  {formatTicketLabel(code, o.ticketNo)}
                </bdi>
                <bdi dir="ltr" className="text-base text-ink-soft">
                  {r.invoice.invoiceNumber}
                </bdi>
              </div>
              <div className="mt-1 text-base text-ink-soft">
                {t(`pos.type.${o.type}`)}
                {o.tableId && tableNames?.[o.tableId] ? ` · ${tableNames[o.tableId]}` : ''}
                {' · '}
                {formatDateTime(r.invoice.issuedAt, i18n.language)}
              </div>
              <div className="mt-1 text-lg font-bold">
                <Amount halalas={r.invoice.total} />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Button
                variant="secondary"
                onClick={() => void navigate(`/pos/receipt/${r.invoice.id}?copy=1`)}
              >
                {t('pos.sales.receipt')}
              </Button>
              <Button
                variant="danger"
                onClick={() =>
                  void navigate(`/pos/sales?q=${encodeURIComponent(r.invoice.invoiceNumber)}`)
                }
              >
                {t('pos.sales.refund')}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ClosedOrders({ rows }: { rows: ClosedOrderRow[] | undefined }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const tableNames = useTableNames();
  const code = useDeviceStore((s) => s.info?.code ?? '');
  if (rows === undefined) return <p className="p-6">{t('app.loading')}</p>;
  if (rows.length === 0)
    return (
      <div className="p-6">
        <EmptyState title={t('pos.orders.closedEmpty')} />
      </div>
    );
  return (
    <ul className="grid h-full gap-3 overflow-y-auto p-4 lg:grid-cols-2" data-testid="closed-list">
      {rows.map((r) => {
        const o = r.aggregate.order;
        const refunded = o.status === 'refunded';
        const reason = refunded ? r.creditNote?.creditReason : o.cancelReason;
        return (
          <li
            key={o.id}
            data-testid="closed-row"
            className="flex items-center gap-4 rounded-3xl bg-white p-4 shadow-sm"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <bdi dir="ltr" className="text-xl font-bold text-primary">
                  {formatTicketLabel(code, o.ticketNo)}
                </bdi>
                <Badge tone={refunded ? 'danger' : 'gray'}>
                  {t(refunded ? 'pos.sales.refunded' : 'pos.orders.status.cancelled')}
                </Badge>
              </div>
              {reason && (
                <div className="mt-1 text-base">
                  {t('pos.orders.reason')}: {reason}
                </div>
              )}
              <div className="mt-1 text-base text-ink-soft">
                {t(`pos.type.${o.type}`)}
                {o.tableId && tableNames?.[o.tableId] ? ` · ${tableNames[o.tableId]}` : ''}
                {' · '}
                {formatDateTime(
                  r.creditNote?.issuedAt ?? o.cancelledAt ?? o.createdAt,
                  i18n.language,
                )}
              </div>
              <div className="mt-1 text-lg font-bold">
                <Amount halalas={o.total} />
              </div>
            </div>
            {r.creditNote && (
              <Button
                variant="secondary"
                onClick={() => void navigate(`/pos/receipt/${r.creditNote?.id}?copy=1`)}
              >
                {t('pos.sales.creditNote')}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ActiveOrders({ orders }: { orders: OrderAggregate[] | undefined }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const tableNames = useTableNames();
  const kitchen = useKitchenSummaries();
  const code = useDeviceStore((s) => s.info?.code ?? '');
  const [busy, setBusy] = useState<string | null>(null);

  const resume = async (a: OrderAggregate) => {
    setBusy(a.order.id);
    try {
      await salesRepo.resumeOrder({ orderId: a.order.id, expectedVersion: a.order.version });
      void navigate(`/pos/order/${a.order.id}`);
    } catch (e) {
      toast.error((t) => salesErrorMessage(t, e));
    } finally {
      setBusy(null);
    }
  };

  if (orders === undefined) return <p className="p-6">{t('app.loading')}</p>;
  if (orders.length === 0) {
    return (
      <div className="p-6">
        <EmptyState title={t('pos.orders.emptyTitle')} body={t('pos.orders.emptyBody')} />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-4">
      <ul className="grid gap-3 lg:grid-cols-2">
        {orders.map((a) => {
          const o = a.order;
          return (
            <li key={o.id} className="flex items-center gap-4 rounded-3xl bg-white p-4 shadow-sm">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <bdi dir="ltr" className="text-xl font-bold text-primary">
                    {formatTicketLabel(code, o.ticketNo)}
                  </bdi>
                  <Badge tone={statusTone[o.status] ?? 'gray'}>
                    {t(`pos.orders.status.${o.status}`)}
                  </Badge>
                  <KitchenBadge state={kitchen?.[o.id]?.state} />
                </div>
                <div className="mt-1 text-base text-ink-soft">
                  {t(`pos.type.${o.type}`)}
                  {o.tableId && tableNames?.[o.tableId] ? ` · ${tableNames[o.tableId]}` : ''}
                  {' · '}
                  {formatDateTime(o.createdAt, i18n.language)}
                </div>
                <div className="mt-1 text-lg font-bold">
                  <Amount halalas={o.total} />
                </div>
              </div>
              <div className="flex flex-col gap-2">
                {o.status === 'held' ? (
                  <Button disabled={busy === o.id} onClick={() => void resume(a)}>
                    {t('pos.orders.resume')}
                  </Button>
                ) : (
                  <>
                    <Button onClick={() => void navigate(`/pos/order/${o.id}`)}>
                      {t('pos.orders.continue')}
                    </Button>
                    <Button variant="secondary" onClick={() => void navigate(`/pos/pay/${o.id}`)}>
                      {t('pos.cart.pay')}
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
