import { Navigate, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AuthShell } from '../../components/layout/AuthShell';
import { Button } from '../../components/ui/Button';

const KEYS = {
  'tenant-suspended': 'tenantSuspended',
  'branch-inactive': 'branchInactive',
} as const;

/**
 * Public screen after a 403 TENANT_SUSPENDED | BRANCH_INACTIVE in a back-office (password)
 * session (ARCHITECTURE §20.4, #158-#160). No session is needed, like /device-revoked: the session
 * was already cleared. Nothing was deleted; reactivation restores everything.
 */
export function AccountBlocked() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { reason } = useParams();
  const key = reason && reason in KEYS ? KEYS[reason as keyof typeof KEYS] : null;
  if (!key) return <Navigate to="/" replace />;
  return (
    <AuthShell>
      <div role="alert" className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold text-danger">{t(`blocked.${key}.title`)}</h2>
        <p className="text-lg leading-relaxed">{t(`blocked.${key}.body`)}</p>
        <p className="rounded-xl bg-sand-soft px-4 py-3 text-base">{t('blocked.dataSafe')}</p>
      </div>
      <Button size="lg" className="mt-5 w-full" onClick={() => void navigate('/login')}>
        {t('blocked.signInAgain')}
      </Button>
    </AuthShell>
  );
}
