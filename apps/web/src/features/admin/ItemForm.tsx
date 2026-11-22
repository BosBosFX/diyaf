import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { createItemBodySchema, updateItemBodySchema } from '@diyaf/shared';
import { useForm } from '../../components/form/useForm';
import { useUnsavedGuard } from '../../components/form/unsaved-guard';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { ImageUpload } from '../../components/ui/ImageUpload';
import { Input, Textarea } from '../../components/ui/Input';
import { MoneyInput } from '../../components/ui/MoneyInput';
import { Select } from '../../components/ui/Select';
import { Switch } from '../../components/ui/Switch';
import { serverFieldErrors } from '../../lib/errors';
import { fieldErrors } from '../../lib/validation';
import type {
  CategoryDto,
  ItemAdminDto,
  ItemModifierGroupLink,
  ModifierGroupAdminDto,
  StationDto,
} from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { adminKeys, useItemWrites, useSetItemGroups } from './data';
import { GroupPicker } from './GroupPicker';
import { SaveError, useName } from './shared';

const sameLinks = (a: ItemModifierGroupLink[], b: ItemModifierGroupLink[]) => {
  const k = (l: ItemModifierGroupLink[]) =>
    [...l]
      .sort((x, y) => x.sortOrder - y.sortOrder)
      .map((x) => x.groupId)
      .join(',');
  return k(a) === k(b);
};

interface ItemValues extends Record<string, unknown> {
  categoryId: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  price: number | null;
  imageUrl: string | null;
  stationId: string;
  sku: string;
  isActive: boolean;
  links: ItemModifierGroupLink[];
}

const commonPayload = (v: ItemValues) => ({
  categoryId: v.categoryId,
  nameAr: v.nameAr,
  nameEn: v.nameEn,
  price: v.price ?? Number.NaN,
  stationId: v.stationId || null,
});
const createPayload = (v: ItemValues) => ({
  ...commonPayload(v),
  descriptionAr: v.descriptionAr || undefined,
  descriptionEn: v.descriptionEn || undefined,
  imageUrl: v.imageUrl ?? undefined,
  sku: v.sku || undefined,
  isActive: v.isActive,
});
const updatePayload = (v: ItemValues, current: ItemAdminDto) => ({
  ...commonPayload(v),
  version: current.version,
  descriptionAr: v.descriptionAr,
  descriptionEn: v.descriptionEn,
  imageUrl: v.imageUrl,
  sku: v.sku,
  isActive: v.isActive,
});

