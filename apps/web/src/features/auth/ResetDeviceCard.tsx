import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field } from '../../components/ui/Field';
import { DeviceResetBlockedError, UnsyncedDataError } from '../../db/dexie';
import { useOpenShift } from '../../db/repos';
import { useUnsyncedCounts } from '../../db/repos/sales-hooks';
import { ApiError, api } from '../../lib/api-client';
import { applyToken } from '../../lib/session';
import { useSyncStatus } from '../../sync/status';
import { resetThisDevice } from '../../sync/device-reset';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';
import { toast } from '../../stores/toast-store';
import { useRevokeDevice } from '../admin/data';

type Problem = 'wrongPassword' | 'unsynced' | 'openShift' | 'offline' | 'failed';

/**
 * "This device is registered as P03 · name" with Go to PIN login and a danger Reset this device
 * button (ARCHITECTURE §14.6). Blocked with a reason while anything is unsynced or a shift is open;
 * the owner/admin must re-enter the password (online only) before the wipe.
 */
export function ResetDeviceCard() {
  const { t } = useTranslation();
  const info = useDeviceStore((s) => s.info);
  const user = useAuthStore((s) => s.user);
  const unsynced = useUnsyncedCounts();
  const openShift = useOpenShift();
  const revoke = useRevokeDevice();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  if (!info) return null;

  const blocked: 'unsynced' | 'openShift' | null =
    unsynced && unsynced.ops > 0 ? 'unsynced' : openShift ? 'openShift' : null;

  const close = () => {
    if (busy) return;
    setOpen(false);
    setPassword('');
    setProblem(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setProblem(null);
    if (!useSyncStatus.getState().online) {
      setProblem('offline');
      return;
    }
    setBusy(true);
    try {
      // Password gate: re-verify the signed-in owner/admin (the password is never stored locally).
      try {
        applyToken(await api.login(user?.email ?? '', password));
      } catch (err) {
        setProblem(
          err instanceof ApiError && (err.status === 401 || err.status === 400)
            ? 'wrongPassword'
            : 'failed',
        );
        return;
      }
      let device: { id: string } | null;
      try {
        ({ device } = await resetThisDevice());
      } catch (err) {
        if (err instanceof UnsyncedDataError) setProblem('unsynced');
        else if (err instanceof DeviceResetBlockedError) setProblem('openShift');
        else setProblem('failed');
        return;
      }
      setOpen(false);
      setPassword('');
      // Wipe first, tell the server second (a refused wipe must never leave a revoked device).
      let told = true;
      if (device) {
        try {
          await revoke.mutateAsync(device.id);
        } catch (err) {
          told = err instanceof ApiError && err.status === 404;
        }
      }
      if (told) toast.success({ key: 'device.reset.done' });
      else toast.error({ key: 'device.reset.revokeFailed', params: { code: info.code } });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-5 rounded-2xl bg-sand-soft p-4" data-testid="device-card">
      <p className="font-medium">
        {t('device.registeredAs')}{' '}
        <bdi dir="ltr" className="font-bold">
          {info.code} · {info.name}
        </bdi>
      </p>
      <p className="text-sm text-ink-soft">{t('device.alreadyBody')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3 gap-y-5">
        <Link
          to="/pin"
          className="inline-flex min-h-12 items-center rounded-2xl bg-primary px-5 text-lg font-medium text-white"
        >
          {t('device.toPin')}
        </Link>
        <Button
          variant="ghost"
          className="ms-auto border-2 border-danger/40 !text-danger active:!bg-danger/10"
          disabled={blocked !== null}
          onClick={() => setOpen(true)}
        >
          {t('device.reset.button')}
        </Button>
      </div>
      {blocked && (
        <p role="alert" className="mt-2 text-base text-danger">
          {blocked === 'unsynced'
            ? t('device.reset.blockedUnsynced', { count: unsynced?.ops ?? 0 })
            : t('device.reset.blockedShift')}
        </p>
      )}

      <Dialog
        open={open}
        onClose={close}
        title={t('device.reset.title', { code: info.code })}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              type="submit"
              form="reset-device-form"
              disabled={busy || password === ''}
            >
              {busy ? t('device.reset.working') : t('device.reset.confirm')}
            </Button>
          </>
        }
      >
        <form
          id="reset-device-form"
          onSubmit={(e) => void submit(e)}
          className="flex flex-col gap-3"
        >
          <p className="text-base">{t('device.reset.body', { code: info.code })}</p>
          <ul className="list-disc ps-6 text-base text-ink-soft">
            <li>{t('device.reset.pointServer')}</li>
            <li>{t('device.reset.pointNewCode')}</li>
          </ul>
          <Field
            id="reset-password"
            type="password"
            dir="ltr"
            autoComplete="current-password"
            label={t('device.reset.password')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {problem && (
            <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-base text-danger">
              {t(`device.reset.problem.${problem}`)}
            </p>
          )}
        </form>
      </Dialog>
    </div>
  );
}
