import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  REPORT_RESPONSE_SCHEMAS,
  accountsListSchema,
  journalReportSchema,
  reportsMetaSchema,
  type AccountDto,
  type JournalReport,
  type ReportKind,
  type ReportResponse,
  type ReportsMeta,
} from '@diyaf/shared';
import { request } from '../../lib/api-client';

/*
 * Reports data hooks (ARCHITECTURE §13.7). Online-only TanStack Query (never Dexie); every
 * response is parsed with the shared zod schema so a drifting server fails loudly, not silently.
 */

export const reportKeys = {
  root: ['reports'] as const,
  meta: ['reports', 'meta'] as const,
  accounts: (q: object) => ['accounts', q] as const,
};

export const JOURNAL_PAGE_SIZE = 100;

export interface RangeQuery {
  from: string;
  to: string;
  branchId?: string;
}

export interface JournalFilters extends RangeQuery {
  sourceType?: string;
  accountId?: string;
}

function qs(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function useReportsMeta() {
  return useQuery({
    queryKey: reportKeys.meta,
    queryFn: async (): Promise<ReportsMeta> =>
      reportsMetaSchema.parse(await request<unknown>('/reports/meta', { auth: 'user' })),
    staleTime: 5 * 60_000,
  });
}

/** One of the seven non-journal reports. `enabled` stays false until the range is valid. */
export function useReport<K extends Exclude<ReportKind, 'journal'>>(
  kind: K,
  query: RangeQuery,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...reportKeys.root, kind, query] as const,
    enabled,
    queryFn: async (): Promise<ReportResponse<K>> => {
      const raw = await request<unknown>(`/reports/${kind}${qs({ ...query })}`, { auth: 'user' });
      return REPORT_RESPONSE_SCHEMAS[kind].parse(raw) as ReportResponse<K>;
    },
  });
}

export async function fetchJournalPage(
  query: JournalFilters,
  cursor: string | undefined,
): Promise<JournalReport> {
  const raw = await request<unknown>(
    `/reports/journal${qs({ ...query, limit: JOURNAL_PAGE_SIZE, cursor })}`,
    { auth: 'user' },
  );
  return journalReportSchema.parse(raw);
}

/** Journal with keyset pagination ("load more"). */
export function useJournal(query: JournalFilters, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...reportKeys.root, 'journal', query] as const,
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchJournalPage(query, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Every journal page, for CSV export and print. Bounded so a runaway cursor cannot loop forever. */
export async function fetchAllJournal(query: JournalFilters): Promise<JournalReport> {
  let cursor: string | undefined;
  let first: JournalReport | null = null;
  const items: JournalReport['items'] = [];
  for (let i = 0; i < 500; i++) {
    const page = await fetchJournalPage(query, cursor);
    first ??= page;
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  if (!first) throw new Error('empty journal');
  return { ...first, items, nextCursor: null };
}

/** Postable accounts, for the journal account filter. */
export function useAccounts(filter: { postable?: boolean; expenseCategory?: boolean }) {
  return useQuery({
    queryKey: reportKeys.accounts(filter),
    queryFn: async (): Promise<AccountDto[]> => {
      const raw = await request<unknown>(
        `/accounts${qs({
          postable: filter.postable === undefined ? undefined : String(filter.postable),
          expenseCategory:
            filter.expenseCategory === undefined ? undefined : String(filter.expenseCategory),
        })}`,
        { auth: 'user' },
      );
      return accountsListSchema.parse(raw).items;
    },
    staleTime: 5 * 60_000,
  });
}
