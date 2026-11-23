import { z } from 'zod';
import { ACCOUNTING_REPORT_ROLES, REPORT_ROLES, type Role } from '../constants';

/*
 * M16 «اسأل ضياف» tool catalogue (ARCHITECTURE §21.3, decisions #178–#180). Contract (architect).
 *
 * Every tool is READ-ONLY and runs in apps/api (apps/api/src/ai/tools/**) with the tenant and the
 * branch scope taken from the JWT (never from the model). The model only chooses a period, an
 * optional branch CODE (validated against the caller's scope), small enums and limits.
 *
 * OpenAI strict function calling (and our provider-neutral rule): every object is strict
 * (additionalProperties false), EVERY property is required, and "optional" means `.nullable()`.
 * No `.default()`, `.optional()`, `.transform()` or refinements in these schemas (they do not
 * survive JSON Schema). apps/api converts them with `toStrictToolJsonSchema()` (z.toJSONSchema,
 * `$schema` stripped, strict-mode keywords only) and asserts the result in a unit test. The JSON
 * Schema is only a hint to the model: the server ALWAYS re-parses `argumentsJson` with these zod
 * schemas, and a failure becomes a tool error result (`invalid_arguments`), never an HTTP error.
 *
 * The catalogue ORDER and every description are part of the cached prompt prefix: change them only
 * with an AI_PROMPT_VERSION bump (#188).
 */

export const AI_TOOL_NAMES = [
  'get_sales_summary',
  'get_item_sales',
  'get_category_sales',
  'get_sales_by_time',
  'get_payment_methods',
  'get_expenses',
  'get_vat_summary',
  'get_profit_and_loss',
  'get_shift_variances',
  'compare_branches',
] as const;
export type AiToolName = (typeof AI_TOOL_NAMES)[number];
export const aiToolNameSchema = z.enum(AI_TOOL_NAMES);

/**
 * Periods are resolved on the server by `resolveAiPeriod(args, today)` (packages/shared ai) in the
 * tenant's timezone. Weeks start on Sunday (AI_WEEK_START_DAY). `this_*` periods end today
 * (inclusive); `last_N_days` = the N days ending today; `custom` needs `from` and `to`.
 * Every resolved range is ≤ REPORT_MAX_DAYS and never ends after today.
 */
export const AI_PERIODS = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'last_7_days',
  'this_month',
  'last_month',
  'last_30_days',
  'last_90_days',
  'this_year',
  'custom',
] as const;
export type AiPeriod = (typeof AI_PERIODS)[number];

/** `none` = no chart; otherwise the server builds the chart from the tool's own result (#182). */
export const AI_CHART_REQUESTS = ['none', 'bar', 'line'] as const;
export type AiChartRequest = (typeof AI_CHART_REQUESTS)[number];

const periodArg = z
  .enum(AI_PERIODS)
  .describe(
    'Date range in the restaurant timezone. Weeks start on Sunday. Use custom only with from and to.',
  );
const dateArg = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .describe(`${what} date YYYY-MM-DD, inclusive. Only for period=custom, else null.`);
const branchCodeArg = z
  .string()
  .regex(/^[A-Z][0-9]{2,3}$/)
  .nullable()
  .describe(
    'Branch code from the context (e.g. B01) to narrow to one branch; null = the current scope.',
  );
const chartArg = z
  .enum(AI_CHART_REQUESTS)
  .describe('Ask the app to show a small chart of this result: bar, line, or none. Use sparingly.');

const periodShape = {
  period: periodArg,
  from: dateArg('First'),
  to: dateArg('Last'),
};

export const getSalesSummaryArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
  groupBy: z
    .enum(['total', 'day', 'week', 'month'])
    .describe('total = one row; day/week/month = a series (at most 62 rows, else use a coarser one).'),
  chart: chartArg,
});

export const getItemSalesArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
  sortBy: z.enum(['quantity', 'revenue']),
  direction: z.enum(['top', 'bottom']).describe('top = best sellers, bottom = slowest sellers.'),
  limit: z.number().int().min(1).max(10),
  chart: chartArg,
});

export const getCategorySalesArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
  chart: chartArg,
});

export const getSalesByTimeArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
  bucket: z
    .enum(['hour', 'weekday'])
    .describe('hour = by hour of day (0-23), weekday = by day of week (0 = Sunday).'),
  chart: chartArg,
});

export const getPaymentMethodsArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
  chart: chartArg,
});

export const getExpensesArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
  chart: chartArg,
});

export const getVatSummaryArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
});

export const getProfitAndLossArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
});

export const getShiftVariancesArgsSchema = z.strictObject({
  ...periodShape,
  branchCode: branchCodeArg,
});

