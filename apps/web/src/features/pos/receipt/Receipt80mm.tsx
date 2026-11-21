import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DAY_PERIOD_LABELS,
  RECEIPT_LABELS,
  type Bilingual,
  type ReceiptAmount,
  type ReceiptModel,
} from '@diyaf/shared';
import { Amount } from '../../../components/ui/Amount';
import { CurrencySign } from '../../../components/ui/CurrencySign';
import { QrSvg } from './QrSvg';

/*
 * 80 mm receipt layout (ARCHITECTURE §11.6). Pure layout of buildReceiptModel output: no math, no
 * money/date formatting. Always bilingual (fiscal document), Arabic first. High contrast black on
 * white, no backgrounds, ~72 mm content width. Used for the on-screen preview and the print portal.
 */

const L = RECEIPT_LABELS;

/** English text isolated as LTR so it never reorders inside an Arabic (RTL) line. */
function En({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" lang="en" className={className}>
      {children}
    </bdi>
  );
}

/**
 * "عربي / English" as three explicit pieces in an RTL flex row: Arabic (right), separator, English
 * (left). Every piece is its own isolate, so the browser never guesses neighbour directions.
 */
function Pair({ ar, en, small = false }: { ar: string; en: string; small?: boolean }) {
  return (
    <span dir="rtl" className="inline-flex flex-wrap items-baseline gap-x-1">
      <bdi>{ar}</bdi>
      <span aria-hidden>/</span>
      <bdi dir="ltr" lang="en" className={small ? 'text-[10px]' : ''}>
        {en}
      </bdi>
    </span>
  );
}

function Both({ l, small = false }: { l: Bilingual; small?: boolean }) {
  return <Pair ar={l.ar} en={l.en} small={small} />;
}

/** Bilingual label followed by its LTR value, no colon to misplace. */
function Labeled({ l, value }: { l: Bilingual; value: string }) {
  return (
    <span dir="rtl" className="inline-flex flex-wrap items-baseline justify-center gap-x-1.5">
      <Both l={l} />
      <bdi dir="ltr">{value}</bdi>
    </span>
  );
}

/** Arabic over English, both aligned to the start edge. */
function Bi({ l, strong = false }: { l: Bilingual; strong?: boolean }) {
  return (
    <span className="block leading-tight">
      <span className={strong ? 'font-bold' : ''}>{l.ar}</span>
      <span className="block text-[10px] leading-tight">
        <En>{l.en}</En>
      </span>
    </span>
  );
}

/**
 * A receipt amount. The columns carry plain numbers (`currency={false}`; the header and the grand
 * total show the riyal sign, ARCHITECTURE 15.1.2). The value is the model's halalas, never computed.
 */
function Num({
  a,
  bold = false,
  neg = false,
  currency = false,
}: {
  a: ReceiptAmount;
  bold?: boolean;
  neg?: boolean;
  currency?: boolean;
}) {
  return (
    <Amount
      halalas={neg ? -a.halalas : a.halalas}
      currency={currency}
      lang="ar"
      className={`whitespace-nowrap ${bold ? 'font-bold' : ''}`}
    />
  );
}

