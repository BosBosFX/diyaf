import {
  addDaysToBusinessDate,
  businessDateDayNumber,
  roundHalfUpDiv,
  type SalesSummaryDay,
} from '@diyaf/shared';

export type SeriesGroup = 'day' | 'week' | 'month';

export interface SeriesRow {
  key: string;
  from: string;
  to: string;
  invoices: number;
  sales: number;
  netSales: number;
  averageTicket: number;
}

/** 0 = Sunday. */
export function weekdayOf(date: string): number {
  return (((businessDateDayNumber(date) + 4) % 7) + 7) % 7;
}

/**
 * Groups the report's zero-filled days into day / week (Sunday start) / month buckets. A bucket's
 * from/to are clipped to the queried range. averageTicket = round(Σ sales ÷ Σ invoices), as in the
 * reports. Pure.
 */
export function groupSalesDays(
  days: readonly SalesSummaryDay[],
  groupBy: SeriesGroup,
  range: { from: string; to: string },
): SeriesRow[] {
  const buckets = new Map<string, SeriesRow>();
  for (const d of days) {
    let key: string;
    let from: string;
    let to: string;
    if (groupBy === 'day') {
      key = from = to = d.businessDate;
    } else if (groupBy === 'week') {
      const start = addDaysToBusinessDate(d.businessDate, -weekdayOf(d.businessDate));
      key = start;
      from = start < range.from ? range.from : start;
      const end = addDaysToBusinessDate(start, 6);
      to = end > range.to ? range.to : end;
    } else {
      key = d.businessDate.slice(0, 7);
      const first = `${key}-01`;
      from = first < range.from ? range.from : first;
      const [y, m] = [Number(key.slice(0, 4)), Number(key.slice(5, 7))];
      const last = addDaysToBusinessDate(
        m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`,
        -1,
      );
      to = last > range.to ? range.to : last;
    }
    const b = buckets.get(key) ?? {
      key,
      from,
      to,
      invoices: 0,
      sales: 0,
      netSales: 0,
      averageTicket: 0,
    };
    b.invoices += d.invoiceCount;
    b.sales += d.sales;
    b.netSales += d.netSales;
    buckets.set(key, b);
  }
  return [...buckets.values()]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((b) => ({
      ...b,
      averageTicket: b.invoices > 0 ? roundHalfUpDiv(b.sales, b.invoices) : 0,
    }));
}
