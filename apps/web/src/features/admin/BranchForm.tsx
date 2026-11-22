import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { createBranchBodySchema, updateBranchBodySchema, type BranchAdminDto } from '@diyaf/shared';
import { useForm } from '../../components/form/useForm';
import { useUnsavedGuard } from '../../components/form/unsaved-guard';
import { SaveBar } from '../../components/form/SaveBar';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { Card } from '../../components/ui/PageHeader';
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

type Values = Record<Field, string> & { nameAr: string; nameEn: string } & Record<string, unknown>;

// Omit empty optional fields on create (null server-side).
const createBody = (v: Values) => {
  const body: Record<string, string> = { nameAr: v.nameAr, nameEn: v.nameEn };
  for (const f of FIELDS) if (v[f].trim() !== '') body[f] = v[f];
  return body;
};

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
  const [saveError, setSaveError] = useState<unknown>(null);
  const busy = writes.create.isPending || writes.update.isPending;

  const form = useForm<Values>({
    initial: toValues(branch),
    validate: (f) => {
      const parsed = branch
        ? updateBranchBodySchema.safeParse({ ...f, version: branch.version })
        : createBranchBodySchema.safeParse(createBody(f));
      return fieldErrors(t, parsed.error?.issues ?? []);
    },
  });
  const { formRef } = form;
  const guard = useUnsavedGuard(form.dirty);
  const v = form.values;
  const set = (k: Field | 'nameAr' | 'nameEn', val: string) => form.set(k, val);
  const blur = (k: Field | 'nameAr' | 'nameEn') => form.onBlur(k);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if (inline && !form.dirty) return;
    if (!form.submit()) return;
    try {
      if (branch) {
        const p = updateBranchBodySchema.parse({ ...v, version: branch.version });
        await writes.update.mutateAsync({ id: branch.id, body: p });
      } else {
        await writes.create.mutateAsync(createBranchBodySchema.parse(createBody(v)));
      }
      toast.success({ key: branch ? 'branches.updated' : 'branches.created' });
      if (inline) form.commit();
      else onClose();
    } catch (err) {
      setSaveError(err);
      form.setServerErrors(serverFieldErrors(t, err));
    }
  };

  const body = (
    <form
      id="branch-form"
      ref={formRef}
      onSubmit={(e) => void submit(e)}
      noValidate
      className="flex flex-col gap-4"
    >
      {!inline && (
        <SaveError
          error={saveError}
          onReload={() => {
            void qc.invalidateQueries({ queryKey: ['branches'] });
            onClose();
          }}
        />
      )}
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
        errors={{ nameAr: form.error('nameAr') ?? '', nameEn: form.error('nameEn') ?? '' }}
        autoFocus={!inline}
        onBlur={(f) => blur(f)()}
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
          error={form.error('street')}
          onBlur={blur('street')}
          onChange={(e) => set('street', e.target.value)}
        />
        <Input
          id="br-district"
          label={t('settings.district')}
          value={v.district}
          error={form.error('district')}
          onBlur={blur('district')}
          onChange={(e) => set('district', e.target.value)}
        />
        <Input
          id="br-city"
          label={t('settings.city')}
          value={v.city}
          error={form.error('city')}
          onBlur={blur('city')}
          onChange={(e) => set('city', e.target.value)}
        />
        <Input
          id="br-building"
          normalize="id"
          maxDigits={4}
          label={t('settings.buildingNo')}
          dir="ltr"
          inputMode="numeric"
          value={v.buildingNo}
          error={form.error('buildingNo')}
          onBlur={blur('buildingNo')}
          onChange={(e) => set('buildingNo', e.target.value)}
        />
        <Input
          id="br-postal"
          normalize="id"
          maxDigits={5}
          label={t('settings.postalCode')}
          dir="ltr"
          inputMode="numeric"
          value={v.postalCode}
          error={form.error('postalCode')}
          onBlur={blur('postalCode')}
          onChange={(e) => set('postalCode', e.target.value)}
        />
        <Input
          id="br-additional"
          normalize="id"
          maxDigits={4}
          label={t('settings.additionalNo')}
          dir="ltr"
          inputMode="numeric"
          value={v.additionalNo}
          error={form.error('additionalNo')}
          onBlur={blur('additionalNo')}
          onChange={(e) => set('additionalNo', e.target.value)}
        />
        <Input
          id="br-phone"
          normalize="phone"
          label={t('settings.phone')}
          dir="ltr"
          inputMode="tel"
          value={v.phone}
          error={form.error('phone')}
          onBlur={blur('phone')}
          onChange={(e) => set('phone', e.target.value)}
        />
      </div>
    </form>
  );

  if (inline) {
    return (
      <>
        <Card>{body}</Card>
        <SaveBar
          formId="branch-form"
          layout="form"
          dirty={form.dirty}
          saving={busy}
          onDiscard={form.reset}
          error={
            saveError ? (
              <SaveError
                error={saveError}
                onReload={() => {
                  // Inline: refetch, then remount (onClose) so the form shows the server's values.
                  void qc.invalidateQueries({ queryKey: ['branches'] }).then(onClose);
                }}
              />
            ) : undefined
          }
        />
      </>
    );
  }

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      guard={guard}
      title={t(branch ? 'branches.edit' : 'branches.new')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="branch-form" busy={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}
