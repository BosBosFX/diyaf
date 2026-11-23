import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { setAiProviderKeyBodySchema, type AiProviderDto } from '@diyaf/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { ApiError } from '../../lib/api-client';
import { platformAiApi } from './ai-api';
import { platformError } from './shared';
import { applyProvider } from './ai-cache';

/**
 * The provider key never lives anywhere but this form's local state (ARCHITECTURE §21.9): the
 * inner form unmounts when the dialog closes, the value is cleared right after submit, the
 * input is password-type, never pre-filled, and the call is not a TanStack mutation (those keep
 * their variables in a cache). Errors never echo the key.
 */
function KeyForm({ provider, onDone }: { provider: AiProviderDto; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [apiKey, setApiKey] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = setAiProviderKeyBodySchema.safeParse({ apiKey });
    if (!parsed.success) {
      setFieldError(t('platform.ai.key.invalid'));
      return;
    }
    setFieldError(null);
    setError(null);
    setBusy(true);
    try {
      const res = await platformAiApi.setKey(provider.id, parsed.data.apiKey);
      applyProvider(qc, res);
      void qc.invalidateQueries({ queryKey: ['platform', 'audit'] });
      setApiKey('');
      onDone();
    } catch (err) {
      setApiKey('');
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const unsupported = error instanceof ApiError && error.code === 'VALIDATION_FAILED';
  return (
    <form
      id="ai-key-form"
      noValidate
      autoComplete="off"
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
    >
      <p className="text-base text-ink-soft">{t('platform.ai.key.body', { name: provider.name })}</p>
      <Input
        id="ai-key-input"
        label={t('platform.ai.key.label')}
        hint={t('platform.ai.key.hint')}
        type="password"
        dir="ltr"
        autoComplete="new-password"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore="true"
        value={apiKey}
        error={fieldError}
        onChange={(e) => setApiKey(e.target.value)}
      />
      {error != null && (
        <Alert tone="danger">
          {unsupported ? t('platform.ai.errors.key_not_supported') : platformError(t, error)}
        </Alert>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        <Button type="submit" busy={busy} disabled={apiKey === ''} data-testid="ai-key-save">
          {busy ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </form>
  );
}

export function AiKeyDialog({
  provider,
  onClose,
}: {
  /** null = closed. */
  provider: AiProviderDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={provider !== null}
      onClose={onClose}
      title={
        provider?.key.set ? t('platform.ai.key.replaceTitle') : t('platform.ai.key.setTitle')
      }
      data-testid="ai-key-dialog"
    >
      {provider && <KeyForm provider={provider} onDone={onClose} />}
    </Dialog>
  );
}
