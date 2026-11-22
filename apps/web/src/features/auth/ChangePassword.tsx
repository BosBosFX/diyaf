import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { changePasswordBodySchema } from '@diyaf/shared';
import { AuthShell } from '../../components/layout/AuthShell';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ErrorText } from '../../components/ui/ErrorText';
import { Input } from '../../components/ui/Input';
import { ApiError, api } from '../../lib/api-client';
import { applyToken, landingFor, logout } from '../../lib/session';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';

type Field = 'currentPassword' | 'newPassword' | 'confirm';

/**
 * Forced (and voluntary) password change, inside RequireAdminAuth (ARCHITECTURE §20.3, #165).
 * While `user.mustChangePassword` the guard sends every other back-office route here. Success
 * returns a fresh session (no `pwc` claim) and goes to the normal landing.
 */
export function ChangePassword() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const hasDevice = useDeviceStore((s) => s.deviceToken !== null);
  const forced = !!user?.mustChangePassword;
  const [v, setV] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: Field, val: string) => setV((s) => ({ ...s, [k]: val }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const errs: Partial<Record<Field, string>> = {};
    if (!v.currentPassword) errs.currentPassword = t('changePassword.errors.currentRequired');
    const p = changePasswordBodySchema.safeParse({
      currentPassword: v.currentPassword,
      newPassword: v.newPassword,
    });
    if (!p.success) {
      for (const i of p.error.issues) {
        if (i.path[0] !== 'newPassword' || errs.newPassword) continue;
        errs.newPassword =
          i.message === 'same_password'
            ? t('changePassword.errors.same')
            : t('validation.password');
      }
    }
    if (!errs.newPassword && v.confirm !== v.newPassword) {
      errs.confirm = t('changePassword.errors.mismatch');
    }
    setErrors(errs);
    if (errs.currentPassword || errs.newPassword || errs.confirm) return;

    setBusy(true);
    try {
      const tok = await api.changePassword({
        currentPassword: v.currentPassword,
        newPassword: v.newPassword,
      });
      applyToken(tok);
      void navigate(landingFor(tok.user, hasDevice), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS') {
        setErrors({ currentPassword: t('changePassword.errors.currentWrong') });
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h2 className="text-2xl font-bold">{t('changePassword.title')}</h2>
      <p className="mb-5 text-ink-soft">
        {t(forced ? 'changePassword.forcedSubtitle' : 'changePassword.subtitle')}
      </p>
      {forced && (
        <div className="mb-4">
          <Alert tone="info">{t('changePassword.forcedNotice')}</Alert>
        </div>
      )}
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <Input
          id="cp-current"
          type="password"
          dir="ltr"
          autoComplete="current-password"
          label={t(forced ? 'changePassword.temporary' : 'changePassword.current')}
          value={v.currentPassword}
          error={errors.currentPassword}
          onChange={(e) => set('currentPassword', e.target.value)}
        />
        <Input
          id="cp-new"
          type="password"
          dir="ltr"
          autoComplete="new-password"
          label={t('changePassword.new')}
          hint={t('changePassword.hint')}
          value={v.newPassword}
          error={errors.newPassword}
          onChange={(e) => set('newPassword', e.target.value)}
        />
        <Input
          id="cp-confirm"
          type="password"
          dir="ltr"
          autoComplete="new-password"
          label={t('changePassword.confirm')}
          value={v.confirm}
          error={errors.confirm}
          onChange={(e) => set('confirm', e.target.value)}
        />
        <ErrorText error={error} />
        <Button type="submit" disabled={busy}>
          {busy ? t('common.saving') : t('changePassword.submit')}
        </Button>
      </form>
      {forced && (
        <Button
          variant="outline"
          className="mt-3 w-full"
          onClick={() => void logout().then(() => navigate('/login', { replace: true }))}
        >
          {t('changePassword.signOut')}
        </Button>
      )}
    </AuthShell>
  );
}
