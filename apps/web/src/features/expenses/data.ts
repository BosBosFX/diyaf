import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  expenseDtoSchema,
  expensesPageSchema,
  type CreateExpenseBody,
  type ExpenseDto,
  type ExpensesPage,
} from '@diyaf/shared';
import { request } from '../../lib/api-client';
import { dashboardKeys } from '../dashboard/data';
import { reportKeys, useAccounts } from '../reports/data';

/*
 * Expenses (ARCHITECTURE §13.4). Online-only. Create and delete post journal entries on the
 * server, so both invalidate the expense list, every report and the dashboard.
 */

export const expenseKeys = { root: ['expenses'] as const };

export interface ExpenseFilters {
  from?: string;
  to?: string;
  branchId?: string;
  accountId?: string;
  paidFrom?: string;
}

const PAGE = 50;

function qs(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function useExpenses(filters: ExpenseFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...expenseKeys.root, 'list', filters] as const,
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<ExpensesPage> =>
      expensesPageSchema.parse(
        await request<unknown>(`/expenses${qs({ ...filters, limit: PAGE, cursor: pageParam })}`, {
          auth: 'user',
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Expense accounts only (`isExpenseCategory`), for the category picker and filter. */
export const useExpenseCategories = () => useAccounts({ expenseCategory: true });

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: expenseKeys.root }),
      qc.invalidateQueries({ queryKey: reportKeys.root }),
      qc.invalidateQueries({ queryKey: dashboardKeys.root }),
    ]);
}

export function useCreateExpense() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (body: CreateExpenseBody): Promise<ExpenseDto> =>
      expenseDtoSchema.parse(
        await request<unknown>('/expenses', { method: 'POST', body, auth: 'user' }),
      ),
    onSuccess: invalidate,
  });
}

export function useDeleteExpense() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) =>
      request<void>(`/expenses/${id}`, { method: 'DELETE', auth: 'user' }),
    onSuccess: invalidate,
  });
}
