import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { branchesListSchema, type BranchAdminDto } from '@diyaf/shared';
import { request } from './api-client';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from './types';

/*
 * Back-office branch scope (ARCHITECTURE §19.7, decisions #144-#146). The scope only selects which
 * `?branchId=` the screens send; the server enforces the real scope from the JWT. A user bound to
 * a branch (`user.branchId`) is `locked` to it; everyone else picks "all" or one branch.
 */

export type BranchScope =
  { kind: 'all' } | { kind: 'branch'; branchId: string } | { kind: 'locked'; branchId: string };

export const BRANCH_SCOPE_STORAGE_KEY = 'diyaf.ui.branchScope';
const STORAGE_VERSION = 1;

export type StoredScope = { userId: string; scope: 'all' | string };

/** Parses the stored value; anything malformed, of another version or of another user → null. */
export function readStoredScope(userId: string | null | undefined): StoredScope | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(BRANCH_SCOPE_STORAGE_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as { v?: unknown; userId?: unknown; scope?: unknown };
    if (j.v !== STORAGE_VERSION || j.userId !== userId || typeof j.scope !== 'string') return null;
    return { userId, scope: j.scope };
  } catch {
    return null;
  }
}

function writeStoredScope(userId: string, scope: 'all' | string): void {
  try {
    localStorage.setItem(
      BRANCH_SCOPE_STORAGE_KEY,
      JSON.stringify({ v: STORAGE_VERSION, userId, scope }),
    );
  } catch {
    /* private mode / quota: the choice just does not persist */
  }
}

interface ScopeState {
  /** The user's stored choice (null = none yet). Mirrors localStorage. */
  stored: StoredScope | null;
  choose: (userId: string, scope: 'all' | string) => void;
  /** Re-reads localStorage for this user (tests). */
  load: (userId: string | null | undefined) => void;
}

export const useBranchScopeStore = create<ScopeState>((set) => ({
  stored: null,
  choose: (userId, scope) => {
    writeStoredScope(userId, scope);
    set({ stored: { userId, scope } });
  },
  load: (userId) => set({ stored: readStoredScope(userId) }),
}));

/**
 * Pure resolution. `branches` = the live branch list (undefined while it loads or when it could
 * not be read); a stored id that is not an ACTIVE branch of that list falls back to "all".
 */
export function resolveBranchScope(
  user: Pick<Me, 'id' | 'branchId'> | null,
  stored: StoredScope | null,
  branches: readonly Pick<BranchAdminDto, 'id' | 'isActive'>[] | undefined,
): BranchScope {
  if (user?.branchId) return { kind: 'locked', branchId: user.branchId };
  // A tenant with exactly one active branch behaves as that branch (single-branch UI unchanged).
  const active = branches?.filter((b) => b.isActive) ?? [];
  const only: BranchScope | null =
    user && active.length === 1 ? { kind: 'branch', branchId: active[0]!.id } : null;
  if (!user || !stored || stored.userId !== user.id || stored.scope === 'all') {
    return only ?? { kind: 'all' };
  }
  // Optimistic while the list is unknown: the first fetch of /branches settles it.
  if (branches === undefined) return { kind: 'branch', branchId: stored.scope };
  return branches.some((b) => b.id === stored.scope && b.isActive)
    ? { kind: 'branch', branchId: stored.scope }
    : (only ?? { kind: 'all' });
}

/** Live branches (active and inactive) by code; a branch-bound actor gets its own row only. */
export function useBranches() {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  return useQuery({
    queryKey: ['branches'] as const,
    enabled: userId !== null,
    staleTime: 60_000,
    queryFn: async (): Promise<BranchAdminDto[]> =>
      branchesListSchema.parse(await request<unknown>('/branches', { auth: 'user' })).items,
  });
}

/** Active branches only (what the switcher and every "target branch" select offer). */
export function useActiveBranches(): BranchAdminDto[] {
  const q = useBranches();
  return (q.data ?? []).filter((b) => b.isActive);
}

/** The scope for the signed-in user. Rewrites an invalid stored choice back to "all". */
export function useBranchScope(): BranchScope {
  const user = useAuthStore((s) => s.user);
  const inStore = useBranchScopeStore((s) => s.stored);
  const branches = useBranches().data;

  // The store starts empty; localStorage is the source of truth, read synchronously so the first
  // render already queries the right branch.
  const stored =
    inStore && user && inStore.userId === user.id ? inStore : readStoredScope(user?.id);
  const scope = resolveBranchScope(user, stored, branches);
  const invalid =
    !!user &&
    !user.branchId &&
    !!stored &&
    stored.scope !== 'all' &&
    !(scope.kind === 'branch' && scope.branchId === stored.scope);
  useEffect(() => {
    if (invalid && user) useBranchScopeStore.getState().choose(user.id, 'all');
  }, [invalid, user]);
  return scope;
}

/** Choose "all" or one branch for the signed-in user (no-op for a branch-bound user). */
export function setBranchScope(scope: 'all' | string): void {
  const user = useAuthStore.getState().user;
  if (!user || user.branchId) return;
  useBranchScopeStore.getState().choose(user.id, scope);
}

/** Query-key suffix: `'all'` or the branch id. */
export function scopeKey(scope: BranchScope): string {
  return scope.kind === 'all' ? 'all' : scope.branchId;
}

/** `?branchId=` for endpoints that can show every branch: a chosen branch → its id, else nothing. */
export function listBranchParam(scope: BranchScope): string | undefined {
  return scope.kind === 'branch' ? scope.branchId : undefined;
}

/** One-branch pages: the branch id, or null = the page asks the user to choose a branch. */
export function singleBranchParam(scope: BranchScope): string | null {
  return scope.kind === 'all' ? null : scope.branchId;
}

/** True for a tenant-wide actor (may write tenant-level resources: menu, stations, settings). */
export function useIsTenantWide(): boolean {
  return useAuthStore((s) => !s.user?.branchId);
}

/** Lists that can span branches show a Branch column only for "all branches" with 2+ branches. */
export function useShowBranchColumn(): boolean {
  const scope = useBranchScope();
  const branches = useBranches().data;
  return scope.kind === 'all' && (branches?.length ?? 0) >= 2;
}
