import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AuthShell } from '../../components/layout/AuthShell';
import { Button } from '../../components/ui/Button';
import { ErrorText } from '../../components/ui/ErrorText';
import { ApiError, api } from '../../lib/api-client';
import { applyToken, landingFor } from '../../lib/session';
import type { StaffTile } from '../../lib/types';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';
import { PinPad } from './PinPad';

export function PinLogin() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const device = useDeviceStore((s) => s.info);
  const forget = useDeviceStore((s) => s.forget);
  const [picked, setPicked] = useState<StaffTile | null>(null);

  const staff = useQuery({
    queryKey: ['device-staff'],
    queryFn: () => api.deviceStaff(),
    retry: false,
  });

  const revoked = staff.error instanceof ApiError && staff.error.code === 'DEVICE_REVOKED';
  useEffect(() => {
    if (revoked) void forget();
  }, [revoked, forget]);

  if (user?.amr === 'pin') return <Navigate to={landingFor(user, true)} replace />;

  const nameOf = (s: StaffTile) => (i18n.language === 'ar' ? s.nameAr : s.nameEn);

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
              const tok = await api.pinLogin(picked.id, pin);
              applyToken(tok);
              void navigate(landingFor(tok.user, true), { replace: true });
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
          {staff.isLoading && <p>{t('app.loading')}</p>}
          <ErrorText error={staff.error} />
          {staff.error && (
            <Button variant="secondary" className="mt-3" onClick={() => void staff.refetch()}>
              {t('common.retry')}
            </Button>
          )}
          {staff.data && staff.data.items.length === 0 && (
            <p className="text-ink-soft">{t('pin.noStaff')}</p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {staff.data?.items.map((s) => (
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
    </AuthShell>
  );
}
