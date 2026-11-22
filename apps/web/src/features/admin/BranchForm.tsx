import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { createBranchBodySchema, updateBranchBodySchema, type BranchAdminDto } from '@diyaf/shared';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { Card } from '../../components/ui/PageHeader';
import { StickyActionBar } from '../../components/ui/StickyActionBar';
import { serverFieldErrors } from '../../lib/errors';
import { fieldErrors } from '../../lib/validation';
import { toast } from '../../stores/toast-store';
import { useBranchWrites } from './data';
import { NameFields, SaveError } from './shared';

const FIELDS = [
  'street',
  'district',
  'city',
  'buildingNo',
  'postalCode',
  'additionalNo',
  'phone',
] as const;
type Field = (typeof FIELDS)[number];

type Values = Record<Field, string> & { nameAr: string; nameEn: string };

const toValues = (b?: BranchAdminDto): Values => ({
  nameAr: b?.nameAr ?? '',
  nameEn: b?.nameEn ?? '',
  street: b?.street ?? '',
  district: b?.district ?? '',
  city: b?.city ?? '',
  buildingNo: b?.buildingNo ?? '',
  postalCode: b?.postalCode ?? '',
  additionalNo: b?.additionalNo ?? '',
  phone: b?.phone ?? '',
});

/**
 * Create / edit one branch (name AR/EN, address, phone, CR). `inline` renders it as a page card
 * with a sticky save bar (a branch-bound admin edits only its own branch); otherwise it is a sheet.
 * `isActive` is never sent from here (deactivate / reactivate are separate, tenant-wide actions).
 */
export function BranchForm({
  branch,
  inline = false,
  onClose,
}: {
  branch?: BranchAdminDto;
  inline?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const writes = useBranchWrites();
  const [v, setV] = useState<Values>(() => toValues(branch));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<unknown>(null);
  const busy = writes.create.isPending || writes.update.isPending;
  const set = (k: keyof Values, val: string) => setV((s) => ({ ...s, [k]: val }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    try {
      if (branch) {
        const p = updateBranchBodySchema.safeParse({ ...v, version: branch.version });
        if (!p.success) return void setErrors(fieldErrors(t, p.error.issues));
        setErrors({});
        await writes.update.mutateAsync({ id: branch.id, body: p.data });
      } else {
        // Omit empty optional fields on create (null server-side).
        const body: Record<string, string> = { nameAr: v.nameAr, nameEn: v.nameEn };
        for (const f of FIELDS) if (v[f].trim() !== '') body[f] = v[f];
        const p = createBranchBodySchema.safeParse(body);
        if (!p.success) return void setErrors(fieldErrors(t, p.error.issues));
        setErrors({});
        await writes.create.mutateAsync(p.data);
      }
      toast.success({ key: branch ? 'branches.updated' : 'branches.created' });
      if (!inline) onClose();
    } catch (err) {
      setSaveError(err);
      setErrors(serverFieldErrors(t, err));
    }
  };

  const body = (
    <form
      id="branch-form"
      onSubmit={(e) => void submit(e)}
      noValidate
      className="flex flex-col gap-4"
    >
      <SaveError
        error={saveError}
        onReload={() => {
          void qc.invalidateQueries({ queryKey: ['branches'] });
          onClose();
        }}
      />
      {branch && (
        <p className="text-sm text-ink-soft">
          {t('branches.code')}:{' '}
          <bdi dir="ltr" className="font-bold text-primary">
            {branch.code}
          </bdi>
        </p>
      )}
      <NameFields
        idPrefix="br"
        nameAr={v.nameAr}
        nameEn={v.nameEn}
        errors={errors}
        autoFocus={!inline}
        onChange={(p) => {
          if (p.nameAr !== undefined) set('nameAr', p.nameAr);
          if (p.nameEn !== undefined) set('nameEn', p.nameEn);
        }}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          id="br-street"
          label={t('settings.street')}
          value={v.street}
          error={errors.street}
          onChange={(e) => set('street', e.target.value)}
        />
        <Input
          id="br-district"
          label={t('settings.district')}
          value={v.district}
          error={errors.district}
          onChange={(e) => set('district', e.target.value)}
        />
        <Input
          id="br-city"
          label={t('settings.city')}
          value={v.city}
          error={errors.city}
          onChange={(e) => set('city', e.target.value)}
        />
        <Input
          id="br-building"
          label={t('settings.buildingNo')}
          dir="ltr"
          inputMode="numeric"
          maxLength={4}
          value={v.buildingNo}
          error={errors.buildingNo}
          onChange={(e) => set('buildingNo', e.target.value)}
        />
        <Input
          id="br-postal"
          label={t('settings.postalCode')}
          dir="ltr"
          inputMode="numeric"
          maxLength={5}
          value={v.postalCode}
          error={errors.postalCode}
          onChange={(e) => set('postalCode', e.target.value)}
        />
        <Input
          id="br-additional"
          label={t('settings.additionalNo')}
          dir="ltr"
          inputMode="numeric"
          maxLength={4}
          value={v.additionalNo}
          error={errors.additionalNo}
          onChange={(e) => set('additionalNo', e.target.value)}
        />
        <Input
          id="br-phone"
          label={t('settings.phone')}
          dir="ltr"
          inputMode="tel"
          value={v.phone}
          error={errors.phone}
          onChange={(e) => set('phone', e.target.value)}
        />
      </div>
    </form>
  );

  if (inline) {
    return (
      <>
        <Card>{body}</Card>
        <StickyActionBar data-testid="save-bar">
          <div className="flex w-full justify-end">
            <Button type="submit" form="branch-form" disabled={busy} className="min-w-40">
              {busy ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </StickyActionBar>
      </>
    );
  }

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      title={t(branch ? 'branches.edit' : 'branches.new')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="branch-form" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}
