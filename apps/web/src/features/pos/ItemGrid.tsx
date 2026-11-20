import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CategoryDto, ItemDto } from '@diyaf/shared';
import { ImagePlaceholder } from '../../components/ui/ImagePlaceholder';
import { Amount } from '../../components/ui/Amount';
import { useName } from '../admin/shared';

/** Vertical category rail (start side). `null` id = every item. */
export function CategoryRail({
  categories,
  activeId,
  onPick,
}: {
  categories: CategoryDto[];
  activeId: string | null;
  onPick: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const nameOf = useName();
  const cls = (on: boolean) =>
    `flex min-h-16 w-full items-center justify-center rounded-2xl px-2 py-2 text-center text-base font-bold leading-tight ${
      on ? 'bg-primary text-white' : 'bg-white text-ink active:bg-primary-soft'
    }`;
  return (
    <nav
      aria-label={t('pos.categories')}
      className="flex h-full flex-col gap-2 overflow-y-auto border-e border-line bg-ivory p-2"
    >
      <button
        type="button"
        aria-pressed={activeId === null}
        className={cls(activeId === null)}
        onClick={() => onPick(null)}
      >
        {t('pos.all')}
      </button>
      {categories.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={activeId === c.id}
          className={cls(activeId === c.id)}
          onClick={() => onPick(c.id)}
        >
          {nameOf(c)}
        </button>
      ))}
    </nav>
  );
}

const Tile = memo(function Tile({
  item,
  onPick,
}: {
  item: ItemDto;
  onPick: (item: ItemDto) => void;
}) {
  const { i18n } = useTranslation();
  const [broken, setBroken] = useState(false);
  const name = i18n.language === 'ar' ? item.nameAr : item.nameEn;
  return (
    <button
      type="button"
      onClick={() => onPick(item)}
      className="flex min-h-36 flex-col overflow-hidden rounded-3xl bg-white text-start shadow-sm active:scale-[0.98] active:bg-primary-soft"
    >
      <div className="aspect-[4/3] w-full bg-sand-soft">
        {item.imageUrl && !broken ? (
          <img
            src={item.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="size-full object-cover"
            onError={() => setBroken(true)}
          />
        ) : (
          <ImagePlaceholder />
        )}
      </div>
      <div className="flex flex-1 flex-col justify-between gap-1 p-3">
        <span className="line-clamp-2 text-base font-bold leading-tight">{name}</span>
        <span className="text-lg font-bold text-primary">
          <Amount halalas={item.price} />
        </span>
      </div>
    </button>
  );
});

/** Big touch tiles. Inactive items never reach here (the catalog repo filters them). */
export function ItemGrid({ items, onPick }: { items: ItemDto[]; onPick: (item: ItemDto) => void }) {
  const { t } = useTranslation();
  if (items.length === 0)
    return <p className="p-6 text-center text-ink-soft">{t('pos.noItems')}</p>;
  return (
    <div className="grid h-full auto-rows-max grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] content-start gap-3 overflow-y-auto p-3">
      {items
        .filter((i) => i.isActive)
        .map((i) => (
          <Tile key={i.id} item={i} onPick={onPick} />
        ))}
    </div>
  );
}
