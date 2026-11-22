import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { createCategoryBodySchema, updateCategoryBodySchema } from '@diyaf/shared';
import { useForm } from '../../components/form/useForm';
import { useUnsavedGuard } from '../../components/form/unsaved-guard';
import { PrimaryAction } from '../../components/ui/Fab';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { ImageUpload } from '../../components/ui/ImageUpload';
import { Input } from '../../components/ui/Input';
import { Switch } from '../../components/ui/Switch';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { Badge } from '../../components/ui/Badge';
import { errorMessage, serverFieldErrors } from '../../lib/errors';
import { fieldErrors } from '../../lib/validation';
import type { CategoryDto } from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { AvailabilityToggle, PickBranchHint, useMenuAccess } from './availability';
import { adminKeys, useCategories, useCategoryWrites } from './data';
import {
  DeleteDialog,
  LoadState,
  nextSortOrder,
  NameFields,
  RowActions,
  SaveError,
  useDeleteFlow,
  useName,
  useOtherName,
} from './shared';
import { useQueryClient } from '@tanstack/react-query';

export const CATEGORY_COLORS = [
  '#0B6653',
  '#D9B779',
  '#B3261E',
  '#2F6DB5',
  '#8A5A9E',
  '#E08A1E',
  '#4C9A2A',
  '#6B7B7B',
];

