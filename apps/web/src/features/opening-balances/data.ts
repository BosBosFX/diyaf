import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  openingBalanceStateSchema,
  type OpeningBalanceState,
  type PutOpeningBalanceBody,
} from '@diyaf/shared';
import { request } from '../../lib/api-client';
import { dashboardKeys } from '../dashboard/data';
import { reportKeys } from '../reports/data';

/*
 * Opening balances per branch (ARCHITECTURE §20.5, #161, #162). Online-only back-office data.
 * A save posts a reversal + a new entry on the server, so it refreshes this state, every report
 * (trial balance, balance sheet, journal) and the dashboard.
 */

export const openingBalanceKeys = { root: ['opening-balances'] as const };

export function useOpeningBalances(branchId: string | null) {
  return useQuery({
    queryKey: [...openingBalanceKeys.root, branchId] as const,
    enabled: branchId !== null,
    queryFn: async (): Promise<OpeningBalanceState> =>
      openingBalanceStateSchema.parse(
        await request<unknown>(`/opening-balances?branchId=${branchId}`, { auth: 'user' }),
      ),
  });
}

export function usePutOpeningBalance(branchId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: PutOpeningBalanceBody): Promise<OpeningBalanceState> =>
      openingBalanceStateSchema.parse(
        await request<unknown>(`/opening-balances?branchId=${branchId}`, {
          method: 'PUT',
          body,
          auth: 'user',
        }),
      ),
    onSuccess: (state) => {
      qc.setQueryData([...openingBalanceKeys.root, branchId], state);
      void qc.invalidateQueries({ queryKey: reportKeys.root });
      void qc.invalidateQueries({ queryKey: dashboardKeys.root });
    },
  });
}