function Row({
  label,
  children,
  bold = false,
}: {
  label: ReactNode;
  children: ReactNode;
  bold?: boolean;
}) {
  return (
    <div
      className={`flex items-start justify-between gap-2 py-[1px] ${bold ? 'text-[15px] font-bold' : ''}`}
    >
      <div className="min-w-0 flex-1">{label}</div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Rule({ dashed = true }: { dashed?: boolean }) {
  return (
    <hr className={`my-1.5 border-0 border-t border-black ${dashed ? 'border-dashed' : ''}`} />
  );
}

function Meta({ label, children }: { label: Bilingual; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-[1px]">
      <span className="shrink-0">
        <Both l={label} small />
      </span>
      <bdi dir="auto" className="min-w-0 text-end font-medium">
        {children}
      </bdi>
    </div>
  );
}

export function Receipt80mm({ model: m }: { model: ReceiptModel }) {
  const { t } = useTranslation();
  const [logoOk, setLogoOk] = useState(true);
  const credit = m.kind === 'credit_note';

  return (
    <article
      dir="rtl"
      lang="ar"
      data-testid="receipt"
      className="mx-auto w-[72mm] bg-white px-0 py-2 text-[12px] leading-snug text-black"
      style={{
        fontFamily: "'Tajawal', 'Riyal Sign', sans-serif",
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact',
      }}
    >
      <header className="text-center">
        {m.seller.logoUrl && logoOk && (
          <img
            src={m.seller.logoUrl}
            alt={t('pos.receipt.logoAlt')}
            onError={() => setLogoOk(false)}
            className="mx-auto mb-1 max-h-[16mm] max-w-[40mm] object-contain"
            style={{ filter: 'grayscale(1) contrast(1.4)' }}
          />
        )}
        <div className="text-[17px] font-bold leading-tight">{m.seller.nameAr}</div>
        <div className="text-[13px] font-bold leading-tight">
          <En>{m.seller.nameEn}</En>
        </div>
        <div className="mt-0.5">
          <Pair ar={m.seller.branchNameAr} en={m.seller.branchNameEn} small />
        </div>
        {m.seller.address && <div className="text-[11px]">{m.seller.address}</div>}
        {m.seller.phone && (
          <div className="text-[11px]">
            <Labeled l={L.phone} value={m.seller.phone} />
          </div>
        )}
        <div className="mt-0.5 font-bold">
          <Labeled l={L.vatNumber} value={m.seller.vatNumber} />
        </div>
        {m.seller.crNumber && (
          <div className="text-[11px]">
            <Labeled l={L.crNumber} value={m.seller.crNumber} />
          </div>
        )}
      </header>

      <div className="mt-2 border-y-2 border-black py-1 text-center" data-testid="receipt-title">
        <div className="text-[16px] font-bold leading-tight">{m.title.ar}</div>
        <div className="text-[12px] font-bold leading-tight">
          <En>{m.title.en}</En>
        </div>
        {m.copyLabel && (
          <div className="mt-0.5 text-[13px] font-bold" data-testid="receipt-copy">
            <Both l={m.copyLabel} />
          </div>
        )}
      </div>

      <section className="mt-1.5">
        <Meta label={credit ? L.creditNoteNumber : L.invoiceNumber}>
          <span dir="ltr" className="font-bold">
            {m.invoiceNumber}
          </span>
        </Meta>
        <Meta label={L.date}>
          <span dir="ltr">{m.issuedDate}</span>
        </Meta>
        <Meta label={L.time}>
          {/* 12-hour h:mm, no seconds; the exact instant stays in the QR (tag 3) and the hash. */}
          <span dir="rtl" className="inline-flex items-baseline gap-x-1" data-testid="receipt-time">
            <bdi dir="ltr">{m.issuedTime12}</bdi>
            <bdi>{DAY_PERIOD_LABELS[m.issuedPeriod].ar}</bdi>
          </span>
        </Meta>
        <Meta label={L.orderNumber}>
          <span dir="ltr">{m.orderNumber}</span>
        </Meta>
        <Meta label={L.orderType}>
          <Both l={m.orderType} />
        </Meta>
        {m.tableName && <Meta label={L.table}>{m.tableName}</Meta>}
        {m.guests !== null && m.guests > 0 && <Meta label={L.guests}>{m.guests}</Meta>}
        {m.customer?.name && <Meta label={L.customer}>{m.customer.name}</Meta>}
        {m.customer?.phone && (
          <Meta label={L.phone}>
            <span dir="ltr">{m.customer.phone}</span>
          </Meta>
        )}
        {m.cashier && (
          <Meta label={L.cashier}>
            <Both l={m.cashier} />
          </Meta>
        )}
        {m.creditNote && (
          <>
            <Meta label={L.originalInvoice}>
              <span dir="ltr" className="font-bold" data-testid="receipt-original">
                {m.creditNote.originalInvoiceNumber}
              </span>
            </Meta>
            <Meta label={L.date}>
              <span dir="ltr">{m.creditNote.originalIssuedDate}</span>
            </Meta>
            <Meta label={L.reason}>{m.creditNote.reason}</Meta>
          </>
        )}
      </section>

      <Rule dashed={false} />
      <div className="flex justify-between text-[11px] font-bold">
        <span>
          <Both l={L.item} />
        </span>
        <span>
          <Both l={L.amount} /> <CurrencySign lang="ar" />
        </span>
      </div>
      <Rule />

      <section data-testid="receipt-lines">
        {m.lines.map((l, i) => (
          <div key={i} className="mb-1.5" style={{ breakInside: 'avoid' }}>
            <Row
              label={
                <>
                  <span className="font-bold">
                    <bdi dir="ltr">{l.qty}</bdi> × {l.nameAr}
                  </span>
                  <span className="block text-[10px]">
                    <En>{l.nameEn}</En>
                  </span>
                  <div className="text-[10px]">
                    <bdi dir="ltr">
                      {l.qty} × <Amount halalas={l.unitPrice.halalas} currency={false} lang="ar" />
                    </bdi>
                  </div>
                  {/* Modifiers and the line discount live in the name column; the amount column
                      carries line totals only (AUDIT P1-02). */}
                  {l.modifiers.map((mod, j) => (
                    <div key={j} className="ps-3 text-[11px]" data-testid="receipt-modifier">
                      + <Pair ar={mod.nameAr} en={mod.nameEn} small />
                      {mod.priceDelta && (
                        <>
                          {' '}
                          <bdi dir="ltr">
                            ({mod.priceDelta.halalas < 0 ? '' : '+'}
                            <Amount halalas={mod.priceDelta.halalas} currency={false} lang="ar" />)
                          </bdi>
                        </>
                      )}
                    </div>
                  ))}
                  {l.discount && (
                    <div className="ps-3 text-[11px]" data-testid="receipt-line-discount">
                      <Both l={L.lineDiscount} />{' '}
                      <Amount halalas={-l.discount.halalas} currency={false} lang="ar" />
                    </div>
                  )}
                  {l.note && <div className="ps-3 text-[10px]">* {l.note}</div>}
                </>
              }
            >
              <Num a={l.amount} bold />
            </Row>
          </div>
        ))}
      </section>

      <Rule dashed={false} />
      <section data-testid="receipt-totals">
        <Row label={<Bi l={L.subtotal} />}>
          <Num a={m.totals.subtotal} />
        </Row>
        {m.totals.discount && (
          <Row label={<Bi l={L.discount} />}>
            <Num a={m.totals.discount} neg />
          </Row>
        )}
        <Row label={<Bi l={L.totalExclVat} />}>
          <Num a={m.totals.totalExclVat} />
        </Row>
        <Row
          label={
            <Bi
              l={{
                ar: `${L.vat.ar} ${m.totals.vatRateLabel}`.trim(),
                en: `${L.vat.en} ${m.totals.vatRateLabel}`.trim(),
              }}
            />
          }
        >
          <Num a={m.totals.vat} />
        </Row>
        <div className="my-1 border-y-2 border-black py-1">
          <Row bold label={<Bi l={L.totalInclVat} strong />}>
            <Num a={m.totals.totalInclVat} bold currency />
          </Row>
        </div>
        <div className="text-center text-[10px]">
          <Both l={L.pricesIncludeVat} />
        </div>
      </section>

      <Rule />
      <section data-testid="receipt-payments">
        {m.payments.map((p, i) => (
          <div key={i}>
            <Row label={<Bi l={credit ? L.refunded : p.label} />}>
              <Num a={p.amount} />
            </Row>
            {credit && (
              <div className="ps-3 text-[11px]">
                <Both l={p.label} />
              </div>
            )}
            {p.tendered && (
              <Row
                label={
                  <span className="ps-3 text-[11px]">
                    <Both l={L.tendered} />
                  </span>
                }
              >
                <Num a={p.tendered} />
              </Row>
            )}
            {p.reference && (
              <div className="ps-3 text-[11px]">
                # <bdi dir="ltr">{p.reference}</bdi>
              </div>
            )}
          </div>
        ))}
        {m.changeTotal && (
          <Row bold label={<Bi l={L.change} strong />}>
            <Num a={m.changeTotal} bold />
          </Row>
        )}
      </section>

      <Rule />
      <div className="flex flex-col items-center" style={{ breakInside: 'avoid' }}>
        <QrSvg payload={m.qrPayload} mm={38} label={t('pos.receipt.qrAlt')} />
      </div>

      <footer className="mt-2 text-center text-[11px]">
        {m.footer.ar && <div>{m.footer.ar}</div>}
        {m.footer.en && (
          <div>
            <En>{m.footer.en}</En>
          </div>
        )}
        {!m.footer.ar && !m.footer.en && (
          <div>
            <Both l={L.thankYou} />
          </div>
        )}
      </footer>
      <div style={{ height: '4mm' }} aria-hidden />
    </article>
  );
}
