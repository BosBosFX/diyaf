import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { AuthShell } from '../../components/layout/AuthShell';
import { Button } from '../../components/ui/Button';
import { ErrorText } from '../../components/ui/ErrorText';
import { staffRepo, type PinStaff } from '../../db/repos';
import { landingFor } from '../../lib/session';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';
import { pullOnce } from '../../sync/pull';
import { useSyncStatus } from '../../sync/status';
import { PinPad } from './PinPad';
import { pinLogin } from './pin-auth';

export function PinLogin() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const device = useDeviceStore((s) => s.info);
  const deviceToken = useDeviceStore((s) => s.deviceToken);
  const pulling = useSyncStatus((s) => s.pulling);
  const pullError = useSyncStatus((s) => s.error);
  const online = useSyncStatus((s) => s.online);
  const lastPulledAt = useSyncStatus((s) => s.lastPulledAt);
  const [picked, setPicked] = useState<PinStaff | null>(null);

  const locale = i18n.language === 'ar' ? 'ar' : 'en';
  // Staff come from Dexie (pulled with their PIN hashes), so sign-in works with no network.
  const staff = useLiveQuery(() => staffRepo.listPinStaff(locale), [locale]);
  const empty = staff !== undefined && staff.length === 0;

  // First run on this device (nothing pulled yet): pull now instead of waiting for the scheduler.
  useEffect(() => {
    if (empty && deviceToken) pullOnce().catch(() => undefined);
  }, [empty, deviceToken]);

  if (user?.amr === 'pin') return <Navigate to={landingFor(user, true)} replace />;
  if (!deviceToken) return <Navigate to="/device-setup" replace />;

  const nameOf = (s: PinStaff) => (locale === 'ar' ? s.nameAr : s.nameEn);

  return (
    <AuthShell wide>
      {device && (
        <p className="mb-2 text-sm text-ink-soft">{t('pin.deviceName', { name: device.name })}</p>
      )}
      {picked ? (
        <div>
          <h2 className="mb-1 text-center text-2xl font-bold">{nameOf(picked)}</h2>
          <p className="mb-4 text-center text-ink-soft">{t('pin.enter')}</p>
          <PinPad
            deviceKey={device?.id ?? 'unknown'}
            onSubmit={async (pin) => {
              const me = await pinLogin(picked.id, pin);
              void navigate(landingFor(me, true), { replace: true });
            }}
          />
          <Button variant="ghost" className="mx-auto mt-4 flex" onClick={() => setPicked(null)}>
            {t('pin.changeUser')}
          </Button>
        </div>
      ) : (
        <div>
          <h2 className="text-2xl font-bold">{t('pin.title')}</h2>
          <p className="mb-5 text-ink-soft">{t('pin.subtitle')}</p>
          {staff === undefined && <p>{t('app.loading')}</p>}
          {empty && !pullError && (pulling || (!lastPulledAt && online)) && (
            <p>{t('sync.firstPull')}</p>
          )}
          {empty && !pulling && pullError && (
            <>
              <ErrorText error={pullError} />
              {!online && <p className="mt-2 text-ink-soft">{t('sync.offlineNoData')}</p>}
              <Button
                variant="secondary"
                className="mt-3"
                onClick={() => void pullOnce().catch(() => undefined)}
              >
                {t('common.retry')}
              </Button>
            </>
          )}
          {empty && !pulling && !pullError && (lastPulledAt || !online) && (
            <p className="text-ink-soft">{online ? t('pin.noStaff') : t('sync.offlineNoData')}</p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {staff?.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setPicked(s)}
                className="flex min-h-28 flex-col items-center justify-center gap-1 rounded-2xl border border-line bg-ivory p-3 active:bg-primary-soft"
              >
                <span className="flex size-12 items-center justify-center rounded-full bg-primary text-xl text-white">
                  {nameOf(s).charAt(0)}
                </span>
                <span className="text-lg font-medium">{nameOf(s)}</span>
                <span className="text-sm text-ink-soft">{t(`roles.${s.role}`)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <Link to="/login" className="mt-6 block text-center text-primary underline">
        {t('pin.adminLogin')}
      </Link>
      <Link
        to="/login?next=/device-setup"
        className="mt-1 flex min-h-12 items-center justify-center text-sm text-ink-soft underline"
      >
        {t('login.deviceSettings')}
      </Link>
    </AuthShell>
  );
}
