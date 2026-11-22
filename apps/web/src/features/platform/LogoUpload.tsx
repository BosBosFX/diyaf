import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UPLOAD_ACCEPT, UPLOAD_MAX_BYTES_DEFAULT } from '@diyaf/shared';
import type { PlatformTenantDetail } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { platformApi } from '../../lib/platform-api';
import { platformError } from './shared';

/** Logo upload for an existing tenant (POST /platform/tenants/:id/logo). */
export function LogoUpload({
  tenantId,
  logoUrl,
  onDone,
}: {
  tenantId: string;
  logoUrl: string | null;
  onDone: (t: PlatformTenantDetail) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > UPLOAD_MAX_BYTES_DEFAULT) {
      setError(
        t('adminErrors.upload.too_large', { mb: Math.round(UPLOAD_MAX_BYTES_DEFAULT / 1048576) }),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(await platformApi.uploadLogo(tenantId, file));
    } catch (err) {
      setError(platformError(t, err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        {logoUrl ? (
          <img
            src={logoUrl}
            alt={t('platform.logo.alt')}
            className="size-20 rounded-2xl border border-line bg-white object-contain"
          />
        ) : (
          <div className="grid size-20 place-items-center rounded-2xl border border-dashed border-sand text-sm text-ink-soft">
            {t('platform.logo.none')}
          </div>
        )}
        <input
          ref={input}
          type="file"
          accept={UPLOAD_ACCEPT}
          hidden
          data-testid="logo-input"
          onChange={(e) => void pick(e.target.files?.[0])}
        />
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {busy
            ? t('platform.logo.uploading')
            : logoUrl
              ? t('platform.logo.replace')
              : t('platform.logo.upload')}
        </Button>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
    </div>
  );
}
