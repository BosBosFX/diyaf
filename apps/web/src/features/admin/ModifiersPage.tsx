import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  createModifierBodySchema,
  createModifierGroupBodySchema,
  modifierGroupSelectionIssue,
  updateModifierBodySchema,
  updateModifierGroupBodySchema,
  MODIFIER_SELECTIONS,
} from '@diyaf/shared';
import type { ModifierSelection } from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input } from '../../components/ui/Input';
import { MoneyInput } from '../../components/ui/MoneyInput';
import { Card, PageHeader } from '../../components/ui/PageHeader';
import { Switch } from '../../components/ui/Switch';
import { errorMessage, serverFieldErrors } from '../../lib/errors';
import { fieldErrors } from '../../lib/validation';
import type { ModifierDto, ModifierGroupAdminDto } from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { adminKeys, useGroupWrites, useModifierGroups, useModifierWrites } from './data';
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

export function ModifiersPage() {
  const { t } = useTranslation();
  const nameOf = useName();
  const q = useModifierGroups();
  const groupWrites = useGroupWrites();
  const [editing, setEditing] = useState<ModifierGroupAdminDto | 'new' | null>(null);
  const del = useDeleteFlow<ModifierGroupAdminDto>(groupWrites.remove, 'modifiers.deleted');

  return (
    <div>
      <PageHeader
        title={t('pages.modifiers')}
        subtitle={t('modifiers.subtitle')}
        primaryAction={{
          label: t('modifiers.newGroup'),
          onClick: () => setEditing('new'),
          hideOnPhone: q.data?.length === 0,
        }}
      />
      <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.length === 0 && (
        <EmptyState
          title={t('modifiers.emptyTitle')}
          body={t('modifiers.emptyBody')}
          action={<Button onClick={() => setEditing('new')}>{t('modifiers.newGroup')}</Button>}
        />
      )}
      <div className="flex flex-col gap-5">
        {q.data?.map((g) => (
          <GroupCard
            key={g.id}
            group={g}
            onEdit={() => setEditing(g)}
            onDelete={() => del.ask(g)}
          />
        ))}
      </div>
      {editing && (
        <GroupForm
          key={editing === 'new' ? 'new' : editing.id}
          group={editing === 'new' ? undefined : editing}
          nextSort={nextSortOrder(q.data ?? [])}
          onClose={() => setEditing(null)}
        />
      )}
      <DeleteDialog
        flow={del}
        title={t('modifiers.deleteTitle')}
        body={t('modifiers.deleteBody', {
          name: del.target ? nameOf(del.target) : '',
          n: del.target?.itemCount ?? 0,
        })}
      />
    </div>
  );
}

