import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { KDS_ROLES } from '@diyaf/shared';
import { InstallBanner } from '../../components/install/InstallBanner';
import { AuthShell } from '../../components/layout/AuthShell';
import { Button } from '../../components/ui/Button';
import { ErrorText } from '../../components/ui/ErrorText';
import { staffRepo, type PinStaff } from '../../db/repos';
import { returnPathFor, type ReturnFrom } from '../../app/return-path';
import { landingFor } from '../../lib/session';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';
import { pullOnce } from '../../sync/pull';
import { useSyncStatus } from '../../sync/status';
import { PinPad } from './PinPad';

const LINK_CLS =
  'inline-flex min-h-12 items-center justify-center rounded-2xl px-4 text-base font-medium text-primary active:bg-primary-soft focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none';

import { pinLogin } from './pin-auth';

export function PinLogin() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  // RequireSession / the idle lock hand us where the user was (P2-24, X1); null on a plain visit.
  const nav = useLocation().state as { from?: ReturnFrom; reason?: string } | null;
  const from = nav?.from ?? null;
  const idle = nav?.reason === 'idle';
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
  const allStaff = useLiveQuery(() => staffRepo.listPinStaff(locale), [locale]);
  // A kitchen display only accepts KDS roles (P2-23); a POS device keeps everyone (kitchen-on-POS).
  const kdsDevice = device?.type === 'kds';
  const staff = kdsDevice
    ? allStaff?.filter((s) => (KDS_ROLES as readonly string[]).includes(s.role))
    : allStaff;
  const empty = staff !== undefined && staff.length === 0;

  // First run on this device (nothing pulled yet): pull now instead of waiting for the scheduler.
  useEffect(() => {
    if (empty && deviceToken) pullOnce().catch(() => undefined);
  }, [empty, deviceToken]);

  if (user?.amr === 'pin') {
    return <Navigate to={returnPathFor(from, user) ?? landingFor(user, true)} replace />;
  }
  if (!deviceToken) return <Navigate to="/device-setup" replace />;

  const nameOf = (s: PinStaff) => (locale === 'ar' ? s.nameAr : s.nameEn);

  return (
    <AuthShell
      wide
      compact
      bannerMode="float"
      banner={
        <InstallBanner
          surface="pin"
          className="absolute start-4 top-[max(1rem,env(safe-area-inset-top))] z-10 w-[min(14rem,calc(50%-5.5rem))]"
        />
      }
    >
      {device && (
        <p className="mb-2 text-sm text-ink-soft">{t('pin.deviceName', { name: device.name })}</p>
      )}
      {idle && (
        <p
          role="status"
          data-testid="idle-notice"
          className="mb-3 rounded-2xl bg-sand-soft px-4 py-3 text-center text-base text-ink"
        >
          {t('pin.idleLocked')}
        </p>
      )}
      {picked ? (
        <PinPad
          split
          deviceKey={device?.id ?? 'unknown'}
          intro={
            <div className="mb-4 flex flex-col items-center">
              <span className="mb-2 flex size-14 items-center justify-center rounded-full bg-primary text-2xl text-white">
                {nameOf(picked).charAt(0)}
              </span>
              <h2 className="text-center text-2xl font-bold">{nameOf(picked)}</h2>
              <p className="text-center text-ink-soft">{t('pin.enter')}</p>
            </div>
          }
          footer={
            <Button variant="ghost" onClick={() => setPicked(null)}>
              {t('pin.changeUser')}
            </Button>
          }
          onSubmit={async (pin) => {
            const me = await pinLogin(picked.id, pin);
            void navigate(returnPathFor(from, me) ?? landingFor(me, true), { replace: true });
          }}
        />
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
                variant="outline"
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
          {staff && staff.length > 0 && (
            <p className="mt-4 text-center text-sm text-ink-soft">{t('pin.onlyUsable')}</p>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2">
        <Link to="/login" className={LINK_CLS}>
          {t('pin.adminLogin')}
        </Link>
        <Link to="/login?next=/device-setup" className={`${LINK_CLS} text-ink-soft`}>
          {t('login.deviceSettings')}
        </Link>
      </div>
    </AuthShell>
  );
}
