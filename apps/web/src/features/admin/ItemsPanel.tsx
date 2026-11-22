import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePlaceholder } from '../../components/ui/ImagePlaceholder';
import { ScrollFade } from '../../components/ui/ScrollFade';
import { Amount } from '../../components/ui/Amount';
import { Badge } from '../../components/ui/Badge';
import { PrimaryAction } from '../../components/ui/Fab';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ListCard, ListCards } from '../../components/ui/ListCard';
import { Switch } from '../../components/ui/Switch';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import { useBreakpoint } from '../../lib/breakpoints';
import { errorMessage } from '../../lib/errors';
import type { ItemAdminDto } from '../../lib/types';
import { toast } from '../../stores/toast-store';
import { useCategories, useItemWrites, useItems, useModifierGroups, useStations } from './data';
import { AvailabilityToggle, PickBranchHint, useMenuAccess } from './availability';
import { ItemForm } from './ItemForm';
import {
  DeleteDialog,
  LoadState,
  RowActions,
  useDeleteFlow,
  useName,
  useOtherName,
} from './shared';

type View = 'cards' | 'table';

function Thumb({ url, className = '' }: { url: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`shrink-0 overflow-hidden bg-primary-soft ${className}`}>
      {url && !failed ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <ImagePlaceholder />
      )}
    </div>
  );
}

