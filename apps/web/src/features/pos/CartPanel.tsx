import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_LINE_QTY,
  ORDER_TYPES,
  formatTicketLabel,
  newId,
  orderDiscountBase,
  type OrderLineDraft,
  type OrderType,
} from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/icons';
import { Input } from '../../components/ui/Input';
import type { ItemDto } from '@diyaf/shared';
import { toast } from '../../stores/toast-store';
import { Stepper } from '../../components/ui/Stepper';
import {
  catalogRepo,
  useNextTicketNo,
  useOrderKitchenSummary,
  type ItemModifierGroup,
} from '../../db/repos';
import { KitchenStatus } from './cart/KitchenStatus';
import { GuestsStepper } from './cart/GuestsStepper';
import { discountSummary } from './cart/discount-summary';
import { useDeviceStore } from '../../stores/device-store';
import { useName } from '../admin/shared';
import { useCartStore } from './cart/cart-store';
import { useCartTotals } from './cart/useCartTotals';
import { headerIssues, toLatinDigits } from './cart/validate';
import { DiscountDialog } from './DiscountDialog';
import { replaceLineModifiers } from './cart/edit-line';
import { salesErrorMessage } from './errors';
import { LineActionsDialog, LineNoteDialog } from './LineDialog';
import { ModifierSheet } from './ModifierSheet';
import { useEditableOptionItems, useTableNames } from './data';

export type CartAction = 'send' | 'hold' | 'bill' | 'pay' | 'cancel' | 'resume' | 'reopen';

