import { useQuery } from '@tanstack/react-query';
import { AI_DEFAULTS, aiInsightResponseSchema, type AiInsightResponse } from '@diyaf/shared';
import { request } from '../../lib/api-client';
import { listBranchParam, scopeKey, type BranchScope } from '../../lib/branch-scope';
import { aiKeys } from '../assistant/data';

/**
 * `GET /ai/insight` (ARCHITECTURE §21.4.6, §21.9). Lazy and cached on the server per scope and
 * business date; here: refetch on focus, and poll every `insightPendingPollMs` while the server
 * says `pending`. Offline the last value stays (TanStack keeps it) and the card shows a note.
 */
export function useAiInsight(scope: BranchScope, enabled: boolean) {
  const branchId = listBranchParam(scope);
  return useQuery({
    queryKey: [...aiKeys.insight, scopeKey(scope)] as const,
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
    staleTime: 60_000,
    queryFn: async (): Promise<AiInsightResponse> => {
      const q = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
      return aiInsightResponseSchema.parse(
        await request<unknown>(`/ai/insight${q}`, { auth: 'user' }),
      );
    },
    refetchInterval: (query) =>
      query.state.data?.state === 'pending' ? AI_DEFAULTS.insightPendingPollMs : false,
  });
}
