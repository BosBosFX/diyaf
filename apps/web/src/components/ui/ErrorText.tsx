import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../lib/errors';

export function ErrorText({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-base text-danger">
      {errorMessage(t, error)}
    </p>
  );
}
