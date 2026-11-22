import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AuthShell } from '../../components/layout/AuthShell';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { ErrorText } from '../../components/ui/ErrorText';
import { UnsyncedDataError, assertCanBindDevice } from '../../db/dexie';
import { useUnsyncedCounts } from '../../db/repos/sales-hooks';
import { api } from '../../lib/api-client';
import { useActiveBranches, useBranchScope } from '../../lib/branch-scope';
import type { DeviceType } from '../../lib/types';
import { useAuthStore } from '../../stores/auth-store';
import { Select } from '../../components/ui/Select';
import { logout } from '../../lib/session';
import { ResetDeviceCard } from './ResetDeviceCard';
import { useDeviceStore } from '../../stores/device-store';

export function RegisterDevice() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const registered = useDeviceStore((s) => s.info);
  const register = useDeviceStore((s) => s.register);
  const [name, setName] = useState('');
  const [type, setType] = useState<DeviceType>('pos');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [doneCode, setDoneCode] = useState<string | null>(null);
  const unsynced = useUnsyncedCounts();
  const scope = useBranchScope();
  const branchBound = useAuthStore((s) => s.user?.branchId ?? null) !== null;
  const active = useActiveBranches();
  const [chosenBranch, setChosenBranch] = useState('');
  // Default: the scope branch, else the first by code (= the API default), so one click still works.
  const branchId =
    chosenBranch || (scope.kind === 'branch' ? scope.branchId : '') || (active[0]?.id ?? '');
  const showBranch = !branchBound && active.length > 1;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // Refuse before creating the server device if local sales would be orphaned.
      await assertCanBindDevice();
      const res = await api.registerDevice({
        name: name.trim(),
        type,
        ...(showBranch && branchId ? { branchId } : {}),
      });
      await register(
        res.deviceToken,
        { id: res.device.id, code: res.device.code, name: res.device.name, type: res.device.type },
        res.invoiceChain,
      );
      setDoneCode(res.device.code);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const toPin = async () => {
    // Hand the screen to staff: end the admin session, then go to PIN login.
    await logout();
    void navigate('/pin', { replace: true });
  };

  if (doneCode) {
    return (
      <AuthShell>
        <div className="mb-5 text-center" data-testid="device-done">
          <h2 className="text-xl font-bold text-primary">{t('device.doneTitle')}</h2>
          <bdi
            dir="ltr"
            data-testid="device-code"
            className="my-3 inline-block rounded-2xl bg-primary-soft px-5 py-2 text-[2rem] leading-snug font-bold text-primary-dark tabular-nums"
          >
            {doneCode}
          </bdi>
          <p className="text-base text-ink-soft">{t('device.codeHint')}</p>
        </div>
        <Button className="w-full" onClick={() => void toPin()}>
          {t('device.continue')}
        </Button>
      </AuthShell>
    );
  }

  // Revoked device (decision #62): the binding is gone but its unsynced sales are still here.
  // Re-registering would orphan them (the bind guard refuses anyway), so block with an
  // explanation instead of the form. Recovery is post-MVP.
  if (!registered && unsynced && unsynced.sales > 0) {
    return (
      <AuthShell>
        <div role="alert" className="rounded-2xl bg-danger/10 p-5 text-danger">
          <h2 className="mb-2 text-2xl font-bold">{t('sync.stuckTitle')}</h2>
          <p className="text-lg font-medium">{t('sync.stuckSales', { count: unsynced.sales })}</p>
          <p className="mt-2 text-base">{t('sync.stuckOps', { count: unsynced.ops })}</p>
          <p className="mt-2 text-base">{t('sync.stuckKeepData')}</p>
        </div>
      </AuthShell>
    );
  }

  // §14.6: with a binding the page offers PIN login and "Reset this device"; the form comes back
  // once there is no binding.
  if (registered) {
    return (
      <AuthShell>
        <h2 className="mb-4 text-2xl font-bold">{t('device.settingsTitle')}</h2>
        <ResetDeviceCard />
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h2 className="text-2xl font-bold">{t('device.title')}</h2>
      <p className="mb-5 text-ink-soft">{t('device.subtitle')}</p>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <div>
          <Field
            id="device-name"
            required
            maxLength={60}
            label={t('device.name')}
            placeholder={t('device.namePlaceholder')}
            aria-describedby={name.trim() ? undefined : 'device-name-hint'}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {!name.trim() && (
            <p id="device-name-hint" className="mt-1 text-sm text-ink-soft">
              {t('device.nameHint')}
            </p>
          )}
        </div>
        <fieldset>
          <legend className="mb-1 text-base font-medium">{t('device.type')}</legend>
          <div className="grid grid-cols-2 gap-3">
            {(['pos', 'kds'] as const).map((v) => (
              <label
                key={v}
                className={`flex min-h-12 cursor-pointer items-center justify-center rounded-2xl border-2 text-lg ${
                  type === v ? 'border-primary bg-primary-soft font-medium' : 'border-line bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="device-type"
                  className="sr-only"
                  checked={type === v}
                  onChange={() => setType(v)}
                />
                {t(`device.${v}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {showBranch && (
          <Select
            id="device-branch"
            label={t('device.branch')}
            hint={t('device.branchHint')}
            value={branchId}
            onChange={(e) => setChosenBranch(e.target.value)}
          >
            {active.map((b) => (
              <option key={b.id} value={b.id}>
                {i18n.language === 'ar' ? b.nameAr : b.nameEn}
              </option>
            ))}
          </Select>
        )}
        {error instanceof UnsyncedDataError ? (
          <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-base text-danger">
            {t('sync.unsyncedBlocksRegister')}
          </p>
        ) : (
          <ErrorText error={error} />
        )}
        <Button type="submit" disabled={busy || !name.trim()}>
          {busy ? t('device.submitting') : t('device.submit')}
        </Button>
      </form>
    </AuthShell>
  );
}
