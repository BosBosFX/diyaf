import {
  isCategorySellable,
  isItemSellable,
  type CategoryDto,
  type ItemDto,
  type ModifierDto,
  type ModifierGroupDto,
  type StationDto,
} from '@diyaf/shared';
import { db } from '../dexie';
import { bySortOrder } from './sort';

export interface ItemModifierGroup extends ModifierGroupDto {
  /** Sort order of the link on this item. */
  linkSortOrder: number;
  /** Active modifiers of the group, in display order. */
  modifiers: ModifierDto[];
}

export const catalogRepo = {
  /**
   * Categories shown on the POS, in display order. Hidden: inactive, unavailable in this branch
   * (#147), and categories that have items but none sellable here (rule: hidden, not empty).
   * A category with no items at all stays visible. `includeInactive` returns everything.
   */
  async listCategories(opts: { includeInactive?: boolean } = {}): Promise<CategoryDto[]> {
    const rows = await db.categories.toArray();
    if (opts.includeInactive) return rows.sort(bySortOrder);
    const items = await db.items.toArray();
    const byId = new Map(rows.map((c) => [c.id, c]));
    const hasItems = new Set<string>();
    const hasSellable = new Set<string>();
    for (const i of items) {
      hasItems.add(i.categoryId);
      if (isItemSellable(i, byId.get(i.categoryId))) hasSellable.add(i.categoryId);
    }
    return rows
      .filter((c) => isCategorySellable(c) && (!hasItems.has(c.id) || hasSellable.has(c.id)))
      .sort(bySortOrder);
  },

  /** Sellable items of a category, in display order. */
  async listItemsByCategory(categoryId: string): Promise<ItemDto[]> {
    const [cat, rows] = await Promise.all([
      db.categories.get(categoryId),
      db.items.where('categoryId').equals(categoryId).toArray(),
    ]);
    return rows.filter((i) => isItemSellable(i, cat)).sort(bySortOrder);
  },

  async listItems(opts: { includeInactive?: boolean } = {}): Promise<ItemDto[]> {
    const rows = await db.items.toArray();
    if (opts.includeInactive) return rows.sort(bySortOrder);
    const cats = new Map((await db.categories.toArray()).map((c) => [c.id, c]));
    return rows.filter((i) => isItemSellable(i, cats.get(i.categoryId))).sort(bySortOrder);
  },

  /** Unfiltered on purpose: open/held orders must still resolve and pay for unavailable items. */
  getItem(id: string): Promise<ItemDto | undefined> {
    return db.items.get(id);
  },

  /** The item's modifier groups (link order) with their active modifiers. */
  async modifierGroupsForItem(itemId: string): Promise<ItemModifierGroup[]> {
    const links = await db.itemModifierGroups.where('itemId').equals(itemId).toArray();
    if (!links.length) return [];
    const groups = await db.modifierGroups.bulkGet(links.map((l) => l.groupId));
    const mods = await db.modifiers
      .where('groupId')
      .anyOf(links.map((l) => l.groupId))
      .toArray();
    const out: ItemModifierGroup[] = [];
    links.forEach((link, i) => {
      const g = groups[i];
      if (!g) return; // link arrived before its group: skip until the next pull
      out.push({
        ...g,
        linkSortOrder: link.sortOrder,
        modifiers: mods.filter((m) => m.groupId === g.id && m.isActive).sort(bySortOrder),
      });
    });
    return out.sort(
      (a, b) => a.linkSortOrder - b.linkSortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  },

  async listStations(): Promise<StationDto[]> {
    return (await db.stations.toArray()).sort(bySortOrder);
  },
};
