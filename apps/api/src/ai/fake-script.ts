import type { AiErrorKind, FakeScript, FakeStep, GatewayRequest } from '@diyaf/ai-gateway';
import {
  bpToAiPercent,
  type AiMoney,
  type AiToolOkResult,
  type AiToolResult,
  type InsightFacts,
} from '@diyaf/shared';

/*
 * The FakeScript (§21.1.6): deterministic, keyword-routed, bilingual, builds its answers from the
 * REAL tool results it is fed. Used by tests, e2e and the demo tenant. No randomness, no network.
 */

/** Test hook: make the insight call fail with this kind (null = normal). Never set outside tests. */
export const fakeScriptControls: { insightError: AiErrorKind | null } = { insightError: null };

type Lang = 'ar' | 'en';
const isArabic = (s: string) => /[؀-ۿ]/.test(s);
const hasLatin = (s: string) => /[A-Za-z]/.test(s);

const WEEKDAYS: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
};

const money = (m: AiMoney, l: Lang) => (l === 'ar' ? `${m.sar} ر.س` : `${m.sar} SAR`);
const bold = (s: string) => `**${s}**`;

function languageOf(question: string, context: { interfaceLanguage?: string } | null): Lang {
  if (isArabic(question)) return 'ar';
  if (hasLatin(question)) return 'en';
  return context?.interfaceLanguage === 'en' ? 'en' : 'ar';
}

