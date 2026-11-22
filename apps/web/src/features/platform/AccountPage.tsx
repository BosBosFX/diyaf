import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { PageHeader, Card } from '../../components/ui/PageHeader';
import { toast } from '../../stores/toast-store';
import { platformApi } from '../../lib/platform-api';
import { usePlatformAuthStore } from '../../stores/platform-auth-store';
import { platformError } from './shared';

export function AccountPage() {
  const { t } = useTranslation();
  const admin = usePlatformAuthStore((s) => s.admin);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v: Record<string, string> = {};
    if (!cur) v.cur = t('platform.validation.required');
    if (next.length < 12 || next.length > 72) v.next = t('platform.account.rule');
    else if (next === cur) v.next = t('platform.account.same');
    if (again !== next) v.again = t('platform.account.mismatch');
    setErrs(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError(null);
    try {
      await platformApi.changePassword({ currentPassword: cur, newPassword: next });
      toast.success({ key: 'platform.account.done' });
      setCur('');
      setNext('');
      setAgain('');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={t('platform.account.title')} subtitle={admin?.email} />
      <Card title={t('platform.account.changePassword')} className="max-w-lg">
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <Input
            id="cur"
            type="password"
            dir="ltr"
            autoComplete="current-password"
            label={t('platform.account.current')}
            value={cur}
            error={errs.cur}
            onChange={(e) => setCur(e.target.value)}
          />
          <Input
            id="new"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            label={t('platform.account.new')}
            hint={t('platform.account.rule')}
            value={next}
            error={errs.next}
            onChange={(e) => setNext(e.target.value)}
          />
          <Input
            id="again"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            label={t('platform.account.confirm')}
            value={again}
            error={errs.again}
            onChange={(e) => setAgain(e.target.value)}
          />
          {error != null && <Alert tone="danger">{platformError(t, error)}</Alert>}
          <Button type="submit" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </form>
      </Card>
    </>
  );
}
