import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { setBranchScope, useActiveBranches } from '../../lib/branch-scope';
import { useName } from './shared';

/**
 * One-branch pages (floor) while the scope is "all branches": ask for a branch instead of guessing
 * the server's default. Choosing one sets the shared scope (the header switcher follows).
 */
export function ChooseBranch({ hint }: { hint?: string }) {
  const { t } = useTranslation();
  const nameOf = useName();
  const branches = useActiveBranches();
  return (
    <div data-testid="choose-branch">
      <EmptyState
        title={t('branchScope.choose')}
        body={hint ?? t('branchScope.chooseHint')}
        action={
          <div className="flex flex-wrap justify-center gap-3">
            {branches.map((b) => (
              <Button key={b.id} variant="secondary" size="lg" onClick={() => setBranchScope(b.id)}>
                {nameOf(b)}
              </Button>
            ))}
          </div>
        }
      />
    </div>
  );
}
