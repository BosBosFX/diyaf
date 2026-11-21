import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { createItemBodySchema, updateItemBodySchema } from '@diyaf/shared';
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
  const [categoryId, setCategoryId] = useState(
    item?.categoryId ?? defaultCategoryId ?? categories[0]?.id ?? '',
  );
  const [nameAr, setNameAr] = useState(item?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(item?.nameEn ?? '');
  const [descAr, setDescAr] = useState(item?.descriptionAr ?? '');
  const [descEn, setDescEn] = useState(item?.descriptionEn ?? '');
  const [price, setPrice] = useState<number | null>(item?.price ?? null);
  const [imageUrl, setImageUrl] = useState<string | null>(item?.imageUrl ?? null);
  const [stationId, setStationId] = useState(item?.stationId ?? '');
  const [sku, setSku] = useState(item?.sku ?? '');
  const [isActive, setIsActive] = useState(item?.isActive ?? true);
  const [links, setLinks] = useState<ItemModifierGroupLink[]>(item?.modifierGroups ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<unknown>(null);

  const busy = writes.create.isPending || writes.update.isPending || setGroups.isPending;

  const showInvalid = (fe: Record<string, string>) => {
    if (!categoryId) fe.categoryId = t('validation.required');
    setErrors(fe);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if (!categoryId) return void showInvalid({});
    const common = {
      categoryId,
      nameAr,
      nameEn,
      price: price ?? Number.NaN,
      stationId: stationId || null,
    };
    let saved: ItemAdminDto;
    try {
      if (current) {
        const parsed = updateItemBodySchema.safeParse({
          ...common,
          version: current.version,
          descriptionAr: descAr,
          descriptionEn: descEn,
          imageUrl,
          sku,
          isActive,
        });
        if (!parsed.success) return void showInvalid(fieldErrors(t, parsed.error.issues));
        setErrors({});
        saved = await writes.update.mutateAsync({ id: current.id, body: parsed.data });
      } else {
        const parsed = createItemBodySchema.safeParse({
          ...common,
          descriptionAr: descAr || undefined,
          descriptionEn: descEn || undefined,
          imageUrl: imageUrl ?? undefined,
          sku: sku || undefined,
          isActive,
        });
        if (!parsed.success) return void showInvalid(fieldErrors(t, parsed.error.issues));
        setErrors({});
        saved = await writes.create.mutateAsync(parsed.data);
        setCurrent(saved);
      }
      if (!sameLinks(links, saved.modifierGroups)) {
        await setGroups.mutateAsync({ id: saved.id, groups: links });
      }
      toast.success({ key: item ? 'items.updated' : 'items.created' });
      onClose();
    } catch (err) {
      setSaveError(err);
      setErrors(serverFieldErrors(t, err));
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
      title={t(item ? 'items.edit' : 'items.new')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="item-form" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="item-form"
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <SaveError error={saveError} onReload={() => void reload()} />
        <Select
          id="i-category"
          label={t('items.category')}
          value={categoryId}
          error={errors.categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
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
            value={nameAr}
            error={errors.nameAr}
            onChange={(e) => setNameAr(e.target.value)}
          />
          <Input
            id="i-nameEn"
            label={t('fields.nameEn')}
            dir="ltr"
            lang="en"
            maxLength={80}
            value={nameEn}
            error={errors.nameEn}
            onChange={(e) => setNameEn(e.target.value)}
          />
          <Textarea
            id="i-descAr"
            label={t('items.descriptionAr')}
            dir="rtl"
            lang="ar"
            maxLength={500}
            value={descAr}
            error={errors.descriptionAr}
            onChange={(e) => setDescAr(e.target.value)}
          />
          <Textarea
            id="i-descEn"
            label={t('items.descriptionEn')}
            dir="ltr"
            lang="en"
            maxLength={500}
            value={descEn}
            error={errors.descriptionEn}
            onChange={(e) => setDescEn(e.target.value)}
          />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <MoneyInput
            id="i-price"
            label={t('items.price')}
            hint={t('items.priceHint')}
            value={price}
            onChange={setPrice}
            error={errors.price}
          />
          <Input
            id="i-sku"
            label={t('items.sku')}
            dir="ltr"
            maxLength={40}
            value={sku}
            error={errors.sku}
            onChange={(e) => setSku(e.target.value)}
          />
        </div>
        <Select
          id="i-station"
          label={t('items.station')}
          value={stationId}
          error={errors.stationId}
          onChange={(e) => setStationId(e.target.value)}
        >
          <option value="">{t('items.noStation')}</option>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {nameOf(s)}
            </option>
          ))}
        </Select>
        <ImageUpload label={t('items.image')} value={imageUrl} onChange={setImageUrl} />
        <GroupPicker groups={groups} value={links} onChange={setLinks} />
        <Switch checked={isActive} onChange={setIsActive} label={t('common.active')} />
      </form>
    </Dialog>
  );
}
