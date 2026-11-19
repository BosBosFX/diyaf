import { Link, Navigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AuthShell } from '../../components/layout/AuthShell';
import { useUnsyncedCounts } from '../../db/repos/sales-hooks';
import { useDeviceStore } from '../../stores/device-store';

/**
 * Public screen after 401 DEVICE_REVOKED (decision #62): no session needed, so the cashier sees
 * at once that unsynced sales are stuck on this tablet. Re-registering goes through the admin
 * login (/device-setup) and stays blocked by the bind guard while outbox rows exist.
 */
export function DeviceRevoked() {
  const { t } = useTranslation();
  const bound = useDeviceStore((s) => s.deviceToken !== null);
  const counts = useUnsyncedCounts();
  if (bound) return <Navigate to="/" replace />;

  return (
    <AuthShell>
      <div role="alert" className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold text-danger">{t('sync.stuckTitle')}</h2>
        {counts === undefined ? null : counts.sales > 0 ? (
          <p className="text-lg font-medium text-danger">
            {t('sync.stuckSales', { count: counts.sales })}
          </p>
        ) : (
          <p className="text-lg">{t('sync.revokedBody')}</p>
        )}
        {counts && counts.ops > 0 && (
          <>
            <p className="text-base">{t('sync.stuckOps', { count: counts.ops })}</p>
            <p className="text-base">{t('sync.stuckKeepData')}</p>
            <p className="rounded-xl bg-sand-soft px-4 py-3 text-base">{t('sync.rebindBlocked')}</p>
          </>
        )}
      </div>
      <Link
        to="/device-setup"
        className="mt-5 flex min-h-12 items-center justify-center rounded-2xl border-2 border-primary text-lg font-medium text-primary"
      >
        {t('sync.registerAgain')}
      </Link>
    </AuthShell>
  );
}
