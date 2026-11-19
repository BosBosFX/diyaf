import { useTranslation } from 'react-i18next';
import type { ItemModifierGroupLink, ModifierGroupAdminDto } from '../../lib/types';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { useName } from './shared';

/** Ordered assignment of modifier groups to an item. Order = sortOrder sent to the server. */
export function GroupPicker({
  groups,
  value,
  onChange,
}: {
  groups: ModifierGroupAdminDto[];
  value: ItemModifierGroupLink[];
  onChange: (next: ItemModifierGroupLink[]) => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const byId = new Map(groups.map((g) => [g.id, g]));
  const ordered = [...value].sort((a, b) => a.sortOrder - b.sortOrder);
  const assigned = new Set(ordered.map((l) => l.groupId));
  const available = groups.filter((g) => !assigned.has(g.id));

  const commit = (ids: string[]) => onChange(ids.map((groupId, i) => ({ groupId, sortOrder: i })));
  const ids = ordered.map((l) => l.groupId);
  const move = (i: number, d: -1 | 1) => {
    const next = [...ids];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    commit(next);
  };

  return (
    <fieldset className="rounded-2xl border border-line bg-white p-4">
      <legend className="px-2 text-base font-medium text-ink">{t('items.modifierGroups')}</legend>
      {groups.length === 0 && <p className="text-ink-soft">{t('items.noGroups')}</p>}
      {ordered.length > 0 && (
        <ol className="mb-3 flex flex-col gap-2">
          {ordered.map((l, i) => {
            const g = byId.get(l.groupId);
            if (!g) return null;
            return (
              <li
                key={l.groupId}
                className="flex items-center gap-2 rounded-2xl bg-primary-soft px-3 py-2"
              >
                <span className="grid size-8 place-items-center rounded-full bg-primary text-sm text-white">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-lg">{nameOf(g)}</span>
                <Badge tone="sand">{t(`modifiers.selection.${g.selection}`)}</Badge>
                <Button
                  variant="ghost"
                  className="px-3"
                  aria-label={t('common.moveUp')}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </Button>
                <Button
                  variant="ghost"
                  className="px-3"
                  aria-label={t('common.moveDown')}
                  disabled={i === ordered.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </Button>
                <Button
                  variant="ghost"
                  className="px-3 text-danger"
                  aria-label={t('common.remove')}
                  onClick={() => commit(ids.filter((x) => x !== l.groupId))}
                >
                  ×
                </Button>
              </li>
            );
          })}
        </ol>
      )}
      {available.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {available.map((g) => (
            <Button
              key={g.id}
              variant="secondary"
              onClick={() => commit([...ids, g.id])}
              aria-label={t('items.addGroup', { name: nameOf(g) })}
            >
              + {nameOf(g)}
            </Button>
          ))}
        </div>
      )}
    </fieldset>
  );
}
