import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ZodError } from 'zod';
import type { TenantStatus } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { errorMessage } from '../../lib/errors';
import { ApiError } from '../../lib/api-client';

export function StatusBadge({ status }: { status: TenantStatus }) {
  const { t } = useTranslation();
  return (
    <Badge tone={status === 'active' ? 'green' : 'danger'}>{t(`platform.status.${status}`)}</Badge>
  );
}

/** Name in the current UI language. */
export function useLocalName() {
  const { i18n } = useTranslation();
  return (o: { nameAr: string; nameEn: string }) => (i18n.language === 'en' ? o.nameEn : o.nameAr);
}

/** Zod issues → { 'owner.email': 'translated text' } (first issue per field). */
export function fieldErrorsFrom(
  t: (k: string, o?: Record<string, unknown>) => string,
  err: ZodError,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) {
    const key = i.path.join('.');
    if (out[key]) continue;
    const empty = i.code === 'too_small' || i.code === 'invalid_type';
    out[key] = t(`platform.validation.${key}`, {
      defaultValue: empty ? t('platform.validation.required') : t('platform.validation.invalid'),
    });
  }
  return out;
}

export function platformError(t: Parameters<typeof errorMessage>[0], err: unknown): string {
  if (err instanceof ApiError && err.status === 0) return t('platform.offline');
  return errorMessage(t, err);
}

/**
 * A temporary password, shown ONCE. It lives in the parent's useState only (never in the query
 * cache, a store or storage), so it is gone when the page unmounts or the parent clears it.
 */
export function TempPasswordCard({
  email,
  password,
  expiresAt,
  children,
}: {
  email?: string;
  password: string;
  expiresAt?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      /* clipboard blocked: the password is selectable on screen */
    }
  };
  return (
    <div data-testid="temp-password-card" className="flex flex-col gap-4">
      <Alert tone="warn">{t('platform.temp.warning')}</Alert>
      {email && (
        <p className="text-base text-ink-soft">
          {t('platform.temp.forOwner')} <bdi dir="ltr">{email}</bdi>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <code
          dir="ltr"
          data-testid="temp-password"
          className="min-w-0 flex-1 rounded-2xl border border-sand bg-sand-soft px-4 py-3 text-center text-2xl font-bold tracking-wider select-all"
        >
          {password}
        </code>
        <Button variant="outline" onClick={() => void copy()}>
          {copied ? t('platform.temp.copied') : t('platform.temp.copy')}
        </Button>
      </div>
      {expiresAt && (
        <p className="text-sm text-ink-soft">
          {t('platform.temp.expires', {
            at: new Date(expiresAt).toLocaleString(
              document.documentElement.lang === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn',
              { timeZone: 'Asia/Riyadh' },
            ),
          })}
        </p>
      )}
      {children}
    </div>
  );
}
