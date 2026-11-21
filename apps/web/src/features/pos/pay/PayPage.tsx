import { useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  parseSarToHalalas,
  planPayments,
  suggestCashTenders,
  type PaymentMethod,
  type TenderInput,
} from '@diyaf/shared';
import { Amount } from '../../../components/ui/Amount';
import { Button } from '../../../components/ui/Button';
import { StickyActionBar } from '../../../components/ui/StickyActionBar';
import { NumPad } from '../../../components/ui/NumPad';
import { Switch } from '../../../components/ui/Switch';
import { salesRepo, useOrder, useOrderInvoices } from '../../../db/repos';
import { useBreakpoint } from '../../../lib/breakpoints';
import { halalasToInput } from '../../../lib/format';
import { useAuthStore } from '../../../stores/auth-store';
import { toast } from '../../../stores/toast-store';
import { salesErrorMessage } from '../errors';
import { useAutoPrintPref } from '../receipt/print';

type Row = { key: number; method: PaymentMethod; text: string; reference: string };

const PAYABLE = new Set(['open', 'billed']);

/** /pos/pay/:orderId: cash / card / split. All rules come from shared planPayments. */
export function PayPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { orderId } = useParams();
  const order = useOrder(orderId);
  const invoices = useOrderInvoices(orderId);
  const userId = useAuthStore((s) => s.user?.id ?? '');
  const [autoprint, setAutoprint] = useAutoPrintPref();
  const [rows, setRows] = useState<Row[]>([{ key: 1, method: 'cash', text: '', reference: '' }]);
  const [active, setActive] = useState(1);
  const [nextKey, setNextKey] = useState(2);
  const [busy, setBusy] = useState(false);
  const phone = useBreakpoint() === 'phone';

  const total = order?.order.total ?? 0;
  const tenders: TenderInput[] = useMemo(
    () =>
      rows.flatMap((r): TenderInput[] => {
        if (r.text.trim() === '') return [];
        const amount = parseSarToHalalas(r.text);
        // null = unparsable: send 0 so shared planPayments reports amount_not_positive.
        return [
          {
            method: r.method,
            amount: amount ?? 0,
            ...(r.method === 'card' ? { reference: r.reference } : {}),
          },
        ];
      }),
    [rows],
  );
  const plan = useMemo(() => planPayments(total, tenders), [total, tenders]);

  if (order === undefined || invoices === undefined)
    return <p className="p-6">{t('app.loading')}</p>;
  if (order === null) return <Navigate to="/pos/orders" replace />;
  const o = order.order;

  const paidInvoice = invoices.find((i) => i.type === 'simplified');
  if (!PAYABLE.has(o.status)) {
    return (
      <div className="page-pad flex min-h-full flex-col items-center justify-center gap-4 text-center">
        <p className="text-xl">{t('pos.pay.notPayable')}</p>
        {paidInvoice && (
          <Button onClick={() => void navigate(`/pos/receipt/${paidInvoice.id}?copy=1`)}>
            {t('pos.pay.viewReceipt')}
          </Button>
        )}
        <Button variant="ghost" onClick={() => void navigate('/pos/orders')}>
          {t('pos.pay.back')}
        </Button>
      </div>
    );
  }

  const activeRow = rows.find((r) => r.key === active) ?? rows[0];
  const hasCash = rows.some((r) => r.method === 'cash');
  const cardsApplied = plan.payments
    .filter((p) => p.method === 'card')
    .reduce((s, p) => s + p.amount, 0);
  const cashDue = total - cardsApplied; // what cash must cover (for quick-tender suggestions)

  const patch = (key: number, p: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  // Amounts show two decimals once their line loses focus (P2-12).
  const normalize = (text: string) => {
    const h = text.trim() === '' ? null : parseSarToHalalas(text);
    return h === null ? text : halalasToInput(h);
  };
  const select = (key: number) => {
    if (key === active) return;
    setRows((rs) => rs.map((r) => (r.key === active ? { ...r, text: normalize(r.text) } : r)));
    setActive(key);
  };
  const add = (method: PaymentMethod) => {
    const key = nextKey;
    setNextKey(key + 1);
    const text = method === 'card' && plan.remaining > 0 ? halalasToInput(plan.remaining) : '';
    setRows((rs) => {
      // "Add card" over an untouched cash line replaces that line (no dead 0.00 row).
      const idle =
        method === 'card' ? rs.find((r) => r.method === 'cash' && r.text === '') : undefined;
      const row: Row = { key, method, text, reference: '' };
      return idle ? rs.map((r) => (r === idle ? row : r)) : [...rs, row];
    });
    setActive(key);
  };
  // X6: one tap, a card row for the REMAINING amount (shared planPayments). Rows that already
  // carry an amount stay; empty or zero rows are dropped so no dead line remains.
  const cardRemaining = () => {
    const key = nextKey;
    setNextKey(key + 1);
    setRows((rs) => [
      ...rs.filter((r) => (parseSarToHalalas(r.text) ?? 0) > 0),
      { key, method: 'card', text: halalasToInput(plan.remaining), reference: '' },
    ]);
    setActive(key);
  };
  const remove = (key: number) => {
    setRows((rs) => {
      const left = rs.filter((r) => r.key !== key);
      if (key === active && left[0]) setActive(left[0].key);
      return left;
    });
  };

  const confirm = async () => {
    setBusy(true);
    try {
      const res = await salesRepo.settleOrder({
        orderId: o.id,
        expectedVersion: o.version,
        tenders,
        userId,
      });
      void navigate(`/pos/receipt/${res.invoice.id}${autoprint ? '?autoprint=1' : ''}`, {
        replace: true,
      });
    } catch (e) {
      toast.error((t) => salesErrorMessage(t, e));
      setBusy(false);
    }
  };

  const canPay = plan.complete && !busy && (total === 0 || plan.payments.length > 0);
  const confirmBtn = (
    <Button
      size="xl"
      className="w-full"
      disabled={!canPay}
      onClick={() => void confirm()}
      data-testid="pay-confirm"
    >
      {busy ? t('pos.pay.paying') : t('pos.pay.confirm')}
    </Button>
  );

  return (
    <div className="page-pad">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_22rem]">
        <section className="flex min-h-0 flex-col gap-3">
          <div className="rounded-3xl bg-white p-5 shadow-sm">
            <div className="text-lg text-ink-soft">{t('pos.pay.due')}</div>
            <div className="text-5xl font-bold text-primary md:text-6xl" data-testid="pay-due">
              <Amount halalas={total} />
            </div>
          </div>

          <ul className="flex flex-col gap-2" aria-label={t('pos.pay.title')}>
            {rows.map((r) => {
              const isActive = r.key === active;
              return (
                <li
                  key={r.key}
                  data-testid={`pay-row-${r.method}`}
                  className={`rounded-2xl border-2 bg-white p-3 ${isActive ? 'border-primary' : 'border-line'}`}
                >
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => select(r.key)}
                      aria-pressed={isActive}
                      className="flex min-h-14 flex-1 items-center justify-between gap-3 rounded-xl px-3 text-start active:bg-primary-soft"
                    >
                      <span className="text-xl font-bold">{t(`pos.pay.${r.method}`)}</span>
                      <span className="text-2xl font-medium" data-testid={`pay-amount-${r.method}`}>
                        {r.text === '' ? (
                          <span className="text-ink-soft">
                            <Amount halalas={0} />
                          </span>
                        ) : (
                          <bdi dir="ltr" className="tabular-nums">
                            {isActive ? r.text : normalize(r.text)}
                          </bdi>
                        )}
                      </span>
                    </button>
                    {rows.length > 1 && (
                      <Button
                        variant="ghost"
                        aria-label={`${t('pos.pay.remove')} ${t(`pos.pay.${r.method}`)}`}
                        onClick={() => remove(r.key)}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          className="size-6"
                          aria-hidden="true"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                        >
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </Button>
                    )}
                  </div>
                  {r.method === 'card' && (
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      maxLength={40}
                      value={r.reference}
                      onChange={(e) => patch(r.key, { reference: e.target.value })}
                      onFocus={() => select(r.key)}
                      placeholder={t('pos.pay.cardRef')}
                      aria-label={t('pos.pay.cardRef')}
                      className="mt-2 min-h-12 w-full rounded-xl border border-line px-4 text-lg"
                    />
                  )}
                </li>
              );
            })}
          </ul>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={hasCash} onClick={() => add('cash')}>
              {t('pos.pay.addCash')}
            </Button>
            <Button variant="outline" onClick={() => add('card')}>
              {t('pos.pay.addCard')}
            </Button>
            {plan.remaining > 0 && (
              <Button variant="outline" onClick={cardRemaining} data-testid="card-full">
                {t('pos.pay.card')} · <Amount halalas={plan.remaining} />
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white p-4" data-testid="pay-remaining">
              <div className="text-ink-soft">{t('pos.pay.remaining')}</div>
              <div className="text-3xl font-bold">
                <Amount halalas={plan.remaining} />
              </div>
            </div>
            <div className="rounded-2xl bg-sand-soft p-4" data-testid="pay-change">
              <div className="text-ink-soft">{t('pos.pay.change')}</div>
              <div className="text-4xl font-bold text-primary">
                <Amount halalas={plan.change} />
              </div>
            </div>
          </div>

          {plan.issues.length > 0 && (
            <ul role="alert" className="rounded-xl bg-sand-soft px-4 py-3 text-danger">
              {plan.issues.map((i) => (
                <li key={i}>{t(`pos.pay.issues.${i}`)}</li>
              ))}
            </ul>
          )}
        </section>

        <aside className="flex flex-col gap-3">
          {activeRow?.method === 'cash' && cashDue > 0 && (
            <div className="grid grid-cols-3 gap-2" aria-label={t('pos.pay.cash')}>
              {suggestCashTenders(cashDue).map((h, idx) => (
                <button
                  key={h}
                  type="button"
                  data-testid="quick-tender"
                  onClick={() => patch(activeRow.key, { text: halalasToInput(h) })}
                  className="flex min-h-14 flex-col items-center justify-center rounded-2xl bg-primary-soft px-1 text-base leading-tight font-bold whitespace-nowrap text-primary active:bg-sand"
                >
                  {idx === 0 && h === cashDue ? (
                    <>
                      <span>{t('pos.pay.exact')}</span>
                      <Amount halalas={h} currency={false} />
                    </>
                  ) : (
                    <Amount halalas={h} currency={false} />
                  )}
                </button>
              ))}
            </div>
          )}
          {activeRow ? (
            <NumPad value={activeRow.text} onChange={(text) => patch(activeRow.key, { text })} />
          ) : (
            <p className="text-ink-soft">{t('pos.pay.pickRow')}</p>
          )}
          <Switch checked={autoprint} onChange={setAutoprint} label={t('pos.pay.autoprint')} />
          {!phone && confirmBtn}
          <Button variant="ghost" onClick={() => void navigate(`/pos/order/${o.id}`)}>
            {t('pos.pay.back')}
          </Button>
        </aside>
      </div>
      {phone && <StickyActionBar data-testid="pay-action-bar">{confirmBtn}</StickyActionBar>}
    </div>
  );
}
