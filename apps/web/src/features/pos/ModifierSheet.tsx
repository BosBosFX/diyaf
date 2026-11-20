import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_LINE_QTY,
  NOTE_MAX,
  defaultModifierSelection,
  modifierSelectionIssues,
  type ItemDto,
} from '@diyaf/shared';
import { Amount } from '../../components/ui/Amount';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Stepper } from '../../components/ui/Stepper';
import { Textarea } from '../../components/ui/Input';
import type { ItemModifierGroup } from '../../db/repos';
import { useName } from '../admin/shared';

export interface ModifierChoice {
  selectedModifierIds: string[];
  qty: number;
  note: string | null;
}

/**
 * Modifier sheet: single/multi groups with min/max enforced by the shared validators, defaults
 * preselected, qty and note. "Add" stays disabled until the selection is valid.
 */
export function ModifierSheet({
  item,
  groups,
  onConfirm,
  onClose,
  initialSelected,
}: {
  item: ItemDto;
  groups: ItemModifierGroup[];
  /** Edit mode (decision #122): preselect these ids (those no longer offered are dropped); no qty/note. */
  initialSelected?: readonly string[];
  onConfirm: (choice: ModifierChoice) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const [selected, setSelected] = useState<string[]>(() => {
    if (!initialSelected) return defaultModifierSelection(groups);
    const offered = new Set(groups.flatMap((g) => g.modifiers.map((m) => m.id)));
    return initialSelected.filter((id) => offered.has(id));
  });
  const editing = initialSelected !== undefined;
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');

  const issues = useMemo(() => modifierSelectionIssues(groups, selected), [groups, selected]);
  const issueGroups = new Set(issues.map((i) => i.groupId));

  const toggle = (g: ItemModifierGroup, id: string) => {
    setSelected((cur) => {
      const has = cur.includes(id);
      if (g.selection === 'single') {
        const others = cur.filter((x) => !g.modifiers.some((m) => m.id === x));
        // Tapping the chosen one again clears it only in optional groups; a required group keeps its pick.
        return has && g.minSelect === 0 ? others : [...others, id];
      }
      if (has) return cur.filter((x) => x !== id);
      const inGroup = cur.filter((x) => g.modifiers.some((m) => m.id === x)).length;
      return inGroup >= g.maxSelect ? cur : [...cur, id];
    });
  };

  const hint = (g: ItemModifierGroup) =>
    g.selection === 'single'
      ? g.minSelect > 0
        ? t('pos.modifiers.chooseOne')
        : t('pos.modifiers.chooseOneOptional')
      : g.minSelect > 0
        ? t('pos.modifiers.chooseRange', { min: g.minSelect, max: g.maxSelect })
        : t('pos.modifiers.chooseUpTo', { max: g.maxSelect });

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      title={nameOf(item)}
      footer={
        <>
          {!editing && (
            <Stepper
              value={qty}
              max={MAX_LINE_QTY}
              onChange={setQty}
              label={t('pos.cart.qty')}
              decLabel={t('pos.cart.decrease')}
              incLabel={t('pos.cart.increase')}
            />
          )}
          <Button
            className="flex-1"
            disabled={issues.length > 0}
            onClick={() =>
              onConfirm({
                selectedModifierIds: selected,
                qty,
                note: note.trim() === '' ? null : note.trim(),
              })
            }
          >
            {editing ? t('pos.modifiers.saveOptions') : t('pos.modifiers.add')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        {groups.map((g) => {
          const invalid = issueGroups.has(g.id);
          const inGroup = selected.filter((x) => g.modifiers.some((m) => m.id === x)).length;
          return (
            <section key={g.id} aria-label={nameOf(g)}>
              <div className="mb-2 flex items-baseline gap-2">
                <h3 className="text-lg font-bold">{nameOf(g)}</h3>
                <span
                  className={`text-sm ${invalid ? 'font-medium text-danger' : 'text-ink-soft'}`}
                >
                  {g.minSelect > 0 ? t('pos.modifiers.required') : t('pos.modifiers.optional')} ·{' '}
                  {hint(g)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {g.modifiers.map((m) => {
                  const on = selected.includes(m.id);
                  const blocked = !on && g.selection === 'multi' && inGroup >= g.maxSelect;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role={g.selection === 'single' ? 'radio' : 'checkbox'}
                      aria-checked={on}
                      disabled={blocked}
                      onClick={() => toggle(g, m.id)}
                      className={`flex min-h-14 items-center justify-between gap-2 rounded-2xl border-2 px-4 py-2 text-start text-lg disabled:opacity-40 ${
                        on
                          ? 'border-primary bg-primary-soft font-bold text-primary-dark'
                          : invalid
                            ? 'border-danger/40 bg-white active:bg-primary-soft'
                            : 'border-line bg-white active:bg-primary-soft'
                      }`}
                    >
                      <span>{nameOf(m)}</span>
                      {m.priceDelta !== 0 && (
                        <span className="text-base text-ink-soft">
                          {m.priceDelta > 0 ? '+' : ''}
                          <Amount halalas={m.priceDelta} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
        {!editing && (
          <Textarea
            id="mod-note"
            label={t('pos.cart.note')}
            value={note}
            maxLength={NOTE_MAX}
            rows={2}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </div>
    </Dialog>
  );
}
