import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/dexie';
import { catalogRepo, floorRepo, settingsRepo, salesRepo } from '../../db/repos';

/* Reference data for the POS screens, read from Dexie (offline). `undefined` = loading. */

export const useCategories = () => useLiveQuery(() => catalogRepo.listCategories(), []);

/** categoryId null = every item. */
export const useItems = (categoryId: string | null) =>
  useLiveQuery(
    () => (categoryId ? catalogRepo.listItemsByCategory(categoryId) : catalogRepo.listItems()),
    [categoryId],
  );

export const useTenant = () => useLiveQuery(() => settingsRepo.getTenant(), []);

export const useAreas = () => useLiveQuery(() => floorRepo.listAreas(), []);

export const useAreaTables = (areaId: string | null) =>
  useLiveQuery(() => (areaId ? floorRepo.listTablesByArea(areaId) : []), [areaId]);

/** Every active table, keyed by id (names for order lists and the table chip). */
export const useTableNames = () =>
  useLiveQuery(async () => {
    const out: Record<string, string> = {};
    for (const a of await floorRepo.listAreas()) {
      for (const t of await floorRepo.listTablesByArea(a.id)) out[t.id] = t.name;
    }
    return out;
  }, []);

export const useApprovers = () => useLiveQuery(() => salesRepo.listApprovers(), []);

/** Ops the push parked or the server rejected (read-only view of `outboxFailed`, newest first). */
export const useFailedOps = () =>
  useLiveQuery(
    async () =>
      (await db.outboxFailed.toArray()).sort((a, b) => (a.failedAt < b.failedAt ? 1 : -1)),
    [],
  );
