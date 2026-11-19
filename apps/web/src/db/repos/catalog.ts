import type {
  CategoryDto,
  ItemDto,
  ModifierDto,
  ModifierGroupDto,
  StationDto,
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
  /** Categories shown on the POS (active), in display order. */
  async listCategories(opts: { includeInactive?: boolean } = {}): Promise<CategoryDto[]> {
    const rows = await db.categories.toArray();
    return rows.filter((c) => opts.includeInactive || c.isActive).sort(bySortOrder);
  },

  /** Active items of a category, in display order. */
  async listItemsByCategory(categoryId: string): Promise<ItemDto[]> {
    const rows = await db.items.where('categoryId').equals(categoryId).toArray();
    return rows.filter((i) => i.isActive).sort(bySortOrder);
  },

  async listItems(opts: { includeInactive?: boolean } = {}): Promise<ItemDto[]> {
    const rows = await db.items.toArray();
    return rows.filter((i) => opts.includeInactive || i.isActive).sort(bySortOrder);
  },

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
