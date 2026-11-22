import { useEffect, useState } from 'react';
import { Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AuthShell } from '../../components/layout/AuthShell';
import { Button } from '../../components/ui/Button';
import { useUnsyncedCounts } from '../../db/repos/sales-hooks';
import { probeAccessNow, restoreAccessBlocked } from '../../sync/access-blocked';
import { useSyncStatus } from '../../sync/status';

/**
 * Layout route around the device surfaces (/pin, /pos/**, /kds), next to DeviceGate (ARCHITECTURE
 * §20.4, #159). While the sync layer reports `blocked` (403 TENANT_SUSPENDED | BRANCH_INACTIVE on a
 * device or PIN-session request) it HIDES the subtree, never unmounts it: the wrapper and the Outlet
 * keep the same type and position in every state, so the cart draft, an open order and the KDS
 * stream survive a block and the unblock. Selling is impossible meanwhile (`inert`).
 * The block is restored from Dexie meta on boot, so the gate also shows offline after a reload.
 */
export function AccessBlockedGate() {
  const { t } = useTranslation();
  const blocked = useSyncStatus((s) => s.blocked);
  const counts = useUnsyncedCounts();
  const [checking, setChecking] = useState(false);
  const [stillBlocked, setStillBlocked] = useState(false);

  useEffect(() => {
    // Idempotent: the sync boot may restore it too. Never throws into the render.
    void Promise.resolve()
      .then(() => restoreAccessBlocked())
      .catch(() => undefined);
  }, []);

  const check = async () => {
    setChecking(true);
    setStillBlocked(false);
    try {
      const ok = await probeAccessNow();
      setStillBlocked(!ok);
    } catch {
      setStillBlocked(true);
    } finally {
      setChecking(false);
    }
  };

  const key = blocked === 'BRANCH_INACTIVE' ? 'branchInactive' : 'tenantSuspended';
  return (
    <>
      <div
        data-testid="access-gate-content"
        className={blocked ? 'hidden' : 'contents'}
        inert={blocked !== null}
        aria-hidden={blocked !== null || undefined}
      >
        <Outlet />
      </div>
      {blocked && (
        <div data-testid="access-blocked-gate" className="fixed inset-0 z-[70] bg-ivory">
          <AuthShell compact>
            <div role="alert" className="flex flex-col gap-3">
              <h2 className="text-2xl font-bold text-danger">{t(`blocked.${key}.title`)}</h2>
              <p className="text-lg leading-relaxed">{t(`blocked.${key}.body`)}</p>
              {counts && counts.sales > 0 ? (
                <p className="rounded-xl bg-sand-soft px-4 py-3 text-base font-medium">
                  {t('blocked.waiting', { count: counts.sales })}
                </p>
              ) : (
                <p className="rounded-xl bg-sand-soft px-4 py-3 text-base">
                  {t('blocked.dataSafe')}
                </p>
              )}
              {stillBlocked && blocked && (
                <p className="text-base text-ink-soft" role="status">
                  {t('blocked.stillBlocked')}
                </p>
              )}
            </div>
            <Button
              size="lg"
              className="mt-5 w-full"
              disabled={checking}
              onClick={() => void check()}
            >
              {checking ? t('blocked.checking') : t('blocked.checkAgain')}
            </Button>
          </AuthShell>
        </div>
      )}
    </>
  );
}