function parseJson<T>(s: string | null): T | null {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

const baseArgs = (period: string, branchCode: string | null) => ({
  period,
  from: null,
  to: null,
  branchCode,
});
const j = (o: unknown) => JSON.stringify(o);

type Offered = (name: string) => boolean;

function chooseTool(
  question: string,
  branchCode: string | null,
  offered: Offered,
): { name: string; argumentsJson: string } | { unavailable: true } {
  const q = question.toLowerCase();
  const has = (...w: string[]) => w.some((x) => q.includes(x));
  const b = (period: string) => baseArgs(period, branchCode);
  if (has('أصناف', 'صنف', 'item'))
    return {
      name: 'get_item_sales',
      argumentsJson: j({
        ...b('this_week'),
        sortBy: 'quantity',
        direction: 'top',
        limit: 5,
        chart: 'bar',
      }),
    };
  if (has('ساع', 'hour', 'peak'))
    return {
      name: 'get_sales_by_time',
      argumentsJson: j({ ...b('last_30_days'), bucket: 'hour', chart: 'bar' }),
    };
  if (has('فرع', 'فروع', 'branch'))
    return offered('compare_branches')
      ? {
          name: 'compare_branches',
          argumentsJson: j({ period: 'this_month', from: null, to: null, chart: 'bar' }),
        }
      : {
          name: 'get_sales_summary',
          argumentsJson: j({ ...b('this_month'), groupBy: 'total', chart: 'none' }),
        };
  if (has('مصروف', 'expense'))
    return { name: 'get_expenses', argumentsJson: j({ ...b('this_month'), chart: 'none' }) };
  if (has('ضريبة', 'vat')) return { name: 'get_vat_summary', argumentsJson: j(b('last_month')) };
  if (has('ربح', 'profit'))
    return offered('get_profit_and_loss')
      ? { name: 'get_profit_and_loss', argumentsJson: j(b('last_month')) }
      : { unavailable: true };
  if (has('عجز', 'variance', 'shift'))
    return { name: 'get_shift_variances', argumentsJson: j(b('this_month')) };
  if (has('دفع', 'نقد', 'بطاقة', 'payment', 'cash', 'card'))
    return { name: 'get_payment_methods', argumentsJson: j({ ...b('this_week'), chart: 'none' }) };
  return {
    name: 'get_sales_summary',
    argumentsJson: j({ ...b('last_7_days'), groupBy: 'day', chart: 'line' }),
  };
}

function scopeText(r: AiToolOkResult, l: Lang): string {
  if (!r.scope) return '';
  return l === 'ar' ? ` في ${r.scope.nameAr}` : ` for ${r.scope.nameEn}`;
}

/** 2-3 sentences from a real tool result, using its `sar` strings. */
function answerFor(r: AiToolResult, l: Lang): string {
  if (!r.ok)
    return l === 'ar' ? `تعذّر الحصول على ذلك: ${r.message}` : `I could not get that: ${r.message}`;
  const p = `${r.period.from} ${l === 'ar' ? 'إلى' : 'to'} ${r.period.to}`;
  const sc = scopeText(r, l);
  const trunc = r.truncated ? (l === 'ar' ? ' (النتائج مقتطعة)' : ' (results were truncated)') : '';
  switch (r.tool) {
    case 'get_sales_summary': {
      const t = r.data.totals;
      return l === 'ar'
        ? `بلغ صافي المبيعات من ${p}${sc} ${bold(money(t.netSales, l))} من ${t.invoices} فاتورة. متوسط الفاتورة ${money(t.averageTicket, l)} وضريبة القيمة المضافة ${money(t.vat, l)}.`
        : `Net sales from ${p}${sc} were ${bold(money(t.netSales, l))} across ${t.invoices} invoices. The average ticket was ${money(t.averageTicket, l)} and VAT was ${money(t.vat, l)}.`;
    }
    case 'get_item_sales': {
      const rows = r.data.items.slice(0, 3);
      if (rows.length === 0)
        return l === 'ar'
          ? `لا توجد مبيعات أصناف من ${p}${sc}.`
          : `There are no item sales from ${p}${sc}.`;
      const head =
        l === 'ar'
          ? `${r.data.direction === 'top' ? 'الأصناف الأكثر مبيعًا' : 'الأصناف الأبطأ مبيعًا'} من ${p}${sc}:`
          : `${r.data.direction === 'top' ? 'Best sellers' : 'Slowest sellers'} from ${p}${sc}:`;
      const lines = rows.map((i) =>
        l === 'ar'
          ? `- ${i.name.ar}: ${i.quantity} قطعة، ${money(i.revenue, l)}`
          : `- ${i.name.en}: ${i.quantity} sold, ${money(i.revenue, l)}`,
      );
      return `${head}\n${lines.join('\n')}${trunc}`;
    }
    case 'get_category_sales': {
      const rows = r.data.categories.slice(0, 3);
      if (rows.length === 0)
        return l === 'ar' ? `لا توجد مبيعات من ${p}${sc}.` : `There are no sales from ${p}${sc}.`;
      const lines = rows.map((c) =>
        l === 'ar'
          ? `- ${c.name.ar}: ${money(c.revenue, l)}`
          : `- ${c.name.en}: ${money(c.revenue, l)}`,
      );
      return `${l === 'ar' ? `أعلى الفئات مبيعًا من ${p}${sc}:` : `Top categories from ${p}${sc}:`}\n${lines.join('\n')}`;
    }
    case 'get_sales_by_time': {
      const pk = r.data.peak;
      if (!pk)
        return l === 'ar' ? `لا توجد مبيعات من ${p}${sc}.` : `There are no sales from ${p}${sc}.`;
      const label =
        r.data.bucket === 'hour'
          ? `${String(pk.key).padStart(2, '0')}:00`
          : (WEEKDAYS[l][pk.key] ?? String(pk.key));
      return l === 'ar'
        ? `ذروة المبيعات ${r.data.bucket === 'hour' ? 'عند الساعة' : 'يوم'} ${bold(label)}${sc} بين ${p}: ${pk.invoices} فاتورة بمبلغ ${money(pk.sales, l)}.`
        : `The busiest ${r.data.bucket === 'hour' ? 'hour' : 'weekday'} between ${p}${sc} was ${bold(label)} with ${pk.invoices} invoices and ${money(pk.sales, l)}.`;
    }
    case 'get_payment_methods': {
      const cash = r.data.methods.find((m) => m.method === 'cash');
      const card = r.data.methods.find((m) => m.method === 'card');
      if (!cash || !card) return '';
      return l === 'ar'
        ? `من ${p}${sc}: النقد ${bold(money(cash.net, l))} (${cash.share}٪) والبطاقة ${bold(money(card.net, l))} (${card.share}٪).`
        : `From ${p}${sc}: cash was ${bold(money(cash.net, l))} (${cash.share}%) and card was ${bold(money(card.net, l))} (${card.share}%).`;
    }
    case 'get_expenses': {
      const t = r.data.totals;
      const top = r.data.accounts[0];
      return l === 'ar'
        ? `بلغت المصروفات من ${p}${sc} ${bold(money(t.total, l))} في ${t.count} قيدًا، منها ضريبة ${money(t.vat, l)}.${top ? ` أكبرها: ${top.name.ar} ${money(top.total, l)}.` : ''}${trunc}`
        : `Expenses from ${p}${sc} totaled ${bold(money(t.total, l))} across ${t.count} entries, including ${money(t.vat, l)} VAT.${top ? ` The largest was ${top.name.en} at ${money(top.total, l)}.` : ''}${trunc}`;
    }
    case 'get_vat_summary': {
      const d = r.data;
      return l === 'ar'
        ? `ضريبة المخرجات ${money(d.outputVat, l)} وضريبة المدخلات ${money(d.purchases.vat, l)} وصافي الضريبة المستحقة ${bold(money(d.netVatDue, l))} للفترة ${p}${sc}. هذا ملخص وليس إقرارًا مقدَّمًا.`
        : `For ${p}${sc}, output VAT was ${money(d.outputVat, l)}, input VAT was ${money(d.purchases.vat, l)} and net VAT due was ${bold(money(d.netVatDue, l))}. This is a summary, not a filed return.`;
    }
    case 'get_profit_and_loss': {
      const d = r.data;
      return l === 'ar'
        ? `صافي الربح من الدفاتر للفترة ${p}${sc} هو ${bold(money(d.netProfit, l))} (الإيرادات بدون ضريبة ${money(d.netRevenue, l)}). الأرقام بدون ضريبة القيمة المضافة.`
        : `Net profit from the books for ${p}${sc} was ${bold(money(d.netProfit, l))} on ${money(d.netRevenue, l)} revenue, excluding VAT.`;
    }
    case 'get_shift_variances': {
      const d = r.data;
      const worst = d.largestShortage;
      const extra = worst
        ? l === 'ar'
          ? ` أكبر عجز ${money(worst.amount, l)} بتاريخ ${worst.businessDate} على الجهاز ${worst.deviceCode}.`
          : ` The largest shortage was ${money(worst.amount, l)} on ${worst.businessDate}, tablet ${worst.deviceCode}.`
        : '';
      return l === 'ar'
        ? `من ${p}${sc}: ${d.closedShifts} وردية مغلقة، ${d.shortShifts} بعجز إجمالي ${money(d.totalShortage, l)} و${d.overShifts} بزيادة إجمالية ${money(d.totalOverage, l)}.${extra}`
        : `From ${p}${sc}: ${d.closedShifts} closed shifts, ${d.shortShifts} short by ${money(d.totalShortage, l)} in total and ${d.overShifts} over by ${money(d.totalOverage, l)}.${extra}`;
    }
    case 'compare_branches': {
      const rows = r.data.branches.slice(0, 3);
      const lines = rows.map((b) =>
        l === 'ar'
          ? `- ${b.name.ar}: ${money(b.netSales, l)} (${b.share}٪)`
          : `- ${b.name.en}: ${money(b.netSales, l)} (${b.share}%)`,
      );
      return `${l === 'ar' ? `صافي المبيعات حسب الفرع من ${p}:` : `Net sales by branch from ${p}:`}\n${lines.join('\n')}`;
    }
  }
}

function insightText(facts: InsightFacts, l: Lang): { title: string; body: string } {
  const net = money(facts.yesterday.netSales, l);
  const day = facts.sameWeekday?.changeBp ?? null;
  const dir = (bp: number) =>
    bp >= 0 ? (l === 'ar' ? 'أعلى' : 'above') : l === 'ar' ? 'أقل' : 'below';
  const pct = (bp: number) => `${bpToAiPercent(Math.abs(bp))}${l === 'ar' ? '٪' : '%'}`;
  const parts: string[] = [];
  parts.push(
    l === 'ar'
      ? `${facts.yesterday.invoices} فاتورة بصافي ${net}.`
      : `${facts.yesterday.invoices} invoices for ${net} net.`,
  );
  if (day !== null)
    parts.push(
      l === 'ar'
        ? `هذا ${pct(day)} ${dir(day)} من المعتاد لهذا اليوم من الأسبوع.`
        : `That is ${pct(day)} ${dir(day)} a normal ${WEEKDAYS.en[new Date(`${facts.subjectDate}T00:00:00Z`).getUTCDay()]}.`,
    );
  if (facts.topItemYesterday)
    parts.push(
      l === 'ar'
        ? `الأكثر مبيعًا: ${facts.topItemYesterday.name.ar}.`
        : `Best seller: ${facts.topItemYesterday.name.en}.`,
    );
  if (facts.peakHourYesterday)
    parts.push(
      l === 'ar'
        ? `ذروة الازدحام عند ${String(facts.peakHourYesterday.hour).padStart(2, '0')}:00.`
        : `Busiest hour: ${String(facts.peakHourYesterday.hour).padStart(2, '0')}:00.`,
    );
  return {
    title: (l === 'ar' ? `أمس: صافي المبيعات ${net}` : `Yesterday: ${net} net sales`).slice(0, 80),
    body: parts.join(' ').slice(0, 320),
  };
}

const MARKER = /\[\[fake:(error|loop|many|length|branch)(?::([A-Za-z0-9_]+))?\]\]/g;

export function createFakeScript(): FakeScript {
  return {
    next(req: GatewayRequest): FakeStep {
      const context = parseJson<{ interfaceLanguage?: string }>(req.context);
      if (req.responseFormat.type === 'json_schema') {
        if (fakeScriptControls.insightError)
          return { kind: 'error', error: fakeScriptControls.insightError };
        const facts = context as unknown as InsightFacts | null;
        if (!facts?.yesterday) return { kind: 'error', error: 'bad_request' };
        return {
          kind: 'text',
          text: JSON.stringify({ ar: insightText(facts, 'ar'), en: insightText(facts, 'en') }),
        };
      }

      let lastUser = -1;
      req.messages.forEach((m, i) => {
        if (m.role === 'user') lastUser = i;
      });
      const rawQuestion =
        lastUser >= 0 && req.messages[lastUser]?.role === 'user'
          ? (req.messages[lastUser] as { content: string }).content
          : '';
      const markers = new Map<string, string>();
      for (const m of rawQuestion.matchAll(MARKER)) markers.set(m[1] ?? '', m[2] ?? '');
      const question = rawQuestion.replace(MARKER, ' ').trim();
      const lang = languageOf(question, context);
      const results = req.messages
        .slice(lastUser + 1)
        .flatMap((m) => (m.role === 'tool' ? [m] : []));
      const offered: Offered = (name) => req.tools.some((t) => t.name === name);

      if (markers.has('error') && results.length === 0)
        return { kind: 'error', error: (markers.get('error') || 'unknown') as AiErrorKind };
      if (markers.has('length') && results.length === 0)
        return {
          kind: 'text',
          text:
            lang === 'ar'
              ? 'بدأت الإجابة لكنها اقتُطعت قبل أن'
              : 'I started to answer but the reply was cut off before',
          finishReason: 'length',
        };

      const loop = markers.has('loop') && req.toolChoice !== 'none';
      if (results.length === 0 || loop) {
        if (markers.has('many') && results.length === 0)
          return {
            kind: 'tool_calls',
            calls: Array.from({ length: 6 }, () => ({
              name: 'get_sales_summary',
              argumentsJson: j({ ...baseArgs('last_7_days', null), groupBy: 'day', chart: 'none' }),
            })),
          };
        const branch = markers.get('branch') || null;
        const choice = loop
          ? {
              name: 'get_sales_summary',
              argumentsJson: j({ ...baseArgs('today', branch), groupBy: 'total', chart: 'none' }),
            }
          : chooseTool(question, branch, offered);
        if ('unavailable' in choice)
          return {
            kind: 'text',
            text:
              lang === 'ar'
                ? 'هذه المعلومة غير متاحة لدور حسابك.'
                : 'That is not available for your role.',
          };
        return { kind: 'tool_calls', calls: [choice] };
      }

      const parsed = results
        .map((m) => parseJson<AiToolResult>(m.output))
        .filter((x): x is AiToolResult => x !== null);
      const first = parsed[0];
      if (!first)
        return {
          kind: 'text',
          text: lang === 'ar' ? 'تعذّر قراءة النتيجة.' : 'I could not read the result.',
        };
      let text = answerFor(first, lang);
      if (parsed.length > 1)
        text +=
          lang === 'ar'
            ? ` (و${parsed.length - 1} نتائج أخرى)`
            : ` (and ${parsed.length - 1} more results)`;
      return { kind: 'text', text };
    },
  };
}
