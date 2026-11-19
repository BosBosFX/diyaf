import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_GUESTS,
  MAX_LINE_QTY,
  ORDER_TYPES,
  formatTicketLabel,
  orderDiscountBase,
  type OrderLineDraft,
  type OrderType,
} from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Stepper } from '../../components/ui/Stepper';
import { useNextTicketNo, useOrderKitchenSummary } from '../../db/repos';
import { KitchenBadge } from '../kds/KitchenBadge';
import { useDeviceStore } from '../../stores/device-store';
import { useName } from '../admin/shared';
import { useCartStore } from './cart/cart-store';
import { useCartTotals } from './cart/useCartTotals';
import { headerIssues, toLatinDigits } from './cart/validate';
import { DiscountDialog } from './DiscountDialog';
import { LineNoteDialog } from './LineDialog';
import { useTableNames } from './data';

export type CartAction = 'send' | 'hold' | 'bill' | 'pay' | 'cancel' | 'resume' | 'reopen';

/** The cart (end side): header, lines, order discount, shared totals and the action buttons. */
export function CartPanel({
  busy,
  attempted,
  onAction,
  onPickTable,
}: {
  busy: boolean;
  /** True after a failed persist attempt: shows the missing table / customer errors. */
  attempted: boolean;
  onAction: (a: CartAction) => void;
  onPickTable: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const code = useDeviceStore((s) => s.info?.code ?? '');
  const header = useCartStore((s) => s.header);
  const lines = useCartStore((s) => s.lines);
  const status = useCartStore((s) => s.status);
  const ticketNo = useCartStore((s) => s.ticketNo);
  const orderId = useCartStore((s) => s.orderId);
  const persisted = useCartStore((s) => s.expectedVersion !== null);
  const { setType, patchHeader, patchLine, removeLine } = useCartStore.getState();
  const nextTicket = useNextTicketNo();
  const kitchen = useOrderKitchenSummary(persisted ? orderId : null);
  const tableNames = useTableNames();
  const { totals, error } = useCartTotals();
  const [noteLine, setNoteLine] = useState<OrderLineDraft | null>(null);
  const [discountLine, setDiscountLine] = useState<OrderLineDraft | null>(null);
  const [orderDiscount, setOrderDiscount] = useState(false);

  const editable = status === null || status === 'open';
  const issues = headerIssues(header);
  const ticket = ticketNo ?? nextTicket;
  const isDelivery = header.type === 'delivery';

  const lineIcon =
    'grid size-11 place-items-center rounded-xl text-xl active:bg-primary-soft disabled:opacity-40';

  const actions: {
    a: CartAction;
    label: string;
    variant: 'primary' | 'secondary' | 'danger' | 'ghost';
    show: boolean;
  }[] = [
    { a: 'send', label: t('pos.cart.send'), variant: 'primary', show: editable },
    {
      a: 'pay',
      label: t('pos.cart.pay'),
      variant: 'secondary',
      show: editable || status === 'billed',
    },
    { a: 'hold', label: t('pos.cart.hold'), variant: 'secondary', show: editable },
    {
      a: 'bill',
      label: t('pos.cart.bill'),
      variant: 'secondary',
      show: editable && header.type === 'dine_in',
    },
    { a: 'resume', label: t('pos.cart.resume'), variant: 'primary', show: status === 'held' },
    { a: 'reopen', label: t('pos.cart.reopen'), variant: 'secondary', show: status === 'billed' },
  ];

  return (
    <aside
      aria-label={t('pos.cart.title')}
      className="flex h-full min-h-0 flex-col border-s border-line bg-white"
    >
      <div className="border-b border-line p-3">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="text-lg font-bold text-primary">{t('pos.cart.title')}</h2>
          {ticket !== undefined && ticket !== null && (
            <bdi
              dir="ltr"
              className="rounded-full bg-primary-soft px-3 py-1 text-sm font-bold text-primary-dark"
            >
              {formatTicketLabel(code, ticket)}
            </bdi>
          )}
          {status && status !== 'open' && (
            <Badge tone="sand">{t(`pos.orders.status.${status}`)}</Badge>
          )}
          <KitchenBadge state={kitchen?.state} />
          <button
            type="button"
            disabled={busy || (!persisted && lines.length === 0)}
            onClick={() => onAction('cancel')}
            className="ms-auto min-h-11 rounded-2xl px-3 text-base font-medium text-danger active:bg-danger/10 disabled:opacity-40"
          >
            {t('pos.cart.cancel')}
          </button>
        </div>
        <div className="flex gap-1" role="radiogroup" aria-label={t('pos.type.label')}>
          {ORDER_TYPES.map((k: OrderType) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={header.type === k}
              disabled={!editable}
              onClick={() => setType(k)}
              className={`min-h-12 flex-1 rounded-2xl px-2 text-base font-medium disabled:opacity-60 ${
                header.type === k
                  ? 'bg-primary text-white'
                  : 'bg-primary-soft text-primary-dark active:bg-primary/20'
              }`}
            >
              {t(`pos.type.${k}`)}
            </button>
          ))}
        </div>
        {header.type === 'dine_in' && (
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              disabled={!editable}
              onClick={onPickTable}
              data-testid="table-chip"
              className={`min-h-12 flex-1 rounded-2xl border-2 px-4 text-start text-base font-medium ${
                attempted && issues.table
                  ? 'border-danger bg-danger/10 text-danger'
                  : 'border-line bg-ivory'
              }`}
            >
              {header.tableId
                ? t('pos.cart.table', { name: tableNames?.[header.tableId] ?? '…' })
                : t('pos.cart.chooseTable')}
            </button>
            <Stepper
              value={header.guests ?? 0}
              min={0}
              max={MAX_GUESTS}
              label={t('pos.cart.guests')}
              decLabel={t('pos.cart.decrease')}
              incLabel={t('pos.cart.increase')}
              onChange={(n) => editable && patchHeader({ guests: n === 0 ? null : n })}
            />
          </div>
        )}
        {attempted && issues.table && (
          <p role="alert" className="mt-1 text-sm text-danger">
            {t('pos.errors.TABLE_REQUIRED')}
          </p>
        )}
        {isDelivery && (
          <div className="mt-2 grid gap-2">
            <Input
              id="cust-name"
              label={t('pos.customer.name')}
              value={header.customerName ?? ''}
              disabled={!editable}
              maxLength={80}
              error={attempted && issues.name ? t('validation.required') : null}
              onChange={(e) =>
                patchHeader({ customerName: e.target.value === '' ? null : e.target.value })
              }
            />
            <Input
              id="cust-phone"
              label={t('pos.customer.phone')}
              type="tel"
              inputMode="tel"
              dir="ltr"
              placeholder="05XXXXXXXX"
              value={header.customerPhone ?? ''}
              disabled={!editable}
              maxLength={30}
              error={attempted && issues.phone ? t('pos.customer.phoneInvalid') : null}
              onChange={(e) =>
                patchHeader({
                  customerPhone: e.target.value === '' ? null : toLatinDigits(e.target.value),
                })
              }
            />
          </div>
        )}
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto" aria-label={t('pos.cart.lines')}>
        {lines.length === 0 && (
          <li className="p-6 text-center text-ink-soft">{t('pos.cart.empty')}</li>
        )}
        {lines.map((l, i) => {
          const sent = l.kitchenStatus !== 'pending';
          const amounts = totals?.lines[i];
          return (
            <li key={l.id} className="border-b border-line px-3 py-2" data-testid="cart-line">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-lg font-bold leading-tight">{nameOf(l)}</div>
                  {l.modifiers.length > 0 && (
                    <div className="text-sm text-ink-soft">
                      {l.modifiers.map((m) => `+ ${nameOf(m)}`).join('، ')}
                    </div>
                  )}
                  {l.note && <div className="text-sm italic text-ink-soft">“{l.note}”</div>}
                  {amounts && amounts.lineDiscount > 0 && (
                    <div className="text-sm text-danger">
                      {t('pos.cart.lineDiscount')}: −<Amount halalas={amounts.lineDiscount} />
                    </div>
                  )}
                  {sent && <Badge tone="green">{t('pos.cart.sent')}</Badge>}
                </div>
                <div className="text-lg font-bold">
                  {amounts ? <Amount halalas={amounts.total} /> : null}
                </div>
              </div>
              {editable && (
                <div className="mt-1 flex items-center gap-1">
                  {sent ? (
                    <bdi dir="ltr" className="min-w-10 text-lg font-bold">
                      ×{l.qty}
                    </bdi>
                  ) : (
                    <Stepper
                      value={l.qty}
                      max={MAX_LINE_QTY}
                      label={t('pos.cart.qty')}
                      decLabel={t('pos.cart.decrease')}
                      incLabel={t('pos.cart.increase')}
                      onChange={(n) => patchLine(l.id, { qty: n })}
                    />
                  )}
                  <div className="flex-1" />
                  {!sent && (
                    <>
                      <button
                        type="button"
                        aria-label={t('pos.cart.note')}
                        className={lineIcon}
                        onClick={() => setNoteLine(l)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        aria-label={t('pos.cart.lineDiscount')}
                        className={lineIcon}
                        onClick={() => setDiscountLine(l)}
                      >
                        %
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    aria-label={`${t('common.remove')}: ${nameOf(l)}`}
                    className={`${lineIcon} text-danger`}
                    onClick={() => removeLine(l.id)}
                  >
                    ✕
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="border-t border-line bg-ivory p-2">
        {editable && lines.length > 0 && (
          <button
            type="button"
            onClick={() => setOrderDiscount(true)}
            className="mb-2 min-h-11 w-full rounded-2xl border border-dashed border-sand px-4 text-start text-sm font-medium active:bg-sand-soft"
          >
            {header.discountType
              ? t('pos.discount.orderApplied', { reason: header.discountReason ?? '' })
              : t('pos.discount.add')}
          </button>
        )}
        {error ? (
          <p role="alert" className="mb-2 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">
            {t(`pos.errors.${error}`, { defaultValue: t('pos.errors.UNKNOWN') })}
          </p>
        ) : null}
        <dl className="mb-2 text-sm leading-6" data-testid="totals">
          <Row label={t('pos.totals.gross')} halalas={totals?.grossTotal ?? 0} />
          {(totals?.discountTotal ?? 0) > 0 && (
            <Row
              label={t('pos.totals.discount')}
              halalas={-(totals?.discountTotal ?? 0)}
              tone="text-danger"
            />
          )}
          <Row label={t('pos.totals.vat')} halalas={totals?.vatTotal ?? 0} />
          <Row label={t('pos.totals.total')} halalas={totals?.total ?? 0} big testId="total" />
        </dl>
        <div className="flex flex-wrap gap-2">
          {actions
            .filter((x) => x.show)
            .map((x) => (
              <Button
                key={x.a}
                variant={x.variant}
                disabled={busy || (x.a !== 'resume' && x.a !== 'reopen' && lines.length === 0)}
                className={`flex-1 px-2 ${x.a === 'send' ? 'basis-full' : ''}`}
                onClick={() => onAction(x.a)}
              >
                {x.label}
              </Button>
            ))}
        </div>
      </div>

      {noteLine && (
        <LineNoteDialog
          line={noteLine}
          title={t('pos.cart.note')}
          onClose={() => setNoteLine(null)}
          onSave={(note) => {
            patchLine(noteLine.id, { note });
            setNoteLine(null);
          }}
        />
      )}
      {discountLine && (
        <DiscountDialog
          title={t('pos.discount.lineTitle')}
          base={totals?.lines[lines.findIndex((x) => x.id === discountLine.id)]?.gross ?? 0}
          current={{
            type: discountLine.discountType,
            value: discountLine.discountValue,
            reason: discountLine.discountReason,
          }}
          onClose={() => setDiscountLine(null)}
          onRemove={() => {
            patchLine(discountLine.id, {
              discountType: null,
              discountValue: null,
              discountReason: null,
            });
            setDiscountLine(null);
          }}
          onApply={(d) => {
            patchLine(discountLine.id, {
              discountType: d.type,
              discountValue: d.value,
              discountReason: d.reason,
            });
            setDiscountLine(null);
          }}
        />
      )}
      {orderDiscount && (
        <DiscountDialog
          title={t('pos.discount.orderTitle')}
          base={orderDiscountBase(lines)}
          current={{
            type: header.discountType,
            value: header.discountValue,
            reason: header.discountReason,
          }}
          onClose={() => setOrderDiscount(false)}
          onRemove={() => {
            patchHeader({ discountType: null, discountValue: null, discountReason: null });
            setOrderDiscount(false);
          }}
          onApply={(d) => {
            patchHeader({ discountType: d.type, discountValue: d.value, discountReason: d.reason });
            setOrderDiscount(false);
          }}
        />
      )}
    </aside>
  );
}

function Row({
  label,
  halalas,
  big,
  tone = '',
  testId,
}: {
  label: string;
  halalas: number;
  big?: boolean;
  tone?: string;
  testId?: string;
}) {
  return (
    <div
      className={`flex items-baseline justify-between ${big ? 'text-xl font-bold leading-8 text-primary' : ''} ${tone}`}
    >
      <dt>{label}</dt>
      <dd data-testid={testId}>
        <Amount halalas={halalas} />
      </dd>
    </div>
  );
}
