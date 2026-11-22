import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../ui/Dialog';
import { useBreakpoint } from '../../lib/breakpoints';
import { setBranchScope, useBranchScope, useBranches } from '../../lib/branch-scope';
import { useAuthStore } from '../../stores/auth-store';

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none';

/**
 * Back-office branch scope (ARCHITECTURE §19.7). A tenant-wide actor with 2+ active branches
 * picks "All branches" or one branch (select on tablet/desktop, chip + bottom sheet on phones);
 * a branch-bound actor sees a read-only chip with its branch; one branch or none → nothing (the
 * single-branch UI is unchanged).
 */
export function BranchSwitcher() {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const scope = useBranchScope();
  const q = useBranches();
  const phone = useBreakpoint() === 'phone';
  const [open, setOpen] = useState(false);
  const nameOf = (b: { nameAr: string; nameEn: string }) =>
    i18n.language === 'ar' ? b.nameAr : b.nameEn;
  if (!user || !q.data) return null;

  if (scope.kind === 'locked') {
    const own = q.data.find((b) => b.id === scope.branchId);
    if (!own) return null;
    return (
      <span
        data-testid="branch-chip"
        title={t('branchScope.locked')}
        className="inline-flex min-h-10 max-w-[9.5rem] items-center rounded-full bg-primary-soft px-4 text-base font-medium text-primary-dark sm:max-w-xs"
      >
        <span className="truncate">{nameOf(own)}</span>
      </span>
    );
  }

  const active = q.data.filter((b) => b.isActive);
  if (active.length < 2) return null;
  const current = scope.kind === 'branch' ? active.find((b) => b.id === scope.branchId) : undefined;
  const label = current ? nameOf(current) : t('branchScope.all');
  const options = [{ id: 'all', label: t('branchScope.all') }].concat(
    active.map((b) => ({ id: b.id, label: nameOf(b) })),
  );
  const value = current ? current.id : 'all';

  if (!phone) {
    return (
      <select
        data-testid="branch-switcher"
        aria-label={t('branchScope.label')}
        value={value}
        onChange={(e) => setBranchScope(e.target.value)}
        className={`min-h-12 max-w-56 rounded-2xl border border-line bg-white px-4 text-base font-medium text-ink ${FOCUS}`}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }

  return (
    <>
      <button
        type="button"
        data-testid="branch-switcher"
        aria-haspopup="dialog"
        aria-label={`${t('branchScope.label')}: ${label}`}
        onClick={() => setOpen(true)}
        className={`inline-flex min-h-12 max-w-[9rem] shrink-0 items-center rounded-full bg-primary-soft px-4 text-base font-medium text-primary-dark active:bg-primary-soft/70 ${FOCUS}`}
      >
        <span className="truncate">{label}</span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('branchScope.choose')}>
        <ul role="radiogroup" aria-label={t('branchScope.label')} className="flex flex-col gap-1">
          {options.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                role="radio"
                aria-checked={value === o.id}
                onClick={() => {
                  setBranchScope(o.id);
                  setOpen(false);
                }}
                className={`flex min-h-14 w-full items-center rounded-2xl px-4 text-start text-lg font-medium ${FOCUS} ${
                  value === o.id
                    ? 'bg-primary-soft text-primary-dark'
                    : 'text-ink active:bg-primary-soft'
                }`}
              >
                <span className="truncate">{o.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}
