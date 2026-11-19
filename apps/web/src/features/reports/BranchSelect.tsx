import { useTranslation } from 'react-i18next';
import type { ReportsMeta } from '@diyaf/shared';
import { Select } from '../../components/ui/Select';

/**
 * Branch filter shared by the dashboard, reports and expenses. Hidden with one branch or fewer
 * (single-branch MVP UI); read-only for a branch-locked actor (a manager, decision #98).
 * `value` '' means all branches.
 */
export function BranchSelect({
  id,
  meta,
  value,
  onChange,
}: {
  id: string;
  meta: ReportsMeta;
  value: string;
  onChange: (branchId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  if (meta.branches.length <= 1) return null;
  const locked = meta.lockedBranchId !== null;
  return (
    <Select
      id={id}
      label={t('reports.branch')}
      value={meta.lockedBranchId ?? value}
      disabled={locked}
      onChange={(e) => onChange(e.target.value)}
    >
      {!locked && <option value="">{t('reports.allBranches')}</option>}
      {meta.branches.map((b) => (
        <option key={b.id} value={b.id}>
          {i18n.language === 'ar' ? b.nameAr : b.nameEn}
        </option>
      ))}
    </Select>
  );
}

/** The branch id to send to the API: nothing for a locked actor (the server forces its own). */
export function effectiveBranch(meta: ReportsMeta, value: string): string | undefined {
  if (meta.lockedBranchId !== null) return undefined;
  return value || undefined;
}
