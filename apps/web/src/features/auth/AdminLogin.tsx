import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { InstallBanner } from '../../components/install/InstallBanner';
import { AuthShell } from '../../components/layout/AuthShell';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ErrorText } from '../../components/ui/ErrorText';
import { api } from '../../lib/api-client';
import { applyToken, landingFor } from '../../lib/session';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEVICE_SETUP = '/device-setup';

/** Allow-list (no open redirect): `next` is honoured only for /device-setup and owner/admin. */
function deviceSetupNext(next: string | null, user: { role: string; amr: string } | null) {
  return next === DEVICE_SETUP &&
    user?.amr === 'pwd' &&
    (user.role === 'owner' || user.role === 'admin')
    ? DEVICE_SETUP
    : null;
}

export function AdminLogin() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const next = useSearchParams()[0].get('next');
  const user = useAuthStore((s) => s.user);
  const hasDevice = useDeviceStore((s) => s.deviceToken !== null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  const landing = user
    ? user.mustChangePassword
      ? '/change-password'
      : (deviceSetupNext(next, user) ?? landingFor(user, hasDevice))
    : null;
  if (landing && landing !== '/login') return <Navigate to={landing} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Own validation (no native bubbles, which follow the browser language, P2-22).
    const errs: { email?: string; password?: string } = {};
    if (!email.trim()) errs.email = t('login.errors.emailRequired');
    else if (!EMAIL_RE.test(email.trim())) errs.email = t('login.errors.emailInvalid');
    if (!password) errs.password = t('login.errors.passwordRequired');
    setFieldErrors(errs);
    if (errs.email || errs.password) {
      setError(null);
      (
        (e.currentTarget as HTMLFormElement).elements.namedItem(
          errs.email ? 'email' : 'password',
        ) as HTMLElement | null
      )?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const tok = await api.login(email.trim(), password);
      applyToken(tok);
      const dest = tok.user.mustChangePassword
        ? '/change-password'
        : (deviceSetupNext(next, tok.user) ?? landingFor(tok.user, hasDevice));
      if (dest !== '/login') void navigate(dest, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell banner={<InstallBanner surface="login" />}>
      <h2 className="text-2xl font-bold">{t('login.title')}</h2>
      <p className="mb-5 text-ink-soft">{t('login.subtitle')}</p>
      {next === DEVICE_SETUP && !hasDevice && (
        <div className="mb-4">
          <Alert tone="info">{t('login.unregisteredDevice')}</Alert>
        </div>
      )}
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <Input
          id="email"
          type="email"
          dir="ltr"
          autoComplete="username"
          label={t('login.email')}
          value={email}
          error={fieldErrors.email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          id="password"
          type="password"
          dir="ltr"
          autoComplete="current-password"
          label={t('login.password')}
          value={password}
          error={fieldErrors.password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <ErrorText error={error} />
        <Button type="submit" disabled={busy}>
          {busy ? t('login.submitting') : t('login.submit')}
        </Button>
      </form>
      {hasDevice && (
        <Link
          to="/pin"
          className="mx-auto mt-3 flex min-h-12 items-center justify-center rounded-2xl px-4 text-base font-medium text-primary active:bg-primary-soft"
        >
          {t('login.toPin')}
        </Link>
      )}
    </AuthShell>
  );
}
