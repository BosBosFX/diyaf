import {
  AI_LIMITS,
  AI_TOOL_ARGS,
  AI_TOOL_NAMES,
  aiToolsFor,
  resolveAiPeriod,
  type AiToolErrorCode,
  type AiToolName,
  type AiToolOkResult,
  type AiToolResult,
  type AiToolScope,
} from '@diyaf/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { branches } from '../../db/schema';
import type { UserAuth } from '../../plugins/auth';
import { resolveScope, type Scope } from '../../routes/reports/service';
import { BUILDERS, ToolError, type BuildCtx } from './builders';

export { toStrictToolJsonSchema } from './json-schema';

export interface ToolEnv {
  /** The tenant's business date and timezone. */
  today: string;
  timezone: string;
  /** The ask's effective scope, resolved once with the reports' guard. */
  scope: Scope;
}

export interface ToolRunLog {
  error(obj: Record<string, unknown>, msg: string): void;
}

const isToolName = (n: string): n is AiToolName => (AI_TOOL_NAMES as readonly string[]).includes(n);

function fail(tool: string, error: AiToolErrorCode, message: string): AiToolResult {
  return { ok: false, tool: tool as AiToolName, error, message };
}

function pgCode(err: unknown): string | undefined {
  let e = err as { code?: unknown; cause?: unknown } | undefined;
  for (let i = 0; e && i < 3; i++) {
    if (typeof e.code === 'string' && /^\d{5}$/.test(e.code)) return e.code;
    e = e.cause as typeof e;
  }
  return undefined;
}

const toolScope = (s: Scope): AiToolScope =>
  s.branch ? { code: s.branch.code, nameAr: s.branch.nameAr, nameEn: s.branch.nameEn } : null;

export interface ToolOutcome {
  result: AiToolResult;
  /** The scope the tool actually ran with (charts echo its branch). */
  scope: Scope | null;
  /** The model's `chart` argument ('none' → null). */
  chartRequest: 'bar' | 'line' | null;
  /** Wall time, for the ask log. */
  ms: number;
}

/**
 * Executes one tool call (§21.3 execution rules 1-6). The tenant and the branch scope come from
 * the verified JWT (`auth`); the model chooses only a period, an optional branch CODE and small
 * enums. Every problem is a tool error RESULT (the model can correct itself), never a throw.
 */
