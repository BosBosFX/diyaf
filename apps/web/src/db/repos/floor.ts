import type { AreaDto, TableDto } from '@diyaf/shared';
import { db } from '../dexie';
import { bySortOrder } from './sort';

export const floorRepo = {
  async listAreas(): Promise<AreaDto[]> {
    return (await db.areas.toArray()).sort(bySortOrder);
  },

  /** Active tables of an area, in display order. */
  async listTablesByArea(areaId: string): Promise<TableDto[]> {
    const rows = await db.diningTables.where('areaId').equals(areaId).toArray();
    return rows.filter((t) => t.isActive).sort(bySortOrder);
  },

  getTable(id: string): Promise<TableDto | undefined> {
    return db.diningTables.get(id);
  },
};
