import { useQuery } from '@tanstack/react-query';
import { dashboardSummarySchema, type DashboardSummary } from '@diyaf/shared';
import { request } from '../../lib/api-client';
import { listBranchParam, scopeKey, type BranchScope } from '../../lib/branch-scope';

export const dashboardKeys = { root: ['dashboard'] as const };

export const DASHBOARD_REFRESH_MS = 30_000;

/** Today's numbers. Polls every 30 s and on focus (no SSE, ARCHITECTURE §13.5). */
export function useDashboardSummary(scope: BranchScope) {
  const branchId = listBranchParam(scope);
  return useQuery({
    queryKey: [...dashboardKeys.root, scopeKey(scope)] as const,
    queryFn: async (): Promise<DashboardSummary> => {
      const q = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
      return dashboardSummarySchema.parse(
        await request<unknown>(`/dashboard/summary${q}`, { auth: 'user' }),
      );
    },
    refetchInterval: DASHBOARD_REFRESH_MS,
    refetchOnWindowFocus: true,
  });
}
