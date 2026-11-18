import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api-client';

export function ErrorText({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  const code = error instanceof ApiError ? error.code : 'UNKNOWN';
  return (
    <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-base text-danger">
      {t(`errors.${code}`)}
    </p>
  );
}
