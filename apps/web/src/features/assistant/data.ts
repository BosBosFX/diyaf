import { useQuery } from '@tanstack/react-query';
import { AI_ROLES, aiStatusSchema, type AiStatus } from '@diyaf/shared';
import { request } from '../../lib/api-client';
import { scopeKey, useBranchScope } from '../../lib/branch-scope';
import { useAuthStore } from '../../stores/auth-store';
import { useSyncStatus } from '../../sync/status';

/** Online-only feature: the combined flag (OS online AND our server reachable), reactive. */
export function useAssistantOnline(): boolean {
  return useSyncStatus((s) => s.online);
}

/** Only password sessions of owner/admin/manager can use the assistant (AI_ROLES, amr=pwd). */
export function useCanUseAssistant(): boolean {
  return useAuthStore(
    (s) => !!s.user && s.user.amr === 'pwd' && (AI_ROLES as readonly string[]).includes(s.user.role),
  );
}

export const aiKeys = { status: ['ai', 'status'] as const, insight: ['ai', 'insight'] as const };

/** `GET /ai/status` (stale 60 s). Never an error for "disabled": that is a state. */
export function useAiStatus() {
  const scope = useBranchScope();
  const can = useCanUseAssistant();
  return useQuery({
    queryKey: [...aiKeys.status, scopeKey(scope)] as const,
    enabled: can,
    staleTime: 60_000,
    retry: false,
    queryFn: async (): Promise<AiStatus> =>
      aiStatusSchema.parse(await request<unknown>('/ai/status', { auth: 'user' })),
  });
}
