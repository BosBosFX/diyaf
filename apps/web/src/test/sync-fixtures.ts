import type { PullResponse } from '@diyaf/shared';
import { db } from '../db/dexie';
import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { resetSyncStatus } from '../sync/status';
import { __resetPullForTests } from '../sync/pull';
import { __resetPushForTests } from '../sync/push';

export const TOKEN = 'dvt_test_token';
export const ids = {
  tenant: '01900000-0000-7000-8000-000000000001',
  branch: '01900000-0000-7000-8000-000000000002',
  device: '01900000-0000-7000-8000-000000000003',
  cashier: '01900000-0000-7000-8000-000000000004',
  kitchen: '01900000-0000-7000-8000-000000000005',
  station: '01900000-0000-7000-8000-000000000006',
  category: '01900000-0000-7000-8000-000000000007',
  item: '01900000-0000-7000-8000-000000000008',
  item2: '01900000-0000-7000-8000-000000000009',
  group: '01900000-0000-7000-8000-00000000000a',
  modifier: '01900000-0000-7000-8000-00000000000b',
  link: '01900000-0000-7000-8000-00000000000c',
  area: '01900000-0000-7000-8000-00000000000d',
  table: '01900000-0000-7000-8000-00000000000e',
};

export const emptyEntities = (): PullResponse['entities'] => ({
  tenant: [],
  branches: [],
  devices: [],
  users: [],
  stations: [],
  categories: [],
  items: [],
  modifierGroups: [],
  modifiers: [],
  itemModifierGroups: [],
  areas: [],
  tables: [],
});

export const item = (over: Partial<PullResponse['entities']['items'][number]> = {}) => ({
  id: ids.item,
  categoryId: ids.category,
  nameAr: 'شاورما',
  nameEn: 'Shawarma',
  descriptionAr: null,
  descriptionEn: null,
  price: 1500,
  vatRateBp: 1500,
  imageUrl: `/uploads/${ids.tenant}/shawarma.jpg`,
  stationId: ids.station,
  sku: null,
  sortOrder: 1,
  isActive: true,
  version: 1,
  ...over,
});

/** A full snapshot with one row per entity. `pinHash` lets PIN tests plug in a real hash. */
export function fullPull(opts: { cursor?: string; pinHash?: string | null } = {}): PullResponse {
  return {
    cursor: opts.cursor ?? 'v1:5',
    reset: true,
    serverTime: '2026-11-19T10:00:00.000Z',
    tombstones: {},
    entities: {
      tenant: [
        {
          id: ids.tenant,
          nameAr: 'مطعم ضياف',
          nameEn: 'Diyaf Restaurant',
          vatNumber: '300000000000003',
          crNumber: null,
          logoUrl: `/uploads/${ids.tenant}/logo.png`,
          receiptFooterAr: null,
          receiptFooterEn: null,
          timezone: 'Asia/Riyadh',
          currency: 'SAR',
          discountApprovalBp: 1000,
          version: 1,
        },
      ],
      branches: [
        {
          id: ids.branch,
          code: 'B01',
          nameAr: 'الفرع الرئيسي',
          nameEn: 'Main',
          street: null,
          buildingNo: null,
          district: null,
          city: 'Riyadh',
          postalCode: null,
          additionalNo: null,
          phone: null,
          isActive: true,
          version: 1,
        },
      ],
      devices: [
        {
          id: ids.device,
          branchId: ids.branch,
          code: 'P01',
          name: 'Cashier 1',
          type: 'pos',
          stationId: null,
          lastSeenAt: null,
          revokedAt: null,
          version: 1,
        },
      ],
      users: [
        {
          id: ids.cashier,
          branchId: ids.branch,
          nameAr: 'سارة',
          nameEn: 'Sara',
          role: 'cashier',
          pinHash:
            opts.pinHash === undefined
              ? '$2b$04$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva'
              : opts.pinHash,
          isActive: true,
          version: 1,
        },
      ],
      stations: [
        { id: ids.station, nameAr: 'المطبخ', nameEn: 'Kitchen', sortOrder: 0, version: 1 },
      ],
      categories: [
        {
          id: ids.category,
          nameAr: 'سندويتشات',
          nameEn: 'Sandwiches',
          color: null,
          imageUrl: `/uploads/${ids.tenant}/sandwiches.jpg`,
          sortOrder: 0,
          isActive: true,
          version: 1,
        },
      ],
      items: [item()],
      modifierGroups: [
        {
          id: ids.group,
          nameAr: 'إضافات',
          nameEn: 'Extras',
          selection: 'multi',
          minSelect: 0,
          maxSelect: 3,
          sortOrder: 0,
          version: 1,
        },
      ],
      modifiers: [
        {
          id: ids.modifier,
          groupId: ids.group,
          nameAr: 'جبن',
          nameEn: 'Cheese',
          priceDelta: 200,
          isDefault: false,
          isActive: true,
          sortOrder: 0,
          version: 1,
        },
      ],
      itemModifierGroups: [
        { id: ids.link, itemId: ids.item, groupId: ids.group, sortOrder: 0, version: 1 },
      ],
      areas: [
        {
          id: ids.area,
          branchId: ids.branch,
          nameAr: 'الصالة',
          nameEn: 'Hall',
          sortOrder: 0,
          version: 1,
        },
      ],
      tables: [
        {
          id: ids.table,
          branchId: ids.branch,
          areaId: ids.area,
          name: 'T1',
          capacity: 4,
          sortOrder: 0,
          isActive: true,
          version: 1,
        },
      ],
    },
  };
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** Wipe every store and in-memory state, then register the test device. */
export async function resetAll(opts: { register?: boolean } = {}): Promise<void> {
  __resetPullForTests();
  __resetPushForTests();
  await Promise.all(db.tables.map((t) => t.clear()));
  useAuthStore.getState().clear();
  useDeviceStore.setState({ deviceToken: null, info: null, loaded: true });
  resetSyncStatus();
  if (opts.register !== false) {
    await useDeviceStore
      .getState()
      .register(TOKEN, { id: ids.device, code: 'P01', name: 'Cashier 1', type: 'pos' });
  }
}

export async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const k of [
    'tenant',
    'branches',
    'devices',
    'users',
    'stations',
    'categories',
    'items',
    'modifierGroups',
    'modifiers',
    'itemModifierGroups',
    'areas',
    'tables',
  ]) {
    out[k] = await db.table(k).count();
  }
  return out;
}