/** The cart (end side): header, lines, order discount, shared totals and the action buttons. */
export function CartPanel({
  busy,
  attempted,
  onAction,
  onPickTable,
  layout = 'inline',
}: {
  busy: boolean;
  /** True after a failed persist attempt: shows the missing table / customer errors. */
  attempted: boolean;
  onAction: (a: CartAction) => void;
  onPickTable: () => void;
  /** `sheet` = inside the phone cart sheet: no grid placement, no side border, full height. */
  layout?: 'inline' | 'sheet';
}) {
  const { t, i18n } = useTranslation();
  const nameOf = useName();
  const code = useDeviceStore((s) => s.info?.code ?? '');
  const header = useCartStore((s) => s.header);
  const lines = useCartStore((s) => s.lines);
  const status = useCartStore((s) => s.status);
  const ticketNo = useCartStore((s) => s.ticketNo);
  const orderId = useCartStore((s) => s.orderId);
  const persisted = useCartStore((s) => s.expectedVersion !== null);
  const { setType, patchHeader, patchLine, removeLine, replaceLine } = useCartStore.getState();
  const nextTicket = useNextTicketNo();
  const kitchen = useOrderKitchenSummary(persisted ? orderId : null);
  const tableNames = useTableNames();
  const { totals, error } = useCartTotals();
  const [noteLine, setNoteLine] = useState<OrderLineDraft | null>(null);
  const [discountLine, setDiscountLine] = useState<OrderLineDraft | null>(null);
  const [orderDiscount, setOrderDiscount] = useState(false);
  const [actionLine, setActionLine] = useState<OrderLineDraft | null>(null);
  const [editing, setEditing] = useState<{
    line: OrderLineDraft;
    item: ItemDto;
    groups: ItemModifierGroup[];
  } | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const optionItems = useEditableOptionItems(lines.map((l) => l.itemId));

  const editable = status === null || status === 'open';
  const issues = headerIssues(header);
  const ticket = ticketNo ?? nextTicket;
  const isDelivery = header.type === 'delivery';

  const startEditOptions = async (line: OrderLineDraft) => {
    const item = await catalogRepo.getItem(line.itemId);
    if (!item || !item.isActive) return;
    const groups = (await catalogRepo.modifierGroupsForItem(item.id)).filter(
      (g) => g.modifiers.length > 0,
    );
    if (groups.length > 0) setEditing({ line, item, groups });
  };

  const orderDiscountText = header.discountType
    ? discountSummary(t, i18n.language, {
        type: header.discountType,
        value: header.discountValue,
        reason: header.discountReason,
      })
    : '';
  const hasUnsent = lines.some((l) => l.kitchenStatus === 'pending');
  const noLines = lines.length === 0;
  const total = totals?.total ?? 0;

  // P2-05: the primary button is the cashier's next step (DESIGN-SPEC 5.1).
  type Action = { a: CartAction; label: ReactNode };
  const payLabel: Action = {
    a: 'pay',
    label: (
      <>
        {t('pos.cart.pay')} · <Amount halalas={total} />
      </>
    ),
  };
  const mk = (a: CartAction, key: string): Action => ({ a, label: t(key) });
  let primary: Action | null = null;
  let secondary: Action[] = [];
  if (status === 'held') {
    primary = mk('resume', 'pos.cart.resume');
  } else if (status === 'billed') {
    primary = payLabel;
    secondary = [mk('reopen', 'pos.cart.reopen')];
  } else if (editable) {
    if (header.type !== 'dine_in') {
      primary = payLabel;
      secondary = [mk('send', 'pos.cart.send'), mk('hold', 'pos.cart.hold')];
    } else if (hasUnsent) {
      primary = mk('send', 'pos.cart.send');
      secondary = [
        mk('pay', 'pos.cart.pay'),
        mk('hold', 'pos.cart.hold'),
        mk('bill', 'pos.cart.bill'),
      ];
    } else {
      primary = payLabel;
      secondary = [mk('hold', 'pos.cart.hold'), mk('bill', 'pos.cart.bill')];
    }
  }
  const disabledFor = (a: CartAction) => busy || (a !== 'resume' && a !== 'reopen' && noLines);

  return (
    <aside
      aria-label={t('pos.cart.title')}
      className={`flex h-full min-h-0 flex-col bg-white ${
        layout === 'sheet'
          ? 'flex-1'
          : 'col-start-2 row-span-2 row-start-1 border-s border-line lg:col-start-3 lg:row-span-1'
      }`}
    >
      <div className="border-b border-line p-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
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
          <KitchenStatus summary={kitchen} />
          {lines.some((l) => l.kitchenStatus !== 'pending') && (
            <Badge tone="green">{t('pos.cart.sent')}</Badge>
          )}
          {editable && lines.length > 0 && (
            <Button
              variant="outline"
              onClick={() => setOrderDiscount(true)}
              aria-label={
                header.discountType
                  ? `${orderDiscountText} — ${t('pos.discount.editHint')}`
                  : t('pos.discount.add')
              }
              className="ms-auto min-h-12 border-dashed border-sand px-3 text-base"
            >
              {t('pos.discount.short')}
            </Button>
          )}
          <Button
            variant="danger-ghost"
            disabled={busy || (!persisted && lines.length === 0)}
            onClick={() => onAction('cancel')}
            className={`min-h-12 px-3 text-base ${editable && lines.length > 0 ? '' : 'ms-auto'}`}
          >
            {t('pos.cart.cancel')}
          </Button>
        </div>
        <div
          className="mt-1 flex gap-1 rounded-2xl bg-ivory p-1"
          role="radiogroup"
          aria-label={t('pos.type.label')}
        >
          {ORDER_TYPES.map((k: OrderType) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={header.type === k}
              disabled={!editable}
              onClick={() => setType(k)}
              className={`min-h-12 min-w-0 flex-1 whitespace-nowrap rounded-xl px-2 text-base font-medium disabled:opacity-60 ${
                header.type === k
                  ? 'bg-primary text-white'
                  : 'border border-line bg-white text-ink active:bg-primary-soft'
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
              className={`min-h-12 min-w-0 flex-1 truncate rounded-2xl border-2 px-3 text-start text-base font-medium ${
                attempted && issues.table
                  ? 'border-danger bg-danger/10 text-danger'
                  : 'border-line bg-ivory'
              }`}
            >
              {header.tableId
                ? t('pos.cart.table', { name: tableNames?.[header.tableId] ?? '…' })
                : t('pos.cart.chooseTable')}
            </button>
            <GuestsStepper
              value={header.guests ?? null}
              label={t('pos.cart.guests')}
              decLabel={t('pos.cart.decrease')}
              incLabel={t('pos.cart.increase')}
              onChange={(n) => editable && patchHeader({ guests: n })}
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
          <li className="grid h-full place-items-center">
            <EmptyState
              size="compact"
              title={t('pos.cart.emptyTitle')}
              body={t('pos.cart.empty')}
            />
          </li>
        )}
        {lines.map((l, i) => {
          const sent = l.kitchenStatus !== 'pending';
          const amounts = totals?.lines[i];
          const mods = l.modifiers.map((m) => `+ ${nameOf(m)}`).join('، ');
          return (
            <li
              key={l.id}
              className="flex flex-wrap items-center gap-x-2 border-b border-line px-3 py-1 lg:flex-nowrap"
              data-testid="cart-line"
            >
              <button
                type="button"
                disabled={!editable}
                aria-label={`${t('pos.cart.lineActions')}: ${nameOf(l)}`}
                onClick={() => setActionLine(l)}
                className="min-h-12 min-w-0 flex-1 py-1 text-start"
              >
                <span className="line-clamp-2 break-words text-base font-bold leading-tight">
                  {sent && (
                    <span
                      role="img"
                      aria-label={t('pos.cart.sent')}
                      className="me-1 inline-block shrink-0 align-middle"
                    >
                      <Icon name="check" className="size-5 text-primary" />
                    </span>
                  )}
                  {nameOf(l)}
                </span>
                {mods && <span className="block truncate text-sm text-ink-soft">{mods}</span>}
                {l.note && <span className="block truncate text-sm text-ink-soft">“{l.note}”</span>}
                {amounts && amounts.lineDiscount > 0 && (
                  <span className="block truncate text-sm text-danger">
                    {discountSummary(t, i18n.language, {
                      type: l.discountType,
                      value: l.discountValue,
                      reason: l.discountReason,
                    })}
                    {' · '}
                    <bdi dir="ltr">
                      −<Amount halalas={amounts.lineDiscount} />
                    </bdi>
                  </span>
                )}
              </button>
              {editable && (
                <div className="order-last flex basis-full justify-end pb-1 lg:order-none lg:basis-auto lg:pb-0">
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
                </div>
              )}
              <div className="w-20 shrink-0 text-end text-base font-bold tabular-nums lg:order-none">
                {amounts ? <Amount halalas={amounts.total} /> : null}
              </div>
            </li>
          );
        })}
      </ul>

      <div
        className={`border-t border-line bg-ivory p-2 ${layout === 'sheet' ? 'pb-[max(0.5rem,env(safe-area-inset-bottom))]' : ''}`}
      >
        {error ? (
          <p role="alert" className="mb-2 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">
            {t(`pos.errors.${error}`, { defaultValue: t('pos.errors.UNKNOWN') })}
          </p>
        ) : null}
        <dl className="text-sm leading-6" data-testid="totals">
          {showDetails && <Row label={t('pos.totals.gross')} halalas={totals?.grossTotal ?? 0} />}
          {(totals?.discountTotal ?? 0) > 0 && (
            <Row
              label={t('pos.totals.discount')}
              halalas={-(totals?.discountTotal ?? 0)}
              tone="text-danger"
            />
          )}
          {showDetails && <Row label={t('pos.totals.vat')} halalas={totals?.vatTotal ?? 0} />}
        </dl>
        <button
          type="button"
          aria-expanded={showDetails}
          onClick={() => setShowDetails((v) => !v)}
          className="flex min-h-12 w-full items-center justify-between gap-2 rounded-2xl text-xl font-bold text-primary active:bg-primary-soft"
        >
          <span className="inline-flex items-center gap-2">
            <span>
              {t('pos.totals.total')}
              {!showDetails && (
                <span className="ms-2 text-sm font-normal text-ink-soft">
                  ({t('pos.totals.inclVat')})
                </span>
              )}
            </span>
            <svg
              aria-hidden
              viewBox="0 0 20 20"
              className={`size-5 transition-transform ${showDetails ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 8l5 5 5-5" />
            </svg>
          </span>
          <span data-testid="total">
            <Amount halalas={total} />
          </span>
        </button>
        <div className="mb-1" />
        {primary && (
          <Button
            size="lg"
            disabled={disabledFor(primary.a)}
            className="w-full"
            onClick={() => onAction(primary.a)}
          >
            {primary.label}
          </Button>
        )}
        {secondary.length > 0 && (
          <div className="mt-2 flex gap-2">
            {secondary.map((x) => (
              <Button
                key={x.a}
                variant="outline"
                disabled={disabledFor(x.a)}
                className="min-w-0 flex-1 px-2"
                onClick={() => onAction(x.a)}
              >
                {x.label}
              </Button>
            ))}
          </div>
        )}
      </div>

      {actionLine && (
        <LineActionsDialog
          title={nameOf(actionLine)}
          sent={actionLine.kitchenStatus !== 'pending'}
          canEditOptions={
            actionLine.sentAt === null && (optionItems?.has(actionLine.itemId) ?? false)
          }
          onClose={() => setActionLine(null)}
          onNote={() => {
            setNoteLine(actionLine);
            setActionLine(null);
          }}
          onDiscount={() => {
            setDiscountLine(actionLine);
            setActionLine(null);
          }}
          onEditOptions={() => {
            void startEditOptions(actionLine);
            setActionLine(null);
          }}
          onRemove={() => {
            removeLine(actionLine.id);
            setActionLine(null);
          }}
        />
      )}
      {editing && (
        <ModifierSheet
          item={editing.item}
          groups={editing.groups}
          initialSelected={editing.line.modifiers.map((m) => m.modifierId)}
          onClose={() => setEditing(null)}
          onConfirm={(choice) => {
            try {
              // Read the live line: it may have changed while the sheet was open.
              const live = useCartStore.getState().lines.find((x) => x.id === editing.line.id);
              if (live) {
                replaceLine(
                  live.id,
                  replaceLineModifiers(live, editing.groups, choice.selectedModifierIds, newId),
                );
              }
            } catch (e) {
              toast.error((tt) => salesErrorMessage(tt, e));
            }
            setEditing(null);
          }}
        />
      )}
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
