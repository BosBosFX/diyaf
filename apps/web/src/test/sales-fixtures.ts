import bcrypt from 'bcryptjs';
import {
  DEFAULT_PIH,
  PULL_ENTITY_KEYS,
  newId,
  syncOpSchema,
  type OrderHeaderDraft,
  type OrderLineDraft,
  type StaffDto,
} from '@diyaf/shared';
import { db } from '../db/dexie';
import type { SaveOrderInput } from '../db/repos/sales';
import { toWireOp } from '../sync/outbox';
import { useDeviceStore } from '../stores/device-store';
import { TOKEN, fullPull, ids, resetAll } from './sync-fixtures';

export const MANAGER_PIN = '2468';
export const sales = {
  manager: '01900000-0000-7000-8000-000000000101',
  table2: '01900000-0000-7000-8000-000000000102',
};

let managerHash: string | null = null;

/** Reset everything, register the device with a fresh chain and load reference data. */
export async function seedSales(opts: { vatNumber?: string | null } = {}): Promise<void> {
  await resetAll({ register: false });
  await useDeviceStore
    .getState()
    .register(
      TOKEN,
      { id: ids.device, code: 'P01', name: 'Cashier 1', type: 'pos' },
      { lastCounter: 0, lastHash: DEFAULT_PIH },
    );
  const ref = fullPull();
  if (opts.vatNumber !== undefined) ref.entities.tenant[0]!.vatNumber = opts.vatNumber;
  managerHash ??= bcrypt.hashSync(MANAGER_PIN, 4);
  const manager: StaffDto = {
    id: sales.manager,
    branchId: ids.branch,
    nameAr: 'مدير',
    nameEn: 'Manager',
    role: 'manager',
    pinHash: managerHash,
    isActive: true,
    version: 1,
  };
  ref.entities.users.push(manager);
  ref.entities.tables.push({ ...ref.entities.tables[0]!, id: sales.table2, name: 'T2' });
  await db.transaction('rw', db.refTables(), async () => {
    for (const k of PULL_ENTITY_KEYS) await db.refTable(k).bulkPut(ref.entities[k] as never[]);
  });
}

export const header = (over: Partial<OrderHeaderDraft> = {}): OrderHeaderDraft => ({
  type: 'takeaway',
  tableId: null,
  guests: null,
  customerName: null,
  customerPhone: null,
  note: null,
  discountType: null,
  discountValue: null,
  discountReason: null,
  discountApprovedBy: null,
  ...over,
});

export const line = (over: Partial<OrderLineDraft> = {}): OrderLineDraft => ({
  id: newId(),
  lineNo: 1,
  itemId: ids.item,
  nameAr: 'شاورما',
  nameEn: 'Shawarma',
  stationId: ids.station,
  qty: 1,
  unitPrice: 1500,
  vatRateBp: 1500,
  discountType: null,
  discountValue: null,
  discountReason: null,
  note: null,
  kitchenStatus: 'pending',
  sentAt: null,
  preparingAt: null,
  readyAt: null,
  createdAt: new Date().toISOString(),
  modifiers: [],
  ...over,
});

export const draft = (over: Partial<SaveOrderInput> = {}): SaveOrderInput => ({
  orderId: newId(),
  expectedVersion: null,
  header: header(),
  lines: [line()],
  userId: ids.cashier,
  ...over,
});

/** Every outbox row must satisfy the server's strict per-op schema (what push will validate). */
export async function expectOutboxValid(): Promise<void> {
  const rows = await db.outbox.orderBy(':id').toArray();
  for (const r of rows) {
    const res = syncOpSchema.safeParse(toWireOp(r));
    if (!res.success) {
      throw new Error(`${r.entity}.${r.action} invalid: ${JSON.stringify(res.error.issues[0])}`);
    }
  }
}

export async function outboxActions(): Promise<string[]> {
  return (await db.outbox.orderBy(':id').toArray()).map((r) => `${r.entity}.${r.action}`);
}
