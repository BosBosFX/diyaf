import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { DeployEnv } from '@diyaf/shared';
import { AuthShell } from '../../components/layout/AuthShell';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ApiError } from '../../lib/api-client';
import { platformApi } from '../../lib/platform-api';
import { usePlatformAuthStore } from '../../stores/platform-auth-store';
import { DemoRibbon } from './DemoRibbon';
import { platformError } from './shared';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FAILS = 5;

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const admin = usePlatformAuthStore((s) => s.admin);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  // /health carries deployEnv, so the ribbon shows before sign-in too.
  const env = useQuery({
    queryKey: ['platform', 'health'],
    queryFn: async () => {
      const res = await fetch('/api/v1/health');
      return ((await res.json()) as { deployEnv?: DeployEnv }).deployEnv ?? null;
    },
    retry: false,
    staleTime: 60_000,
  });

  if (admin) return <Navigate to={from?.startsWith('/platform') ? from : '/platform'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: { email?: string; password?: string } = {};
    if (!email.trim()) errs.email = t('platform.validation.required');
    else if (!EMAIL_RE.test(email.trim())) errs.email = t('platform.validation.email');
    if (!password) errs.password = t('platform.validation.required');
    setFieldErrors(errs);
    if (errs.email || errs.password) return;
    setBusy(true);
    setError(null);
    try {
      const tok = await platformApi.login(email.trim(), password);
      usePlatformAuthStore.getState().setSession(tok.accessToken, tok.admin);
      void navigate(from?.startsWith('/platform') ? from : '/platform', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS') setFails((n) => n + 1);
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const invalid = error instanceof ApiError && error.code === 'INVALID_CREDENTIALS';
  return (
    <>
      <DemoRibbon env={env.data ?? undefined} />
      <AuthShell>
        <h2 className="text-2xl font-bold">{t('platform.login.title')}</h2>
        <p className="mb-5 text-ink-soft">{t('platform.login.subtitle')}</p>
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <Input
            id="platform-email"
            type="email"
            dir="ltr"
            autoComplete="username"
            label={t('login.email')}
            value={email}
            error={fieldErrors.email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Input
            id="platform-password"
            type="password"
            dir="ltr"
            autoComplete="current-password"
            label={t('login.password')}
            value={password}
            error={fieldErrors.password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error != null && (
            <Alert tone="danger">
              {invalid
                ? fails >= MAX_FAILS
                  ? t('platform.login.locked')
                  : t('platform.login.invalid')
                : platformError(t, error)}
            </Alert>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? t('login.submitting') : t('login.submit')}
          </Button>
        </form>
      </AuthShell>
    </>
  );
}