export function ItemsPanel() {
  const { t } = useTranslation();
  const nameOf = useName();
  const otherOf = useOtherName();
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const phone = useBreakpoint() === 'phone';
  const [chosenView, setView] = useState<View>('cards');
  const view: View | 'list' = phone ? 'list' : chosenView;
  const [editing, setEditing] = useState<ItemAdminDto | 'new' | null>(null);

  const cats = useCategories();
  const stations = useStations();
  const groups = useModifierGroups();
  const items = useItems(categoryId);
  const writes = useItemWrites();
  const access = useMenuAccess();
  const ro = access.readOnly;
  const del = useDeleteFlow<ItemAdminDto>(writes.remove, 'items.deleted');

  const catName = (id: string) => {
    const c = cats.data?.find((x) => x.id === id);
    return c ? nameOf(c) : '';
  };

  const toggle = async (it: ItemAdminDto, isActive: boolean) => {
    try {
      await writes.update.mutateAsync({ id: it.id, body: { version: it.version, isActive } });
    } catch (err) {
      toast.error((t) => errorMessage(t, err));
    }
  };

  const noCategories = cats.data && cats.data.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <ScrollFade role="group" aria-label={t('items.filterByCategory')} className="flex-1">
          <Chip active={categoryId === undefined} onClick={() => setCategoryId(undefined)}>
            {t('items.allCategories')}
          </Chip>
          {cats.data?.map((c) => (
            <Chip key={c.id} active={categoryId === c.id} onClick={() => setCategoryId(c.id)}>
              {nameOf(c)}
            </Chip>
          ))}
        </ScrollFade>
        {!phone && (
          <div
            role="group"
            aria-label={t('items.view')}
            className="inline-flex rounded-2xl border border-line bg-white p-1"
          >
            {(['cards', 'table'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`min-h-12 rounded-xl px-4 text-base font-medium ${
                  view === v ? 'bg-primary text-white' : 'text-ink active:bg-primary-soft'
                }`}
              >
                {t(`items.view_${v}`)}
              </button>
            ))}
          </div>
        )}
        {!ro && (
          <PrimaryAction
            label={t('items.new')}
            onClick={() => setEditing('new')}
            disabled={!!noCategories}
            hideOnPhone={!noCategories && items.data?.length === 0}
          />
        )}
      </div>
      <PickBranchHint access={access} />
      {ro && (
        <p className="rounded-2xl bg-sand-soft px-4 py-3 text-base text-ink">
          {t('menu.readOnlyHint')}
        </p>
      )}

      <LoadState
        isPending={items.isPending || cats.isPending}
        error={items.error ?? cats.error}
        onRetry={() => {
          void items.refetch();
          void cats.refetch();
        }}
      />

      {noCategories && (
        <EmptyState title={t('items.needCategoryTitle')} body={t('items.needCategoryBody')} />
      )}
      {!noCategories && items.data && items.data.length === 0 && (
        <EmptyState
          title={t('items.emptyTitle')}
          body={t('items.emptyBody')}
          action={
            ro ? undefined : <Button onClick={() => setEditing('new')}>{t('items.new')}</Button>
          }
        />
      )}

      {items.data && items.data.length > 0 && view === 'cards' && (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.data.map((it) => (
            <li
              key={it.id}
              className={`flex flex-col overflow-hidden rounded-3xl border border-line bg-white ${
                it.isActive ? '' : 'opacity-70'
              }`}
            >
              <button
                type="button"
                onClick={() => setEditing(it)}
                disabled={ro}
                aria-label={ro ? nameOf(it) : `${t('common.edit')}: ${nameOf(it)}`}
                className="flex items-center gap-4 p-4 text-start enabled:active:bg-primary-soft"
              >
                <Thumb url={it.imageUrl} className="size-20 rounded-2xl" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-lg font-bold">{nameOf(it)}</span>
                  <span className="block truncate text-sm text-ink-soft">{otherOf(it)}</span>
                  <span className="mt-1 block text-lg font-medium text-primary">
                    <Amount halalas={it.price} />
                  </span>
                </span>
              </button>
              <div className="mt-auto flex items-center gap-2 border-t border-line/70 px-4 py-1">
                <Badge tone="sand">{catName(it.categoryId)}</Badge>
                <div className="flex-1" />
                <Switch
                  hideLabel
                  label={`${t('common.active')}: ${nameOf(it)}`}
                  checked={it.isActive}
                  disabled={ro}
                  onChange={(v) => void toggle(it, v)}
                />
              </div>
              {access.showToggles && (
                <div className="border-t border-line/70 px-4 py-1">
                  <AvailabilityToggle
                    access={access}
                    itemId={it.id}
                    categoryOff={!access.categoryOn(it.categoryId)}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {items.data && items.data.length > 0 && view === 'list' && (
        <ListCards ariaLabel={t('pages.menu')}>
          {items.data.map((it) => (
            <ListCard
              key={it.id}
              media={<Thumb url={it.imageUrl} className="size-full" />}
              title={nameOf(it)}
              subtitle={otherOf(it)}
              trailing={<Amount halalas={it.price} />}
              badges={<Badge tone="sand">{catName(it.categoryId)}</Badge>}
              actions={
                <>
                  <Switch
                    hideLabel
                    label={`${t('common.active')}: ${nameOf(it)}`}
                    checked={it.isActive}
                    disabled={ro}
                    onChange={(v) => void toggle(it, v)}
                  />
                  <div className="flex-1" />
                  {!ro && (
                    <RowActions
                      onEdit={() => setEditing(it)}
                      onDelete={() => del.ask(it)}
                      editLabel={`${t('common.edit')}: ${nameOf(it)}`}
                      deleteLabel={`${t('common.delete')}: ${nameOf(it)}`}
                    />
                  )}
                  {access.showToggles && (
                    <div className="w-full">
                      <AvailabilityToggle
                        access={access}
                        itemId={it.id}
                        categoryOff={!access.categoryOn(it.categoryId)}
                      />
                    </div>
                  )}
                </>
              }
            />
          ))}
        </ListCards>
      )}

      {items.data && items.data.length > 0 && view === 'table' && (
        <Table>
          <thead>
            <tr>
              <Th>{t('fields.name')}</Th>
              <Th>{t('items.category')}</Th>
              <Th align="end">{t('items.price')}</Th>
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
            {items.data.map((it) => (
              <Tr key={it.id}>
                <Td>
                  <div className="flex items-center gap-3">
                    <Thumb url={it.imageUrl} className="size-12 rounded-xl" />
                    <div className="min-w-0">
                      <div className="truncate text-lg font-medium">{nameOf(it)}</div>
                      <div className="truncate text-sm text-ink-soft">{otherOf(it)}</div>
                    </div>
                  </div>
                </Td>
                <Td>{catName(it.categoryId)}</Td>
                <Td align="end">
                  <Amount halalas={it.price} />
                </Td>
                <Td>
                  <Switch
                    hideLabel
                    label={`${t('common.active')}: ${nameOf(it)}`}
                    checked={it.isActive}
                    disabled={ro}
                    onChange={(v) => void toggle(it, v)}
                  />
                </Td>
                {access.showToggles && (
                  <Td>
                    <AvailabilityToggle
                      hideLabel
                      access={access}
                      itemId={it.id}
                      categoryOff={!access.categoryOn(it.categoryId)}
                    />
                  </Td>
                )}
                <Td>
                  {!ro && (
                    <RowActions
                      onEdit={() => setEditing(it)}
                      onDelete={() => del.ask(it)}
                      editLabel={`${t('common.edit')}: ${nameOf(it)}`}
                      deleteLabel={`${t('common.delete')}: ${nameOf(it)}`}
                    />
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}

      {!ro && editing && cats.data && (
        <ItemForm
          key={editing === 'new' ? 'new' : editing.id}
          item={editing === 'new' ? undefined : editing}
          defaultCategoryId={categoryId}
          categories={cats.data}
          stations={stations.data ?? []}
          groups={groups.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
      <DeleteDialog
        flow={del}
        title={t('items.deleteTitle')}
        body={t('items.deleteBody', { name: del.target ? nameOf(del.target) : '' })}
      />
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-12 shrink-0 rounded-full border px-5 text-base font-medium ${
        active
          ? 'border-primary bg-primary text-white'
          : 'border-line bg-white text-ink active:bg-primary-soft'
      }`}
    >
      {children}
    </button>
  );
}
