import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { formatTicketLabel, type OrderAggregate } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Tabs } from '../../components/ui/PageHeader';
import { EmptyState } from '../../components/ui/EmptyState';
import { salesRepo, useKitchenSummaries, useOpenOrders, useOpenShift } from '../../db/repos';
import { KitchenStatus } from './cart/KitchenStatus';
import { toast } from '../../stores/toast-store';
import { useDeviceStore } from '../../stores/device-store';
import { useTableNames } from './data';
import { MetaLine } from './sales/MetaLine';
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
    <div className="page-pad">
      <div className="sticky top-0 z-10 -mx-[var(--page-pad)] -mt-[var(--page-pad)] mb-3 flex flex-wrap items-center gap-3 bg-ivory px-[var(--page-pad)] pt-[var(--page-pad)] pb-3">
        <h1 className="text-2xl font-bold text-primary">{t('pos.orders.title')}</h1>
        <Tabs
          label={t('pos.orders.title')}
          value={tab}
          onChange={(k) => setParams(k === 'active' ? {} : { tab: k }, { replace: true })}
          tabs={TABS.map((k) => ({
            id: k,
            label: t(`pos.orders.tab.${k}`),
            ...(counts[k] !== undefined ? { count: counts[k] } : {}),
          }))}
        />
      </div>
      <div>
        {tab === 'active' && <ActiveOrders orders={active} />}
        {tab === 'paid' && <PaidOrders rows={tabs?.paid} />}
        {tab === 'closed' && <ClosedOrders rows={tabs?.closed} />}
      </div>
    </div>
  );
}

function PaidOrders({ rows }: { rows: SaleRow[] | undefined }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tableNames = useTableNames();
  const code = useDeviceStore((s) => s.info?.code ?? '');
  if (rows === undefined) return <p className="py-6">{t('app.loading')}</p>;
  if (rows.length === 0)
    return (
      <div className="py-6">
        <EmptyState title={t('pos.orders.paidEmpty')} />
      </div>
    );
  return (
    <ul className="grid content-start gap-3 lg:grid-cols-2" data-testid="paid-list">
      {rows.map((r) => {
        const o = r.aggregate.order;
        return (
          <li
            key={o.id}
            data-testid="paid-row"
            className="flex items-center gap-4 rounded-3xl bg-white p-4 shadow-sm max-md:flex-col max-md:items-stretch"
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
              <MetaLine
                type={t(`pos.type.${o.type}`)}
                table={o.tableId ? tableNames?.[o.tableId] : undefined}
                iso={r.invoice.issuedAt}
              />
              <div className="mt-1 text-lg font-bold">
                <Amount halalas={r.invoice.total} />
              </div>
            </div>
            <div className="flex gap-2 md:flex-col max-md:[&>button]:flex-1">
              <Button
                variant="outline"
                onClick={() => void navigate(`/pos/receipt/${r.invoice.id}?copy=1`)}
              >
                {t('pos.sales.receipt')}
              </Button>
              <Button
                variant="danger-outline"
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
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tableNames = useTableNames();
  const code = useDeviceStore((s) => s.info?.code ?? '');
  if (rows === undefined) return <p className="py-6">{t('app.loading')}</p>;
  if (rows.length === 0)
    return (
      <div className="py-6">
        <EmptyState title={t('pos.orders.closedEmpty')} />
      </div>
    );
  return (
    <ul className="grid content-start gap-3 lg:grid-cols-2" data-testid="closed-list">
      {rows.map((r) => {
        const o = r.aggregate.order;
        const refunded = o.status === 'refunded';
        const reason = refunded ? r.creditNote?.creditReason : o.cancelReason;
        return (
          <li
            key={o.id}
            data-testid="closed-row"
            className="flex items-center gap-4 rounded-3xl bg-white p-4 shadow-sm max-md:flex-col max-md:items-stretch"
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
              <MetaLine
                type={t(`pos.type.${o.type}`)}
                table={o.tableId ? tableNames?.[o.tableId] : undefined}
                iso={r.creditNote?.issuedAt ?? o.cancelledAt ?? o.createdAt}
              />
              <div className="mt-1 text-lg font-bold">
                <Amount halalas={o.total} />
              </div>
            </div>
            {r.creditNote && (
              <Button
                variant="outline"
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
  const { t } = useTranslation();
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

  if (orders === undefined) return <p className="py-6">{t('app.loading')}</p>;
  if (orders.length === 0) {
    return (
      <div className="py-6">
        <EmptyState title={t('pos.orders.emptyTitle')} body={t('pos.orders.emptyBody')} />
      </div>
    );
  }

  return (
    <div>
      <ul className="grid gap-3 lg:grid-cols-2">
        {orders.map((a) => {
          const o = a.order;
          return (
            <li
              key={o.id}
              className="flex items-center gap-4 rounded-3xl bg-white p-4 shadow-sm max-md:flex-col max-md:items-stretch"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <bdi dir="ltr" className="text-xl font-bold text-primary">
                    {formatTicketLabel(code, o.ticketNo)}
                  </bdi>
                  <Badge tone={statusTone[o.status] ?? 'gray'}>
                    {t(`pos.orders.status.${o.status}`)}
                  </Badge>
                  <KitchenStatus summary={kitchen?.[o.id]} />
                </div>
                <MetaLine
                  type={t(`pos.type.${o.type}`)}
                  table={o.tableId ? tableNames?.[o.tableId] : undefined}
                  iso={o.createdAt}
                />
                <div className="mt-1 text-lg font-bold">
                  <Amount halalas={o.total} />
                </div>
              </div>
              <div className="flex gap-2 md:flex-col max-md:[&>button]:flex-1">
                {o.status === 'held' ? (
                  <Button disabled={busy === o.id} onClick={() => void resume(a)}>
                    {t('pos.orders.resume')}
                  </Button>
                ) : o.status === 'billed' ? (
                  <>
                    <Button onClick={() => void navigate(`/pos/pay/${o.id}`)}>
                      {t('pos.cart.pay')}
                    </Button>
                    <Button variant="outline" onClick={() => void navigate(`/pos/order/${o.id}`)}>
                      {t('pos.orders.continue')}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button onClick={() => void navigate(`/pos/order/${o.id}`)}>
                      {t('pos.orders.continue')}
                    </Button>
                    <Button variant="outline" onClick={() => void navigate(`/pos/pay/${o.id}`)}>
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
