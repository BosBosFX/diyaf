import {
  newId,
  type CreateStationBody,
  type StationDto,
  type UpdateStationBody,
} from '@diyaf/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { nextChangeSeq } from '../../db/change-seq';
import type { Db } from '../../db/client';
import { devices, items, kitchenStations } from '../../db/schema';
import {
  countLive,
  defined,
  findLive,
  hasDependants,
  patchVersioned,
  softDeleteOne,
} from '../../lib/crud';
import { AppError } from '../../plugins/errors';

type Row = typeof kitchenStations.$inferSelect;
export const toStationDto = (r: Row): StationDto => ({
  id: r.id,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  sortOrder: r.sortOrder,
  version: r.version,
});

export async function listStations(db: Db, tenantId: string) {
  const rows = await db
    .select()
    .from(kitchenStations)
    .where(and(eq(kitchenStations.tenantId, tenantId), isNull(kitchenStations.deletedAt)))
    .orderBy(asc(kitchenStations.sortOrder), asc(kitchenStations.id));
  return rows.map(toStationDto);
}

export async function getStation(db: Db, tenantId: string, id: string) {
  const row = await findLive(db, kitchenStations, tenantId, id);
  if (!row) throw new AppError('NOT_FOUND', 'Station not found');
  return toStationDto(row);
}

export async function createStation(db: Db, tenantId: string, body: CreateStationBody) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    const [row] = await tx
      .insert(kitchenStations)
      .values({
        id: body.id ?? newId(),
        tenantId,
        changeSeq,
        nameAr: body.nameAr,
        nameEn: body.nameEn,
        sortOrder: body.sortOrder,
      })
      .returning();
    if (!row) throw new AppError('INTERNAL');
    return toStationDto(row);
  });
}

export async function updateStation(db: Db, tenantId: string, id: string, body: UpdateStationBody) {
  return db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    const { version, ...fields } = body;
    const row = await patchVersioned(tx, kitchenStations, {
      tenantId,
      id,
      version,
      changeSeq,
      set: defined(fields),
      label: 'Station',
    });
    return toStationDto(row);
  });
}

export async function deleteStation(db: Db, tenantId: string, id: string) {
  await db.transaction(async (tx) => {
    const changeSeq = await nextChangeSeq(tx, tenantId);
    if (!(await findLive(tx, kitchenStations, tenantId, id)))
      throw new AppError('NOT_FOUND', 'Station not found');
    hasDependants({
      items: await countLive(tx, items, tenantId, eq(items.stationId, id)),
      devices: await countLive(
        tx,
        devices,
        tenantId,
        and(eq(devices.stationId, id), isNull(devices.revokedAt)),
      ),
    });
    await softDeleteOne(tx, kitchenStations, { tenantId, changeSeq, id, label: 'Station' });
  });
}
