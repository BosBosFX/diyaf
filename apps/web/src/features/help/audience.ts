import type { Role } from '../../lib/types';

/**
 * Chapters written mainly for some roles (slug -> roles). The guide is not sensitive, so nothing is
 * hidden: with a session the page lists these first under "For you". Owner/admin get no group
 * (they read the full index order). An unmapped slug is for everyone.
 */
export const HELP_AUDIENCE: Record<string, readonly Role[]> = {
  cashier: ['cashier', 'manager'],
  'kitchen-display': ['kitchen'],
  'shifts-cash-drawer': ['cashier', 'manager'],
  'back-office': ['manager'],
  branches: ['manager'],
  assistant: ['owner', 'admin', 'manager'],
};

export function chaptersForRole(role: Role | undefined, slugs: readonly string[]): string[] {
  if (!role || role === 'owner' || role === 'admin') return [];
  return slugs.filter((s) => HELP_AUDIENCE[s]?.includes(role));
}
