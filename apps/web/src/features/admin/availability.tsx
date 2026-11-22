import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/Badge';
import { Switch } from '../../components/ui/Switch';
import {
  singleBranchParam,
  useActiveBranches,
  useBranchScope,
  useBranches,
  useIsTenantWide,
} from '../../lib/branch-scope';
import { errorMessage } from '../../lib/errors';
import { toast } from '../../stores/toast-store';
import { useAvailability, useSetAvailability } from './data';
import { useName } from './shared';

/**
 * Menu access for the signed-in actor (ARCHITECTURE §19.7). The menu is shared by every branch:
 * only a tenant-wide actor edits it (`readOnly` for a branch-bound admin, who still toggles what
 * is available in their own branch). Availability toggles need ONE branch: `branch` is null while
 * the scope is "all branches" (then `needsBranch` says whether to show the pick-a-branch hint).
 */
export function useMenuAccess() {
  const tenantWide = useIsTenantWide();
  const scope = useBranchScope();
  const nameOf = useName();
  const branches = useBranches().data ?? [];
  const active = useActiveBranches();
  const branchId = singleBranchParam(scope);
  const multi = scope.kind === 'locked' || active.length >= 2;
  const current = branchId ? branches.find((b) => b.id === branchId) : undefined;
  const avail = useAvailability(multi ? branchId : null);
  const set = useSetAvailability(branchId);

  const toggle = async (target: { itemId?: string; categoryId?: string }, isAvailable: boolean) => {
    try {
      await set.mutateAsync({ ...target, isAvailable });
    } catch (err) {
      toast.error((t) => errorMessage(t, err));
    }
  };

  return {
    readOnly: !tenantWide,
    /** Toggles are shown (a branch is chosen/locked and the tenant has several). */
    showToggles: multi && branchId !== null && !!current,
    /** Several branches but "all" selected: show the hint instead of toggles. */
    needsBranch: multi && branchId === null,
    branchName: current ? nameOf(current) : '',
    busy: set.isPending,
    loaded: avail.data !== undefined,
    itemOn: (id: string) => !avail.data?.unavailableItemIds.includes(id),
    categoryOn: (id: string) => !avail.data?.unavailableCategoryIds.includes(id),
    toggle,
  };
}
export type MenuAccess = ReturnType<typeof useMenuAccess>;

/** "Available in <branch>" switch for one item or category. */
export function AvailabilityToggle({
  access,
  itemId,
  categoryId,
  categoryOff = false,
  hideLabel = false,
}: {
  access: MenuAccess;
  itemId?: string;
  categoryId?: string;
  /** The item's category is off in this branch (the item is hidden regardless). */
  categoryOff?: boolean;
  /** Table cells: the column header carries the text; the label stays for screen readers. */
  hideLabel?: boolean;
}) {
  const { t } = useTranslation();
  if (!access.showToggles) return null;
  const on = itemId ? access.itemOn(itemId) : access.categoryOn(categoryId ?? '');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Switch
        checked={on}
        hideLabel={hideLabel}
        disabled={!access.loaded || access.busy}
        label={t('availability.availableIn', { branch: access.branchName })}
        onChange={(v) => void access.toggle(itemId ? { itemId } : { categoryId }, v)}
      />
      {categoryOff && <Badge tone="gray">{t('availability.categoryOff')}</Badge>}
    </div>
  );
}

/** Hint shown above the menu while the scope is "all branches". */
export function PickBranchHint({ access }: { access: MenuAccess }) {
  const { t } = useTranslation();
  if (!access.needsBranch) return null;
  return (
    <p
      data-testid="availability-hint"
      className="rounded-2xl bg-sand-soft px-4 py-3 text-base text-ink"
    >
      {t('availability.pickBranch')}
    </p>
  );
}