export const compareBranchesArgsSchema = z.strictObject({
  ...periodShape,
  chart: chartArg,
});

/** name → args schema (typed). */
export const AI_TOOL_ARGS = {
  get_sales_summary: getSalesSummaryArgsSchema,
  get_item_sales: getItemSalesArgsSchema,
  get_category_sales: getCategorySalesArgsSchema,
  get_sales_by_time: getSalesByTimeArgsSchema,
  get_payment_methods: getPaymentMethodsArgsSchema,
  get_expenses: getExpensesArgsSchema,
  get_vat_summary: getVatSummaryArgsSchema,
  get_profit_and_loss: getProfitAndLossArgsSchema,
  get_shift_variances: getShiftVariancesArgsSchema,
  compare_branches: compareBranchesArgsSchema,
} as const satisfies Record<AiToolName, z.ZodType>;
export type AiToolArgs<N extends AiToolName> = z.infer<(typeof AI_TOOL_ARGS)[N]>;

export interface AiToolSpec {
  name: AiToolName;
  /** English, sent to the model (part of the cached prefix). */
  description: string;
  /** Roles that get the tool (amr=pwd); the server refuses a call outside this list anyway. */
  roles: readonly Role[];
  /** Offered only to tenant-wide actors (auth.branchId === null). */
  tenantWideOnly: boolean;
  /** Has a `chart` argument. */
  chartable: boolean;
}

/** Stable order = cache prefix order. Data sources in ARCHITECTURE §21.3 table. */
export const AI_TOOL_CATALOGUE: readonly AiToolSpec[] = [
  {
    name: 'get_sales_summary',
    description:
      'Sales totals for a period: invoices, sales, refunds, net sales (VAT inclusive), discounts, VAT, average ticket; optionally a day/week/month series.',
    roles: REPORT_ROLES,
    tenantWideOnly: false,
    chartable: true,
  },
  {
    name: 'get_item_sales',
    description:
      'Menu items ranked by quantity or revenue (net of refunds) for a period: best or slowest sellers, with category and share of revenue.',
    roles: REPORT_ROLES,
    tenantWideOnly: false,
    chartable: true,
  },
  {
    name: 'get_category_sales',
    description: 'Sales per menu category for a period (quantity, revenue, share).',
    roles: REPORT_ROLES,
    tenantWideOnly: false,
    chartable: true,
  },
  {
    name: 'get_sales_by_time',
    description:
      'Sales spread by hour of day or by weekday for a period (invoice count and sales before refunds), with the peak.',
    roles: REPORT_ROLES,
    tenantWideOnly: false,
    chartable: true,
  },
  {
    name: 'get_payment_methods',
    description: 'Cash vs card payments for a period: count, amount, refunds, net.',
    roles: REPORT_ROLES,
    tenantWideOnly: false,
    chartable: true,
  },
  {
    name: 'get_expenses',
    description:
      'Recorded expenses for a period grouped by expense account, with VAT and how they were paid (cash or bank).',
    roles: REPORT_ROLES,
    tenantWideOnly: false,
    chartable: true,
  },
  {
    name: 'get_vat_summary',
    description:
      'VAT summary for a period: output VAT on sales and credit notes, input VAT on expenses, net VAT due. Not a filed return.',
    roles: REPORT_ROLES,
    tenantWideOnly: false,
    chartable: false,
  },
  {
    name: 'get_profit_and_loss',
    description:
      'Profit and loss for a period from the books: net revenue (excl. VAT), cost of sales, operating and other expenses, net profit.',
    roles: ACCOUNTING_REPORT_ROLES,
    tenantWideOnly: false,
    chartable: false,
  },
  {
    name: 'get_shift_variances',
    description:
      'Cash drawer variances of closed shifts in a period: shortages, overages, net, the largest ones by date and tablet. No staff names.',
    roles: REPORT_ROLES,
    tenantWideOnly: false,
    chartable: false,
  },
  {
    name: 'compare_branches',
    description:
      'Every branch side by side for a period: invoices, net sales, average ticket, refunds, share of the total.',
    roles: REPORT_ROLES,
    tenantWideOnly: true,
    chartable: true,
  },
];

/**
 * The tools offered to one actor, in catalogue order (role filter + tenant-wide filter). The
 * server uses the same function to refuse a call to a tool that was not offered (`not_allowed`).
 */
export function aiToolsFor(actor: { role: Role; branchId: string | null }): AiToolSpec[] {
  return AI_TOOL_CATALOGUE.filter(
    (t) => t.roles.includes(actor.role) && (!t.tenantWideOnly || actor.branchId === null),
  );
}
