import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { formatTicketLabel, type OrderAggregate } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { salesRepo, useKitchenSummaries, useOpenOrders } from '../../db/repos';
import { KitchenBadge } from '../kds/KitchenBadge';
import { formatDateTime } from '../../lib/format';
import { toast } from '../../stores/toast-store';
import { useDeviceStore } from '../../stores/device-store';
import { useTableNames } from './data';
import { salesErrorMessage } from './errors';

const statusTone: Record<string, BadgeTone> = { open: 'green', held: 'sand', billed: 'danger' };

/** /pos/orders: the device's active orders (open, held, awaiting payment). */
export function OrdersPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const orders = useOpenOrders();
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
      toast.error(salesErrorMessage(t, e));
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
      <h1 className="mb-4 text-2xl font-bold text-primary">{t('pos.orders.title')}</h1>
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
