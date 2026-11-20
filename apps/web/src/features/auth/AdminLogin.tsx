import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AuthShell } from '../../components/layout/AuthShell';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { ErrorText } from '../../components/ui/ErrorText';
import { api } from '../../lib/api-client';
import { applyToken, landingFor } from '../../lib/session';
import { useAuthStore } from '../../stores/auth-store';
import { useDeviceStore } from '../../stores/device-store';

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

  const landing = user ? (deviceSetupNext(next, user) ?? landingFor(user, hasDevice)) : null;
  if (landing && landing !== '/login') return <Navigate to={landing} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const tok = await api.login(email.trim(), password);
      applyToken(tok);
      const dest = deviceSetupNext(next, tok.user) ?? landingFor(tok.user, hasDevice);
      if (dest !== '/login') void navigate(dest, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h2 className="text-2xl font-bold">{t('login.title')}</h2>
      <p className="mb-5 text-ink-soft">{t('login.subtitle')}</p>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <Field
          id="email"
          type="email"
          dir="ltr"
          autoComplete="username"
          required
          label={t('login.email')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field
          id="password"
          type="password"
          dir="ltr"
          autoComplete="current-password"
          required
          minLength={8}
          label={t('login.password')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <ErrorText error={error} />
        <Button type="submit" disabled={busy}>
          {busy ? t('login.submitting') : t('login.submit')}
        </Button>
      </form>
      {hasDevice && (
        <Link to="/pin" className="mt-5 block text-center text-primary underline">
          {t('login.toPin')}
        </Link>
      )}
    </AuthShell>
  );
}
