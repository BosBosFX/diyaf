import { AI_LIMITS, type AiChart, type AiToolOkResult, type ReportBranch } from '@diyaf/shared';

type Point = AiChart['points'][number];

const METHOD_NAMES = {
  cash: { ar: 'نقدًا', en: 'Cash' },
  card: { ar: 'بطاقة', en: 'Card' },
} as const;

/**
 * Builds a chart from a tool's OWN result (#182): every plotted value is real data, never model
 * text. null when the result has nothing chartable (e.g. groupBy total). ≤ 31 points.
 */
export function buildAiChart(
  result: AiToolOkResult,
  kind: 'bar' | 'line',
  askId: string,
  n: number,
  branch: ReportBranch | null,
): AiChart | null {
  let metric: AiChart['metric'];
  let unit: AiChart['unit'];
  let labelType: AiChart['labelType'];
  let points: Point[];
  const text = (key: string, ar: string, en: string, value: number): Point => ({
    key,
    labelAr: ar,
    labelEn: en,
    value,
  });
  const plain = (key: string, value: number): Point => ({
    key,
    labelAr: null,
    labelEn: null,
    value,
  });

  switch (result.tool) {
    case 'get_sales_summary': {
      const s = result.data.series;
      if (!s || s.rows.length === 0) return null;
      metric = 'net_sales';
      unit = 'halalas';
      labelType = s.groupBy === 'day' ? 'date' : s.groupBy;
      points = s.rows.map((r) => plain(r.key, r.netSales.halalas));
      break;
    }
    case 'get_item_sales': {
      if (result.data.items.length === 0) return null;
      const byQty = result.data.sortBy === 'quantity';
      metric = byQty ? 'quantity' : 'revenue';
      unit = byQty ? 'count' : 'halalas';
      labelType = 'text';
      points = result.data.items.map((i) =>
        text(String(i.rank), i.name.ar, i.name.en, byQty ? i.quantity : i.revenue.halalas),
      );
      break;
    }
    case 'get_category_sales': {
      if (result.data.categories.length === 0) return null;
      metric = 'revenue';
      unit = 'halalas';
      labelType = 'text';
      points = result.data.categories.map((c, i) =>
        text(String(i + 1), c.name.ar, c.name.en, c.revenue.halalas),
      );
      break;
    }
    case 'get_sales_by_time': {
      metric = 'sales';
      unit = 'halalas';
      labelType = result.data.bucket === 'hour' ? 'hour' : 'weekday';
      points = result.data.buckets.map((b) => plain(String(b.key), b.sales.halalas));
      if (points.every((p) => p.value === 0)) return null;
      break;
    }
    case 'get_payment_methods': {
      metric = 'amount';
      unit = 'halalas';
      labelType = 'text';
      points = result.data.methods.map((m) =>
        text(m.method, METHOD_NAMES[m.method].ar, METHOD_NAMES[m.method].en, m.amount.halalas),
      );
      if (points.every((p) => p.value === 0)) return null;
      break;
    }
    case 'get_expenses': {
      if (result.data.accounts.length === 0) return null;
      metric = 'expenses';
      unit = 'halalas';
      labelType = 'text';
      points = result.data.accounts.map((a) => text(a.code, a.name.ar, a.name.en, a.total.halalas));
      break;
    }
    case 'compare_branches': {
      if (result.data.branches.length === 0) return null;
      metric = 'net_sales';
      unit = 'halalas';
      labelType = 'text';
      points = result.data.branches.map((b) =>
        text(b.code, b.name.ar, b.name.en, b.netSales.halalas),
      );
      break;
    }
    default:
      return null;
  }
  return {
    id: `${askId}:${n}`,
    kind,
    tool: result.tool,
    metric,
    unit,
    labelType,
    period: { from: result.period.from, to: result.period.to },
    branch,
    points: points.slice(0, AI_LIMITS.chartMaxPoints),
  };
}
