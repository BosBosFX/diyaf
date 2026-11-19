import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ORDER_TYPES, type ReportUser, type ShiftReport as ShiftReportModel } from '@diyaf/shared';
import { Amount } from '../components/ui/Amount';
import { formatDateTime } from '../lib/format';

/*
 * 80 mm shift report (X / Z), ARCHITECTURE §12.3. Pure layout of a stored/computed ShiftReport: no
 * math. Printed in the CURRENT UI language (decision #93, not a fiscal document). Black on white,
 * no backgrounds, ~72 mm content width; shares the receipt's @page rules (receipt/print.ts) and
 * the #receipt-print portal. Amounts via Amount, numbers in <bdi dir="ltr">.
 */

function Row({
  label,
  children,
  strong = false,
}: {
  label: string;
  children: ReactNode;
  strong?: boolean;
}) {
  return (
    <div className={`flex items-baseline justify-between gap-2 ${strong ? 'font-bold' : ''}`}>
      <span>{label}</span>
      <span>{children}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-2 border-t border-dashed border-black pt-1">
      <h3 className="mb-0.5 font-bold">{title}</h3>
      {children}
    </section>
  );
}

const Num = ({ n }: { n: number }) => (
  <bdi dir="ltr" className="tabular-nums">
    {n}
  </bdi>
);