function GroupCard({
  group,
  onEdit,
  onDelete,
}: {
  group: ModifierGroupAdminDto;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const otherOf = useOtherName();
  const [adding, setAdding] = useState(false);
  const modWrites = useModifierWrites();
  const modDel = useDeleteFlow<ModifierDto>(modWrites.remove, 'modifiers.optionDeleted');

  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold">{nameOf(group)}</h2>
          <p className="text-sm text-ink-soft">{otherOf(group)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge tone="green">{t(`modifiers.selection.${group.selection}`)}</Badge>
            <Badge tone="sand">
              {t('modifiers.range', { min: group.minSelect, max: group.maxSelect })}
            </Badge>
            <Badge>{t('modifiers.itemCount', { n: group.itemCount })}</Badge>
          </div>
        </div>
        <RowActions
          onEdit={onEdit}
          onDelete={onDelete}
          editLabel={`${t('common.edit')}: ${nameOf(group)}`}
          deleteLabel={`${t('common.delete')}: ${nameOf(group)}`}
        />
      </div>

      <ul className="mt-4 flex flex-col divide-y divide-line/70 rounded-2xl border border-line">
        {group.modifiers.length === 0 && !adding && (
          <li className="px-4 py-4 text-ink-soft">{t('modifiers.noOptions')}</li>
        )}
        {group.modifiers.map((m) => (
          <ModifierRow key={m.id} modifier={m} onDelete={() => modDel.ask(m)} />
        ))}
        {adding && (
          <li className="bg-ivory/60 p-4">
            <ModifierEditor
              groupId={group.id}
              nextSort={nextSortOrder(group.modifiers)}
              onDone={() => setAdding(false)}
            />
          </li>
        )}
      </ul>
      {!adding && (
        <Button variant="secondary" className="mt-3" onClick={() => setAdding(true)}>
          {t('modifiers.addOption')}
        </Button>
      )}
      <DeleteDialog
        flow={modDel}
        title={t('modifiers.deleteOptionTitle')}
        body={t('modifiers.deleteOptionBody', {
          name: modDel.target ? nameOf(modDel.target) : '',
        })}
      />
    </Card>
  );
}

function ModifierRow({ modifier: m, onDelete }: { modifier: ModifierDto; onDelete: () => void }) {
  const { t } = useTranslation();
  const nameOf = useName();
  const otherOf = useOtherName();
  const writes = useModifierWrites();
  const [editing, setEditing] = useState(false);

  const toggle = async (patch: { isActive?: boolean; isDefault?: boolean }) => {
    try {
      await writes.update.mutateAsync({ id: m.id, body: { version: m.version, ...patch } });
    } catch (err) {
      toast.error((t) => errorMessage(t, err));
    }
  };

  if (editing) {
    return (
      <li className="bg-ivory/60 p-4">
        <ModifierEditor modifier={m} onDone={() => setEditing(false)} />
      </li>
    );
  }
  return (
    <li className={`flex flex-wrap items-center gap-3 px-4 py-2 ${m.isActive ? '' : 'opacity-60'}`}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-medium">{nameOf(m)}</span>
          {m.isDefault && <Badge tone="green">{t('modifiers.default')}</Badge>}
        </div>
        <div className="text-sm text-ink-soft">{otherOf(m)}</div>
      </div>
      <span className="text-lg text-primary">
        {m.priceDelta === 0 ? t('modifiers.free') : <Amount halalas={m.priceDelta} />}
      </span>
      <Switch
        hideLabel
        label={`${t('common.active')}: ${nameOf(m)}`}
        checked={m.isActive}
        onChange={(v) => void toggle({ isActive: v })}
      />
      <RowActions
        onEdit={() => setEditing(true)}
        onDelete={onDelete}
        editLabel={`${t('common.edit')}: ${nameOf(m)}`}
        deleteLabel={`${t('common.delete')}: ${nameOf(m)}`}
      />
    </li>
  );
}

/** Inline create/edit form for one modifier. */
function ModifierEditor({
  modifier,
  groupId,
  nextSort = 0,
  onDone,
}: {
  modifier?: ModifierDto;
  groupId?: string;
  nextSort?: number;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const writes = useModifierWrites();
  const [nameAr, setNameAr] = useState(modifier?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(modifier?.nameEn ?? '');
  const [delta, setDelta] = useState<number | null>(modifier?.priceDelta ?? 0);
  const [isDefault, setIsDefault] = useState(modifier?.isDefault ?? false);
  const [isActive, setIsActive] = useState(modifier?.isActive ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<unknown>(null);
  const idp = modifier?.id ?? `new-${groupId}`;
  const busy = writes.create.isPending || writes.update.isPending;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setSaveError(null);
    const base = { nameAr, nameEn, priceDelta: delta ?? Number.NaN, isDefault, isActive };
    try {
      if (modifier) {
        const parsed = updateModifierBodySchema.safeParse({ ...base, version: modifier.version });
        if (!parsed.success) return void setErrors(fieldErrors(t, parsed.error.issues));
        setErrors({});
        await writes.update.mutateAsync({ id: modifier.id, body: parsed.data });
      } else {
        const parsed = createModifierBodySchema.safeParse({ ...base, sortOrder: nextSort });
        if (!parsed.success) return void setErrors(fieldErrors(t, parsed.error.issues));
        setErrors({});
        await writes.create.mutateAsync({ groupId: groupId!, body: parsed.data });
      }
      toast.success({ key: modifier ? 'modifiers.optionUpdated' : 'modifiers.optionCreated' });
      onDone();
    } catch (err) {
      setSaveError(err);
      setErrors(serverFieldErrors(t, err));
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3">
      <SaveError
        error={saveError}
        onReload={() => {
          void qc.invalidateQueries({ queryKey: adminKeys.groups });
          onDone();
        }}
      />
      <NameFields
        idPrefix={idp}
        nameAr={nameAr}
        nameEn={nameEn}
        errors={errors}
        autoFocus
        onChange={(p) => {
          if (p.nameAr !== undefined) setNameAr(p.nameAr);
          if (p.nameEn !== undefined) setNameEn(p.nameEn);
        }}
      />
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,12rem)_1fr]">
        <MoneyInput
          id={`${idp}-delta`}
          label={t('modifiers.priceDelta')}
          value={delta}
          onChange={setDelta}
          error={errors.priceDelta}
        />
        <div className="flex flex-wrap gap-x-6">
          <Switch checked={isDefault} onChange={setIsDefault} label={t('modifiers.default')} />
          <Switch checked={isActive} onChange={setIsActive} label={t('common.active')} />
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <Button variant="outline" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </form>
  );
}

function GroupForm({
  group,
  nextSort,
  onClose,
}: {
  group?: ModifierGroupAdminDto;
  nextSort: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const writes = useGroupWrites();
  const [nameAr, setNameAr] = useState(group?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(group?.nameEn ?? '');
  const [selection, setSelection] = useState<ModifierSelection>(group?.selection ?? 'single');
  const [minSelect, setMin] = useState(String(group?.minSelect ?? 0));
  const [maxSelect, setMax] = useState(String(group?.maxSelect ?? 1));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<unknown>(null);
  const busy = writes.create.isPending || writes.update.isPending;

  const num = (s: string) => (/^\d{1,2}$/.test(s.trim()) ? Number(s) : Number.NaN);
  // Live rule check using the shared function.
  const issue = modifierGroupSelectionIssue({
    selection,
    minSelect: num(minSelect),
    maxSelect: num(maxSelect),
  });

  const pick = (s: ModifierSelection) => {
    setSelection(s);
    if (s === 'single') {
      setMax('1');
      if (num(minSelect) > 1) setMin('1');
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    const base = {
      nameAr,
      nameEn,
      selection,
      minSelect: num(minSelect),
      maxSelect: num(maxSelect),
    };
    if (issue) return void setErrors({ maxSelect: t(`adminErrors.issue.${issue}`) });
    try {
      if (group) {
        const parsed = updateModifierGroupBodySchema.safeParse({ ...base, version: group.version });
        if (!parsed.success) return void setErrors(fieldErrors(t, parsed.error.issues));
        setErrors({});
        await writes.update.mutateAsync({ id: group.id, body: parsed.data });
      } else {
        const parsed = createModifierGroupBodySchema.safeParse({ ...base, sortOrder: nextSort });
        if (!parsed.success) return void setErrors(fieldErrors(t, parsed.error.issues));
        setErrors({});
        await writes.create.mutateAsync(parsed.data);
      }
      toast.success({ key: group ? 'modifiers.updated' : 'modifiers.created' });
      onClose();
    } catch (err) {
      setSaveError(err);
      setErrors(serverFieldErrors(t, err));
    }
  };

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      title={t(group ? 'modifiers.editGroup' : 'modifiers.newGroup')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="group-form" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="group-form"
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <SaveError
          error={saveError}
          onReload={() => {
            void qc.invalidateQueries({ queryKey: adminKeys.groups });
            onClose();
          }}
        />
        <NameFields
          idPrefix="g"
          nameAr={nameAr}
          nameEn={nameEn}
          errors={errors}
          autoFocus
          onChange={(p) => {
            if (p.nameAr !== undefined) setNameAr(p.nameAr);
            if (p.nameEn !== undefined) setNameEn(p.nameEn);
          }}
        />
        <div>
          <span className="mb-1 block text-base font-medium">{t('modifiers.selectionType')}</span>
          <div role="radiogroup" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {MODIFIER_SELECTIONS.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={selection === s}
                onClick={() => pick(s)}
                className={`min-h-14 rounded-2xl border px-4 text-start ${
                  selection === s
                    ? 'border-primary bg-primary-soft'
                    : 'border-line bg-white active:bg-primary-soft'
                }`}
              >
                <span className="block text-lg font-medium">{t(`modifiers.selection.${s}`)}</span>
                <span className="block text-sm text-ink-soft">
                  {t(`modifiers.selectionHint.${s}`)}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Input
            id="g-min"
            label={t('modifiers.min')}
            hint={t('modifiers.minHint')}
            dir="ltr"
            inputMode="numeric"
            value={minSelect}
            error={errors.minSelect}
            onChange={(e) => setMin(e.target.value)}
          />
          <Input
            id="g-max"
            label={t('modifiers.max')}
            dir="ltr"
            inputMode="numeric"
            disabled={selection === 'single'}
            value={maxSelect}
            error={errors.maxSelect ?? (issue ? t(`adminErrors.issue.${issue}`) : null)}
            onChange={(e) => setMax(e.target.value)}
          />
        </div>
      </form>
    </Dialog>
  );
}
