import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { MAX_TABLE_CAPACITY, createTableBodySchema, updateTableBodySchema } from '@diyaf/shared';
import { useForm } from '../../components/form/useForm';
import { useUnsavedGuard } from '../../components/form/unsaved-guard';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input } from '../../components/ui/Input';
import { Card, PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Switch } from '../../components/ui/Switch';
import { singleBranchParam, useBranchScope } from '../../lib/branch-scope';
import { errorMessage, serverFieldErrors } from '../../lib/errors';
import { fieldErrors } from '../../lib/validation';
import type { AreaDto, TableDto } from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { ChooseBranch } from './ChooseBranch';
import { adminKeys, useAreaWrites, useAreas, useTableWrites, useTables } from './data';
import {
  DeleteDialog,
  LoadState,
  nextSortOrder,
  NameSortDialog,
  RowActions,
  SaveError,
  useDeleteFlow,
  useName,
  useOtherName,
} from './shared';

export function FloorPage() {
  const { t } = useTranslation();
  const nameOf = useName();
  const otherOf = useOtherName();
  const qc = useQueryClient();
  const branchId = singleBranchParam(useBranchScope());
  const areas = useAreas();
  const tables = useTables();
  const areaWrites = useAreaWrites();
  const tableWrites = useTableWrites();
  const [editArea, setEditArea] = useState<AreaDto | 'new' | null>(null);
  const [editTable, setEditTable] = useState<{ table?: TableDto; areaId: string } | null>(null);
  const areaDel = useDeleteFlow<AreaDto>(areaWrites.remove, 'floor.areaDeleted');
  const tableDel = useDeleteFlow<TableDto>(tableWrites.remove, 'floor.tableDeleted');

  const toggleTable = async (tb: TableDto, isActive: boolean) => {
    try {
      await tableWrites.update.mutateAsync({ id: tb.id, body: { version: tb.version, isActive } });
    } catch (err) {
      toast.error((t) => errorMessage(t, err));
    }
  };

  // The floor is per branch: with "all branches" selected ask which one (no silent default).
  if (branchId === null) {
    return (
      <div>
        <PageHeader title={t('pages.tables')} subtitle={t('floor.subtitle')} />
        <ChooseBranch />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={t('pages.tables')}
        subtitle={t('floor.subtitle')}
        primaryAction={{
          label: t('floor.newArea'),
          onClick: () => setEditArea('new'),
          hideOnPhone: areas.data?.length === 0,
        }}
      />
      <LoadState
        isPending={areas.isPending || tables.isPending}
        error={areas.error ?? tables.error}
        onRetry={() => {
          void areas.refetch();
          void tables.refetch();
        }}
      />
      {areas.data && areas.data.length === 0 && (
        <EmptyState
          title={t('floor.emptyTitle')}
          body={t('floor.emptyBody')}
          action={<Button onClick={() => setEditArea('new')}>{t('floor.newArea')}</Button>}
        />
      )}
      <div className="flex flex-col gap-5">
        {areas.data?.map((a) => {
          const own = tables.data?.filter((x) => x.areaId === a.id) ?? [];
          return (
            <Card key={a.id}>
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-bold">{nameOf(a)}</h2>
                  <p className="text-sm text-ink-soft">{otherOf(a)}</p>
                </div>
                <Badge tone="sand">{t('floor.tableCount', { n: own.length })}</Badge>
                <RowActions
                  onEdit={() => setEditArea(a)}
                  onDelete={() => areaDel.ask(a)}
                  editLabel={`${t('common.edit')}: ${nameOf(a)}`}
                  deleteLabel={`${t('common.delete')}: ${nameOf(a)}`}
                />
              </div>
              <ul className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
                {own.map((tb) => (
                  <li
                    key={tb.id}
                    className={`flex flex-col rounded-2xl border border-line bg-ivory/50 ${
                      tb.isActive ? '' : 'opacity-60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setEditTable({ table: tb, areaId: a.id })}
                      aria-label={`${t('common.edit')}: ${tb.name}`}
                      className="flex min-h-20 flex-col items-start rounded-t-2xl px-4 py-3 text-start active:bg-primary-soft"
                    >
                      <bdi dir="ltr" className="text-2xl font-bold text-primary">
                        {tb.name}
                      </bdi>
                      <span className="text-sm text-ink-soft">
                        {t('floor.seats', { n: tb.capacity })}
                      </span>
                    </button>
                    <div className="flex items-center justify-between gap-1 px-3">
                      <Switch
                        hideLabel
                        label={`${t('common.active')}: ${tb.name}`}
                        checked={tb.isActive}
                        onChange={(v) => void toggleTable(tb, v)}
                      />
                      <Button
                        variant="danger-ghost"
                        className="px-3"
                        aria-label={`${t('common.delete')}: ${tb.name}`}
                        onClick={() => tableDel.ask(tb)}
                      >
                        {t('common.delete')}
                      </Button>
                    </div>
                  </li>
                ))}
                <li>
                  <button
                    type="button"
                    onClick={() => setEditTable({ areaId: a.id })}
                    className="flex min-h-24 size-full items-center justify-center rounded-2xl border-2 border-dashed border-sand text-lg font-medium text-primary active:bg-primary-soft"
                  >
                    + {t('floor.newTable')}
                  </button>
                </li>
              </ul>
            </Card>
          );
        })}
      </div>

      {editArea && (
        <NameSortDialog
          title={t(editArea === 'new' ? 'floor.newArea' : 'floor.editArea')}
          record={editArea === 'new' ? undefined : editArea}
          nextSort={nextSortOrder(areas.data ?? [])}
          onClose={() => setEditArea(null)}
          onReload={() => void qc.invalidateQueries({ queryKey: adminKeys.areas })}
          onSave={async (v) => {
            if (editArea === 'new') await areaWrites.create.mutateAsync({ ...v, branchId });
            else
              await areaWrites.update.mutateAsync({
                id: editArea.id,
                body: { ...v, version: editArea.version },
              });
            toast.success({ key: editArea === 'new' ? 'floor.areaCreated' : 'floor.areaUpdated' });
          }}
        />
      )}
      {editTable && areas.data && (
        <TableForm
          key={editTable.table?.id ?? 'new'}
          table={editTable.table}
          areaId={editTable.areaId}
          areas={areas.data}
          onClose={() => setEditTable(null)}
        />
      )}
      <DeleteDialog
        flow={areaDel}
        title={t('floor.deleteAreaTitle')}
        body={t('floor.deleteAreaBody', { name: areaDel.target ? nameOf(areaDel.target) : '' })}
      />
      <DeleteDialog
        flow={tableDel}
        title={t('floor.deleteTableTitle')}
        body={t('floor.deleteTableBody', { name: tableDel.target?.name ?? '' })}
      />
    </div>
  );
}

interface TableValues extends Record<string, unknown> {
  name: string;
  capacity: string;
  areaId: string;
  isActive: boolean;
}
const tableBase = (v: TableValues) => ({
  name: v.name,
  capacity: /^\d{1,3}$/.test(v.capacity.trim()) ? Number(v.capacity) : Number.NaN,
  areaId: v.areaId,
  isActive: v.isActive,
});

function TableForm({
  table,
  areaId: initialArea,
  areas,
  onClose,
}: {
  table?: TableDto;
  areaId: string;
  areas: AreaDto[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const qc = useQueryClient();
  const writes = useTableWrites();
  const [saveError, setSaveError] = useState<unknown>(null);
  const form = useForm<TableValues>({
    initial: {
      name: table?.name ?? '',
      capacity: String(table?.capacity ?? 4),
      areaId: table?.areaId ?? initialArea,
      isActive: table?.isActive ?? true,
    },
    validate: (v) =>
      fieldErrors(
        t,
        (table
          ? updateTableBodySchema.safeParse({ ...tableBase(v), version: table.version })
          : createTableBodySchema.safeParse(tableBase(v))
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
      if (table) {
        const p = updateTableBodySchema.parse({ ...tableBase(v), version: table.version });
        await writes.update.mutateAsync({ id: table.id, body: p });
      } else {
        await writes.create.mutateAsync(createTableBodySchema.parse(tableBase(v)));
      }
      toast.success({ key: table ? 'floor.tableUpdated' : 'floor.tableCreated' });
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
      title={t(table ? 'floor.editTable' : 'floor.newTable')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="table-form" busy={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="table-form"
        ref={formRef}
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <SaveError
          error={saveError}
          onReload={() => {
            void qc.invalidateQueries({ queryKey: adminKeys.tables });
            onClose();
          }}
        />
        <Input
          id="t-name"
          label={t('floor.tableName')}
          hint={t('floor.tableNameHint')}
          dir="ltr"
          maxLength={20}
          autoFocus
          value={v.name}
          error={form.error('name')}
          onBlur={form.onBlur('name')}
          onChange={(e) => form.set('name', e.target.value)}
        />
        <Input
          id="t-capacity"
          normalize="integer"
          maxDigits={3}
          label={t('floor.capacity')}
          hint={t('floor.capacityHint', { max: MAX_TABLE_CAPACITY })}
          dir="ltr"
          inputMode="numeric"
          wrapperClassName="max-w-40"
          value={v.capacity}
          error={form.error('capacity')}
          onBlur={form.onBlur('capacity')}
          onChange={(e) => form.set('capacity', e.target.value)}
        />
        <Select
          id="t-area"
          label={t('floor.area')}
          value={v.areaId}
          error={form.error('areaId')}
          onBlur={form.onBlur('areaId')}
          onChange={(e) => form.set('areaId', e.target.value)}
        >
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {nameOf(a)}
            </option>
          ))}
        </Select>
        <Switch
          checked={v.isActive}
          onChange={(a) => form.set('isActive', a)}
          label={t('common.active')}
        />
      </form>
    </Dialog>
  );
}