export function CategoriesPanel() {
  const { t } = useTranslation();
  const nameOf = useName();
  const otherOf = useOtherName();
  const q = useCategories();
  const writes = useCategoryWrites();
  const access = useMenuAccess();
  const ro = access.readOnly;
  const [editing, setEditing] = useState<CategoryDto | 'new' | null>(null);
  const del = useDeleteFlow<CategoryDto>(writes.remove, 'categories.deleted');

  const toggle = async (c: CategoryDto, isActive: boolean) => {
    try {
      await writes.update.mutateAsync({ id: c.id, body: { version: c.version, isActive } });
    } catch (err) {
      toast.error((t) => errorMessage(t, err));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {!ro && (
        <div className="flex justify-end max-md:contents">
          <PrimaryAction
            label={t('categories.new')}
            onClick={() => setEditing('new')}
            hideOnPhone={q.data?.length === 0}
          />
        </div>
      )}
      <PickBranchHint access={access} />
      {ro && (
        <p className="rounded-2xl bg-sand-soft px-4 py-3 text-base text-ink">
          {t('menu.readOnlyHint')}
        </p>
      )}
      <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.length === 0 && (
        <EmptyState
          title={t('categories.emptyTitle')}
          body={t('categories.emptyBody')}
          action={
            ro ? undefined : (
              <Button onClick={() => setEditing('new')}>{t('categories.new')}</Button>
            )
          }
        />
      )}
      {q.data && q.data.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>{t('fields.name')}</Th>
              <Th>{t('categories.color')}</Th>
              <Th>{t('fields.sortOrder')}</Th>
              <Th>{t('common.active')}</Th>
              {access.showToggles && (
                <Th>{t('availability.column', { branch: access.branchName })}</Th>
              )}
              <Th>
                <span className="sr-only">{t('common.actions')}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((c) => (
              <Tr key={c.id}>
                <Td>
                  <div className="flex items-center gap-3">
                    <div className="size-12 shrink-0 overflow-hidden rounded-2xl bg-primary-soft">
                      {c.imageUrl && (
                        <img src={c.imageUrl} alt="" className="size-full object-cover" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-lg font-medium">{nameOf(c)}</div>
                      <div className="truncate text-sm text-ink-soft">{otherOf(c)}</div>
                    </div>
                  </div>
                </Td>
                <Td>
                  {c.color ? (
                    <span
                      className="inline-block size-8 rounded-full border border-line"
                      style={{ background: c.color }}
                      role="img"
                      aria-label={c.color}
                    />
                  ) : (
                    <Badge>{t('common.none')}</Badge>
                  )}
                </Td>
                <Td>
                  <bdi dir="ltr">{c.sortOrder}</bdi>
                </Td>
                <Td>
                  <Switch
                    hideLabel
                    label={`${t('common.active')}: ${nameOf(c)}`}
                    checked={c.isActive}
                    disabled={ro}
                    onChange={(v) => void toggle(c, v)}
                  />
                </Td>
                {access.showToggles && (
                  <Td>
                    <AvailabilityToggle hideLabel access={access} categoryId={c.id} />
                  </Td>
                )}
                <Td>
                  {!ro && (
                    <RowActions
                      onEdit={() => setEditing(c)}
                      onDelete={() => del.ask(c)}
                      editLabel={`${t('common.edit')}: ${nameOf(c)}`}
                      deleteLabel={`${t('common.delete')}: ${nameOf(c)}`}
                    />
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {!ro && editing && (
        <CategoryForm
          key={editing === 'new' ? 'new' : editing.id}
          category={editing === 'new' ? undefined : editing}
          nextSort={nextSortOrder(q.data ?? [])}
          onClose={() => setEditing(null)}
        />
      )}
      <DeleteDialog
        flow={del}
        title={t('categories.deleteTitle')}
        body={t('categories.deleteBody', { name: del.target ? nameOf(del.target) : '' })}
      />
    </div>
  );
}

interface CategoryValues extends Record<string, unknown> {
  nameAr: string;
  nameEn: string;
  color: string | null;
  imageUrl: string | null;
  sortOrder: string;
  isActive: boolean;
}

const basePayload = (v: CategoryValues) => ({
  nameAr: v.nameAr,
  nameEn: v.nameEn,
  color: v.color,
  imageUrl: v.imageUrl,
  sortOrder: /^\d{1,7}$/.test(v.sortOrder.trim()) ? Number(v.sortOrder) : Number.NaN,
  isActive: v.isActive,
});
const createPayload = (v: CategoryValues) => ({
  ...basePayload(v),
  color: v.color ?? undefined,
  imageUrl: v.imageUrl ?? undefined,
});

function CategoryForm({
  category,
  nextSort,
  onClose,
}: {
  category?: CategoryDto;
  nextSort: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const writes = useCategoryWrites();
  const [saveError, setSaveError] = useState<unknown>(null);
  const form = useForm<CategoryValues>({
    initial: {
      nameAr: category?.nameAr ?? '',
      nameEn: category?.nameEn ?? '',
      color: category?.color ?? null,
      imageUrl: category?.imageUrl ?? null,
      sortOrder: String(category?.sortOrder ?? nextSort),
      isActive: category?.isActive ?? true,
    },
    validate: (v) =>
      fieldErrors(
        t,
        (category
          ? updateCategoryBodySchema.safeParse({ ...basePayload(v), version: category.version })
          : createCategoryBodySchema.safeParse(createPayload(v))
        ).error?.issues ?? [],
      ),
  });
  const { formRef } = form;
  const guard = useUnsavedGuard(form.dirty);
  const v = form.values;
  const busy = writes.create.isPending || writes.update.isPending;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if (!form.submit()) return;
    try {
      if (category) {
        const parsed = updateCategoryBodySchema.parse({
          ...basePayload(v),
          version: category.version,
        });
        await writes.update.mutateAsync({ id: category.id, body: parsed });
      } else {
        await writes.create.mutateAsync(createCategoryBodySchema.parse(createPayload(v)));
      }
      toast.success({ key: category ? 'categories.updated' : 'categories.created' });
      onClose();
    } catch (err) {
      setSaveError(err);
      form.setServerErrors(serverFieldErrors(t, err));
    }
  };

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      guard={guard}
      title={t(category ? 'categories.edit' : 'categories.new')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="category-form" busy={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="category-form"
        ref={formRef}
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <SaveError
          error={saveError}
          onReload={() => {
            void qc.invalidateQueries({ queryKey: adminKeys.categories });
            onClose();
          }}
        />
        <NameFields
          idPrefix="c"
          nameAr={v.nameAr}
          nameEn={v.nameEn}
          errors={{ nameAr: form.error('nameAr') ?? '', nameEn: form.error('nameEn') ?? '' }}
          autoFocus
          onBlur={(f) => form.onBlur(f)()}
          onChange={(p) => {
            if (p.nameAr !== undefined) form.set('nameAr', p.nameAr);
            if (p.nameEn !== undefined) form.set('nameEn', p.nameEn);
          }}
        />
        <div>
          <span className="mb-1 block text-base font-medium">{t('categories.color')}</span>
          <div
            role="radiogroup"
            aria-label={t('categories.color')}
            className="flex flex-wrap gap-2"
          >
            {CATEGORY_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={v.color === c}
                aria-label={c}
                onClick={() => form.set('color', c)}
                style={{ background: c }}
                className={`size-12 rounded-full border-4 ${v.color === c ? 'border-ink' : 'border-white shadow'}`}
              />
            ))}
            <Button
              variant="ghost"
              onClick={() => form.set('color', null)}
              disabled={v.color === null}
            >
              {t('common.clear')}
            </Button>
          </div>
          {form.error('color') && <p className="mt-1 text-sm text-danger">{form.error('color')}</p>}
        </div>
        <ImageUpload
          label={t('categories.image')}
          value={v.imageUrl}
          onChange={(u) => form.set('imageUrl', u)}
          note={v.imageUrl !== (category?.imageUrl ?? null) ? t('image.saveNote') : undefined}
        />
        <Input
          id="c-sort"
          normalize="integer"
          maxDigits={7}
          label={t('fields.sortOrder')}
          hint={t('fields.sortOrderHint')}
          dir="ltr"
          inputMode="numeric"
          wrapperClassName="max-w-40"
          value={v.sortOrder}
          error={form.error('sortOrder')}
          onBlur={form.onBlur('sortOrder')}
          onChange={(e) => form.set('sortOrder', e.target.value)}
        />
        <Switch
          checked={v.isActive}
          onChange={(a) => form.set('isActive', a)}
          label={t('common.active')}
        />
      </form>
    </Dialog>
  );
}