export function ItemForm({
  item,
  defaultCategoryId,
  categories,
  stations,
  groups,
  onClose,
}: {
  /** undefined → create */
  item?: ItemAdminDto;
  defaultCategoryId?: string;
  categories: CategoryDto[];
  stations: StationDto[];
  groups: ModifierGroupAdminDto[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const qc = useQueryClient();
  const writes = useItemWrites();
  const setGroups = useSetItemGroups();

  // After a create whose group link step failed we keep the new row so a retry updates it.
  const [current, setCurrent] = useState<ItemAdminDto | undefined>(item);
  const [saveError, setSaveError] = useState<unknown>(null);

  const form = useForm<ItemValues>({
    initial: {
      categoryId: item?.categoryId ?? defaultCategoryId ?? categories[0]?.id ?? '',
      nameAr: item?.nameAr ?? '',
      nameEn: item?.nameEn ?? '',
      descriptionAr: item?.descriptionAr ?? '',
      descriptionEn: item?.descriptionEn ?? '',
      price: item?.price ?? null,
      imageUrl: item?.imageUrl ?? null,
      stationId: item?.stationId ?? '',
      sku: item?.sku ?? '',
      isActive: item?.isActive ?? true,
      links: item?.modifierGroups ?? [],
    },
    validate: (v) => {
      const fe: Record<string, string> = {};
      const parsed = current
        ? updateItemBodySchema.safeParse(updatePayload(v, current))
        : createItemBodySchema.safeParse(createPayload(v));
      if (!parsed.success) Object.assign(fe, fieldErrors(t, parsed.error.issues));
      if (!v.categoryId) fe.categoryId = t('validation.required');
      return fe;
    },
  });
  const { formRef } = form;
  const guard = useUnsavedGuard(form.dirty);
  const v = form.values;

  const busy = writes.create.isPending || writes.update.isPending || setGroups.isPending;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if (!form.submit()) return;
    let saved: ItemAdminDto;
    try {
      if (current) {
        const parsed = updateItemBodySchema.parse(updatePayload(v, current));
        saved = await writes.update.mutateAsync({ id: current.id, body: parsed });
      } else {
        const parsed = createItemBodySchema.parse(createPayload(v));
        saved = await writes.create.mutateAsync(parsed);
        setCurrent(saved);
      }
      if (!sameLinks(v.links, saved.modifierGroups)) {
        await setGroups.mutateAsync({ id: saved.id, groups: v.links });
      }
      toast.success({ key: item ? 'items.updated' : 'items.created' });
      onClose();
    } catch (err) {
      setSaveError(err);
      form.setServerErrors(serverFieldErrors(t, err));
    }
  };

  const reload = async () => {
    await qc.invalidateQueries({ queryKey: adminKeys.items });
    onClose();
  };

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      guard={guard}
      title={t(item ? 'items.edit' : 'items.new')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="item-form" busy={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="item-form"
        ref={formRef}
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <SaveError error={saveError} onReload={() => void reload()} />
        <Select
          id="i-category"
          label={t('items.category')}
          value={v.categoryId}
          error={form.error('categoryId')}
          onBlur={form.onBlur('categoryId')}
          onChange={(e) => form.set('categoryId', e.target.value)}
        >
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {nameOf(c)}
            </option>
          ))}
        </Select>
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            id="i-nameAr"
            label={t('fields.nameAr')}
            dir="rtl"
            lang="ar"
            maxLength={80}
            value={v.nameAr}
            error={form.error('nameAr')}
            onBlur={form.onBlur('nameAr')}
            onChange={(e) => form.set('nameAr', e.target.value)}
          />
          <Input
            id="i-nameEn"
            label={t('fields.nameEn')}
            dir="ltr"
            lang="en"
            maxLength={80}
            value={v.nameEn}
            error={form.error('nameEn')}
            onBlur={form.onBlur('nameEn')}
            onChange={(e) => form.set('nameEn', e.target.value)}
          />
          <Textarea
            id="i-descAr"
            label={t('items.descriptionAr')}
            dir="rtl"
            lang="ar"
            maxLength={500}
            value={v.descriptionAr}
            error={form.error('descriptionAr')}
            onBlur={form.onBlur('descriptionAr')}
            onChange={(e) => form.set('descriptionAr', e.target.value)}
          />
          <Textarea
            id="i-descEn"
            label={t('items.descriptionEn')}
            dir="ltr"
            lang="en"
            maxLength={500}
            value={v.descriptionEn}
            error={form.error('descriptionEn')}
            onBlur={form.onBlur('descriptionEn')}
            onChange={(e) => form.set('descriptionEn', e.target.value)}
          />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <MoneyInput
            id="i-price"
            label={t('items.price')}
            hint={t('items.priceHint')}
            value={v.price}
            onChange={(p) => form.set('price', p)}
            onBlur={form.onBlur('price')}
            error={form.error('price')}
          />
          <Input
            id="i-sku"
            label={t('items.sku')}
            dir="ltr"
            maxLength={40}
            value={v.sku}
            error={form.error('sku')}
            onBlur={form.onBlur('sku')}
            onChange={(e) => form.set('sku', e.target.value)}
          />
        </div>
        <Select
          id="i-station"
          label={t('items.station')}
          value={v.stationId}
          error={form.error('stationId')}
          onBlur={form.onBlur('stationId')}
          onChange={(e) => form.set('stationId', e.target.value)}
        >
          <option value="">{t('items.noStation')}</option>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {nameOf(s)}
            </option>
          ))}
        </Select>
        <ImageUpload
          label={t('items.image')}
          value={v.imageUrl}
          onChange={(u) => form.set('imageUrl', u)}
          note={v.imageUrl !== (item?.imageUrl ?? null) ? t('image.saveNote') : undefined}
        />
        <GroupPicker groups={groups} value={v.links} onChange={(l) => form.set('links', l)} />
        <Switch
          checked={v.isActive}
          onChange={(a) => form.set('isActive', a)}
          label={t('common.active')}
        />
      </form>
    </Dialog>
  );
}