export function ShiftReport({ report: r }: { report: ShiftReportModel }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const user = (u: ReportUser) => (lang === 'ar' ? u.nameAr : u.nameEn);
  const when = (iso: string) => (
    <bdi dir="ltr">{formatDateTime(iso, lang === 'ar' ? 'ar' : 'en')}</bdi>
  );
  const p = (k: string) => t(`shifts.print.${k}`);
  const c = r.cash;

  return (
    <div
      data-testid="shift-report"
      dir={i18n.dir()}
      className="w-[72mm] bg-white text-[12px] leading-snug text-black"
    >
      <header className="text-center">
        <h2 className="text-base font-bold">{t(`shifts.report.${r.kind}`)}</h2>
        <div>
          {p('device')} <bdi dir="ltr">{r.deviceCode}</bdi> · {p('businessDate')}{' '}
          <bdi dir="ltr">{r.businessDate}</bdi>
        </div>
      </header>

      <Section title={t('shifts.title')}>
        <Row label={p('opened')}>{when(r.openedAt)}</Row>
        <Row label={p('by')}>{user(r.openedBy)}</Row>
        {r.closedAt && r.closedBy && (
          <>
            <Row label={p('closed')}>{when(r.closedAt)}</Row>
            <Row label={p('by')}>{user(r.closedBy)}</Row>
          </>
        )}
        {r.closeApprovedBy && <Row label={p('approvedBy')}>{user(r.closeApprovedBy)}</Row>}
      </Section>

      <Section title={p('sales')}>
        <Row label={p('invoices')}>
          <Num n={r.sales.count} />
        </Row>
        <Row label={p('gross')}>
          <Amount halalas={r.sales.gross} />
        </Row>
        <Row label={p('discounts')}>
          <Amount halalas={-r.sales.discounts} />
        </Row>
        <Row label={p('net')}>
          <Amount halalas={r.sales.net} />
        </Row>
        <Row label={p('vat')}>
          <Amount halalas={r.sales.vat} />
        </Row>
        <Row label={p('total')} strong>
          <Amount halalas={r.sales.total} />
        </Row>
      </Section>

      <Section title={p('refunds')}>
        <Row label={p('count')}>
          <Num n={r.refunds.count} />
        </Row>
        <Row label={p('total')}>
          <Amount halalas={-r.refunds.total} />
        </Row>
        <Row label={p('vat')}>
          <Amount halalas={-r.refunds.vat} />
        </Row>
      </Section>

      <Section title={p('netSales')}>
        <Row label={p('net')}>
          <Amount halalas={r.netSales.net} />
        </Row>
        <Row label={p('vat')}>
          <Amount halalas={r.netSales.vat} />
        </Row>
        <Row label={p('total')} strong>
          <Amount halalas={r.netSales.total} />
        </Row>
      </Section>

      <Section title={p('orders')}>
        <Row label={p('paid')}>
          <Num n={r.orders.paid} />
        </Row>
        <Row label={p('cancelled')}>
          <Num n={r.orders.cancelled} /> (<Amount halalas={r.orders.cancelledTotal} />)
        </Row>
        {r.orders.active > 0 && (
          <Row label={p('active')}>
            <Num n={r.orders.active} />
          </Row>
        )}
        <Row label={p('avgTicket')}>
          <Amount halalas={r.orders.averageTicket} />
        </Row>
      </Section>

      <Section title={p('byType')}>
        {ORDER_TYPES.map((type) => {
          const row = r.byOrderType.find((x) => x.type === type);
          return (
            <Row key={type} label={t(`pos.type.${type}`)}>
              <Num n={row?.count ?? 0} /> · <Amount halalas={row?.total ?? 0} />
            </Row>
          );
        })}
      </Section>

      <Section title={p('payments')}>
        {r.payments.map((m) => (
          <div key={m.method} className="mb-0.5">
            <Row label={t(`pos.pay.${m.method}`)}>
              <Num n={m.count} /> · <Amount halalas={m.amount} />
            </Row>
            {m.refundCount > 0 && (
              <Row label={p('refunded')}>
                <Num n={m.refundCount} /> · <Amount halalas={-m.refunds} />
              </Row>
            )}
          </div>
        ))}
      </Section>

      <Section title={p('cash')}>
        <Row label={p('openingFloat')}>
          <Amount halalas={c.openingFloat} />
        </Row>
        <Row label={p('cashSales')}>
          <Amount halalas={c.sales} />
        </Row>
        <Row label={p('cashRefunds')}>
          <Amount halalas={-c.refunds} />
        </Row>
        <Row label={p('cashIn')}>
          <Amount halalas={c.cashIn} />
        </Row>
        <Row label={p('cashOut')}>
          <Amount halalas={-c.cashOut} />
        </Row>
        <Row label={p('expected')} strong>
          <Amount halalas={c.expected} />
        </Row>
        {c.counted !== null && (
          <Row label={p('counted')} strong>
            <Amount halalas={c.counted} />
          </Row>
        )}
        {c.variance !== null && (
          <Row label={p('variance')} strong>
            <Amount halalas={c.variance} />
          </Row>
        )}
      </Section>

      {r.cashMovements.length > 0 && (
        <Section title={p('movements')}>
          {r.cashMovements.map((m) => (
            <div key={m.id} className="mb-0.5">
              <Row label={`${t(m.type === 'in' ? 'shifts.in' : 'shifts.out')} · ${m.reason}`}>
                <Amount halalas={m.type === 'in' ? m.amount : -m.amount} />
              </Row>
              <div className="text-[10px]">
                {when(m.createdAt)} · {user(m.user)}
                {m.approvedBy ? ` · ${p('approvedByMove')} ${user(m.approvedBy)}` : ''}
              </div>
            </div>
          ))}
        </Section>
      )}

      <Section title={p('documents')}>
        <Row label={p('first')}>
          <bdi dir="ltr">{r.documents.first ?? '-'}</bdi>
        </Row>
        <Row label={p('last')}>
          <bdi dir="ltr">{r.documents.last ?? '-'}</bdi>
        </Row>
        <Row label={p('count')}>
          <Num n={r.documents.count} />
        </Row>
      </Section>

      {r.byCashier.length > 0 && (
        <Section title={p('cashiers')}>
          {r.byCashier.map((x) => (
            <Row key={x.user.id} label={user(x.user)}>
              <Num n={x.count} /> · <Amount halalas={x.total} />
            </Row>
          ))}
        </Section>
      )}

      <footer className="mt-2 border-t border-dashed border-black pt-1 text-center text-[10px]">
        <div>
          {p('printedAt')} {when(r.generatedAt)}
        </div>
        <div>{p('notFiscal')}</div>
      </footer>
    </div>
  );
}
