import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CategoryDto, ItemDto } from '@diyaf/shared';
import { ImagePlaceholder } from '../../components/ui/ImagePlaceholder';
import { Amount } from '../../components/ui/Amount';
import { useName } from '../admin/shared';

/**
 * Category rail. Landscape (lg+): vertical rail at the start side. Narrower (portrait tablet,
 * P2-15): a horizontal row of 48 px chips above the items. `null` id = every item.
 */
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
    `flex min-h-12 shrink-0 items-center justify-center whitespace-nowrap rounded-2xl px-4 py-2 text-center text-base font-bold leading-snug [text-wrap:balance] lg:line-clamp-2 lg:min-h-16 lg:w-full lg:whitespace-normal lg:px-2 ${
      on ? 'bg-primary text-white' : 'bg-white text-ink active:bg-primary-soft'
    }`;
  return (
    <nav
      aria-label={t('pos.categories')}
      className="col-start-1 row-start-1 flex shrink-0 flex-row gap-2 overflow-x-auto border-b border-line bg-ivory p-2 lg:h-full lg:flex-col lg:overflow-x-visible lg:overflow-y-auto lg:border-b-0 lg:border-e"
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
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-sand-soft">
        {item.imageUrl && !broken ? (
          <img
            src={item.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="absolute inset-0 size-full object-cover"
            onError={() => setBroken(true)}
          />
        ) : (
          <div className="absolute inset-0">
            <ImagePlaceholder />
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col justify-between gap-1 p-3">
        <span className="line-clamp-2 text-base font-bold leading-snug">{name}</span>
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
    <div className="grid h-full auto-rows-max grid-cols-2 content-start lg:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3 overflow-y-auto p-3">
      {items
        .filter((i) => i.isActive)
        .map((i) => (
          <Tile key={i.id} item={i} onPick={onPick} />
        ))}
    </div>
  );
}