export async function executeTool(
  db: Db,
  auth: UserAuth,
  env: ToolEnv,
  toolName: string,
  argumentsJson: string,
  log?: ToolRunLog,
  requestId?: string,
): Promise<ToolOutcome> {
  const t0 = Date.now();
  const done = (
    result: AiToolResult,
    scope: Scope | null = null,
    chart: 'bar' | 'line' | null = null,
  ): ToolOutcome => ({
    result,
    scope,
    chartRequest: chart,
    ms: Date.now() - t0,
  });

  // 1. offered to this actor?
  if (!isToolName(toolName) || !aiToolsFor(auth).some((t) => t.name === toolName))
    return done(fail(toolName, 'not_allowed', 'This tool is not available to the current user.'));

  // 2. arguments
  let raw: unknown;
  try {
    raw = JSON.parse(argumentsJson);
  } catch {
    return done(fail(toolName, 'invalid_arguments', 'Arguments are not valid JSON.'));
  }
  const parsed = AI_TOOL_ARGS[toolName].safeParse(raw);
  if (!parsed.success)
    return done(
      fail(
        toolName,
        'invalid_arguments',
        `Invalid arguments: ${[...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))].join(', ')}`,
      ),
    );
  const args = parsed.data as Record<string, unknown> & {
    period: never;
    from: string | null;
    to: string | null;
    branchCode?: string | null;
    chart?: 'none' | 'bar' | 'line';
  };

  // 3. period
  const period = resolveAiPeriod({ period: args.period, from: args.from, to: args.to }, env.today);
  if (!period.ok) return done(fail(toolName, 'invalid_period', period.error));
  const range = { from: period.from, to: period.to };
  const chart = args.chart === 'bar' || args.chart === 'line' ? args.chart : null;

  try {
    const outcome = await db.transaction(
      async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${AI_LIMITS.toolTimeoutMs}ms'`));
        // 4. branch scope
        let scope = env.scope;
        const code = args.branchCode ?? null;
        if (toolName === 'compare_branches')
          scope = { tenantId: auth.tenantId, branchId: null, branch: null };
        else if (code !== null) {
          if (auth.branchId) {
            // a branch-bound actor may only name its own branch; nothing else is looked up
            if (env.scope.branch?.code !== code)
              return fail(
                toolName,
                'branch_not_allowed',
                'You can only ask about your own branch.',
              );
          } else {
            const [b] = await tx
              .select({ id: branches.id })
              .from(branches)
              .where(
                and(
                  eq(branches.tenantId, auth.tenantId),
                  eq(branches.code, code),
                  isNull(branches.deletedAt),
                ),
              )
              .limit(1);
            if (!b) return fail(toolName, 'unknown_branch', `No branch with code ${code}.`);
            scope = await resolveScope(tx, auth, b.id);
          }
        }
        const ctx: BuildCtx = { tx, auth, scope, range, timezone: env.timezone };
        const built = await (
          BUILDERS[toolName] as (
            c: BuildCtx,
            a: unknown,
          ) => Promise<{ data: unknown; truncated: boolean }>
        )(ctx, args);
        const result = {
          ok: true,
          tool: toolName,
          period: { from: range.from, to: range.to, preset: args.period },
          scope: toolName === 'compare_branches' ? null : toolScope(scope),
          currency: 'SAR',
          chartShown: false,
          truncated: built.truncated,
          data: built.data,
        } as AiToolOkResult;
        return { result, scope };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    if ('result' in outcome) return done(outcome.result, outcome.scope, chart);
    return done(outcome);
  } catch (err) {
    if (err instanceof ToolError) return done(fail(toolName, err.code, err.message));
    if (pgCode(err) === '57014') return done(fail(toolName, 'timeout', 'The query took too long.'));
    log?.error(
      { requestId, tool: toolName, errName: (err as Error)?.name, pgCode: pgCode(err) },
      'ai.tool_failed',
    );
    return done(fail(toolName, 'failed', 'The data could not be loaded.'));
  }
}

/** Arrays inside `data` that may be trimmed row by row (never fixed-size ones such as 24 hours). */
const TRIMMABLE: Record<string, string[]> = {
  get_sales_summary: ['series.rows'],
  get_item_sales: ['items'],
  get_category_sales: ['categories'],
  get_payment_methods: [],
  get_expenses: ['accounts'],
  get_profit_and_loss: ['topExpenses'],
  get_shift_variances: ['byBranch'],
  compare_branches: ['branches'],
  get_sales_by_time: [],
  get_vat_summary: [],
};

function arrayAt(obj: unknown, path: string): unknown[] | null {
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (!cur || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[part];
  }
  return Array.isArray(cur) ? cur : null;
}

/**
 * JSON sent to the model. Over AI_LIMITS.toolResultMaxChars the trailing rows of the longest
 * trimmable array are dropped until it fits and `truncated` is set (§21.3 rule 6).
 */
export function serializeToolResult(result: AiToolResult): string {
  let json = JSON.stringify(result);
  if (!result.ok || json.length <= AI_LIMITS.toolResultMaxChars) return json;
  const paths = TRIMMABLE[result.tool] ?? [];
  const mutable = result as { truncated: boolean };
  for (;;) {
    let longest: unknown[] | null = null;
    for (const p of paths) {
      const arr = arrayAt(result.data, p);
      if (arr && arr.length > 0 && (longest === null || arr.length > longest.length)) longest = arr;
    }
    if (!longest) break;
    longest.pop();
    mutable.truncated = true;
    json = JSON.stringify(result);
    if (json.length <= AI_LIMITS.toolResultMaxChars) break;
  }
  return json;
}
