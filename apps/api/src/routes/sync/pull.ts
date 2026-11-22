import {
  PULL_CURSOR_PREFIX,
  type PullEntities,
  type PullEntityKey,
  type PullResponse,
  type PullTombstones,
  type StaffDto,
} from '@diyaf/shared';
import { and, eq, gt, isNotNull, isNull, ne, or, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Db } from '../../db/client';
import {
  areas,
  branches,
  categories,
  devices,
  itemModifierGroups,
  items,
  kitchenStations,
  menuAvailability,
  modifierGroups,
  modifiers,
  tables,
  tenants,
  users,
} from '../../db/schema';
import type { RefTable } from '../../lib/crud';
import type { DeviceAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { toAreaDto } from '../areas/service';
import { toCategoryDto } from '../categories/service';
import { toDeviceDto } from '../devices/service';
import { toItemDto, toLinkDto } from '../items/service';
import { toModifierDto, toModifierGroupDto } from '../modifier-groups/service';
import { toBranchDto, toTenantDto } from '../settings/service';
import { toStationDto } from '../stations/service';
import { toTableDto } from '../tables/service';

const CURSOR_RE = new RegExp(`^${PULL_CURSOR_PREFIX}(\\d{1,15})$`);

/** `v1:<seq>` -> seq; absent, malformed or another prefix -> 0 (a full pull). */
export function parseCursor(cursor: string | undefined): number {
  const m = cursor ? CURSOR_RE.exec(cursor) : null;
  return m ? Number(m[1]) : 0;
}

export async function pull(
  db: Db,
  dev: DeviceAuth,
  cursor: string | undefined,
): Promise<PullResponse> {
  const since = parseCursor(cursor);
  return db.transaction(
    async (tx) => {
      const [t] = await tx
        .select({ seq: tenants.syncSeq })
        .from(tenants)
        .where(eq(tenants.id, dev.tenantId));
      if (!t) throw new AppError('UNAUTHENTICATED', 'Tenant not found');
      const upTo = t.seq;
      // since = 0 (first pull / unknown cursor) or a cursor from the future (DB re-seeded) -> snapshot.
      const reset = since === 0 || since > upTo;

      /** Live rows (changed since the cursor unless reset) and the ids soft-deleted since it. */
      async function fetch<T extends RefTable>(
        table: T,
        scope?: SQL,
        tombScope?: SQL | undefined,
      ): Promise<{ rows: T['$inferSelect'][]; tombs: string[] }> {
        const rows = (await tx
          .select()
          .from(table as PgTable)
          .where(
            and(
              eq(table.tenantId, dev.tenantId),
              isNull(table.deletedAt),
              reset ? undefined : gt(table.changeSeq, since),
              scope,
            ),
          )) as T['$inferSelect'][];
        if (reset) return { rows, tombs: [] };
        const dead = await tx
          .select({ id: table.id })
          .from(table as PgTable)
          .where(
            and(
              eq(table.tenantId, dev.tenantId),
              isNotNull(table.deletedAt),
              gt(table.changeSeq, since),
              tombScope === undefined ? scope : tombScope,
            ),
          );
        return { rows, tombs: dead.map((d) => d.id as string) };
      }

      const tombstones: PullTombstones = {};
      const addTombs = (key: PullEntityKey, ids: string[]) => {
        if (ids.length > 0) tombstones[key] = [...new Set([...(tombstones[key] ?? []), ...ids])];
      };

      // tenant: the row itself (it has no deleted_at tombstone).
      const [tenantRow] = await tx
        .select()
        .from(tenants)
        .where(and(eq(tenants.id, dev.tenantId), reset ? undefined : gt(tenants.changeSeq, since)));

      const branchesR = await fetch(branches, eq(branches.id, dev.branchId));
      const devicesR = await fetch(devices, eq(devices.id, dev.deviceId));

      const inBranch = or(isNull(users.branchId), eq(users.branchId, dev.branchId));
      const usersR = await fetch(users, inBranch, undefined);
      // Deleted users are listed whatever their branch (a moved-then-deleted user may be on the device).
      if (!reset) {
        const dead = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.tenantId, dev.tenantId),
              gt(users.changeSeq, since),
              or(
                isNotNull(users.deletedAt),
                and(isNotNull(users.branchId), ne(users.branchId, dev.branchId)),
              ),
            ),
          );
        usersR.tombs = dead.map((d) => d.id);
      }

      const stationsR = await fetch(kitchenStations);
      const categoriesR = await fetch(categories);
      const itemsR = await fetch(items);
      const groupsR = await fetch(modifierGroups);
      const modsR = await fetch(modifiers);
      const linksR = await fetch(itemModifierGroups);
      const areasR = await fetch(areas, eq(areas.branchId, dev.branchId));
      const tablesR = await fetch(tables, eq(tables.branchId, dev.branchId));

      // M13 (#147): the device branch's availability, in the same snapshot. Unavailable = a live
      // override row with is_available = false.
      const offRows = await tx
        .select({ itemId: menuAvailability.itemId, categoryId: menuAvailability.categoryId })
        .from(menuAvailability)
        .where(
          and(
            eq(menuAvailability.tenantId, dev.tenantId),
            eq(menuAvailability.branchId, dev.branchId),
            isNull(menuAvailability.deletedAt),
            eq(menuAvailability.isAvailable, false),
          ),
        );
      const offItems = new Set(offRows.flatMap((r) => (r.itemId ? [r.itemId] : [])));
      const offCategories = new Set(offRows.flatMap((r) => (r.categoryId ? [r.categoryId] : [])));

      const entities: PullEntities = {
        tenant: tenantRow ? [toTenantDto(tenantRow)] : [],
        branches: branchesR.rows.map(toBranchDto),
        devices: devicesR.rows.map(toDeviceDto),
        users: usersR.rows.map(toPullStaff),
        stations: stationsR.rows.map(toStationDto),
        categories: categoriesR.rows.map((r) => ({
          ...toCategoryDto(r),
          availableInBranch: !offCategories.has(r.id),
        })),
        items: itemsR.rows.map((r) => ({
          ...toItemDto(r),
          availableInBranch: !offItems.has(r.id),
        })),
        modifierGroups: groupsR.rows.map(toModifierGroupDto),
        modifiers: modsR.rows.map(toModifierDto),
        itemModifierGroups: linksR.rows.map(toLinkDto),
        areas: areasR.rows.map(toAreaDto),
        tables: tablesR.rows.map(toTableDto),
      };
      addTombs('branches', branchesR.tombs);
      addTombs('devices', devicesR.tombs);
      addTombs('users', usersR.tombs);
      addTombs('stations', stationsR.tombs);
      addTombs('categories', categoriesR.tombs);
      addTombs('items', itemsR.tombs);
      addTombs('modifierGroups', groupsR.tombs);
      addTombs('modifiers', modsR.tombs);
      addTombs('itemModifierGroups', linksR.tombs);
      addTombs('areas', areasR.tombs);
      addTombs('tables', tablesR.tombs);

      return {
        cursor: `${PULL_CURSOR_PREFIX}${upTo}`,
        reset,
        serverTime: new Date().toISOString(),
        entities,
        tombstones,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** Never email or passwordHash. */
function toPullStaff(r: typeof users.$inferSelect): StaffDto {
  return {
    id: r.id,
    branchId: r.branchId,
    nameAr: r.nameAr,
    nameEn: r.nameEn,
    role: r.role as StaffDto['role'],
    pinHash: r.pinHash,
    isActive: r.isActive,
    version: r.version,
  };
}
