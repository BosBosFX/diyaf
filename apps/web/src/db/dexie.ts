import Dexie, { type EntityTable, type Table } from 'dexie';
import type {
  AreaDto,
  BranchDto,
  CategoryDto,
  DeviceDto,
  DeviceType,
  ItemDto,
  ItemModifierGroupDto,
  ModifierDto,
  ModifierGroupDto,
  PullEntities,
  PullEntityKey,
  StaffDto,
  StationDto,
  TableDto,
  TenantDto,
} from '@diyaf/shared';

/*
 * Local database (ARCHITECTURE §5.3 "Dexie minimum requirements").
 *
 * REF stores mirror the `entities` keys of GET /sync/pull and are only written by sync/pull.ts.
 * DEV stores hold device-created transactional data (M2 fills them); `outbox` holds the push ops.
 *
 * Versioning rules (never lose unsynced data):
 *  - Never edit a released `version(n)` block. Add `version(n+1)` with the full new store map.
 *  - An upgrade() may reshape DEV/outbox rows but must never drop them. REF stores may be cleared
 *    (also clear meta.pullCursor in the same upgrade so the next pull is a full one).
 *  - Removing a DEV/outbox store requires a migration that moves its rows elsewhere first.
 */

export const DB_NAME = 'diyaf';
/** M0 throwaway database (`db/meta.ts`): one `meta` store of { key, value } rows. */
export const LEGACY_DB_NAME = 'diyaf-meta';

// ─────────────────────────────── row types ───────────────────────────────

export interface DeviceInfo {
  id: string;
  code: string;
  name: string;
  type: DeviceType;
}

export interface InvoiceChain {
  lastCounter: number;
  lastHash: string;
}

/** Ticket numbers are per device and reset per shift (orders.ticket_no). */
export interface TicketSeq {
  shiftId: string | null;
  last: number;
}

/** Typed meta keys. Values are stored as `{ key, value }` rows. */
export interface MetaMap {
  deviceToken: string;
  device: DeviceInfo;
  /** Opaque pull cursor ('v1:<seq>'); written only in the pull's apply transaction. */
  pullCursor: string;
  /** ISO time of the last applied pull (device clock). */
  lastPulledAt: string;
  invoiceChain: InvoiceChain;
  ticketSeq: TicketSeq;
  /** Set once the M0 `diyaf-meta` database was copied in. */
  legacyMigrated: true;
}
export type MetaKey = keyof MetaMap;

export interface MetaRow {
  key: string;
  value: unknown;
}

export type OutboxEntity = 'shift' | 'cash_movement' | 'order';

export interface OutboxRow {
  /** UUIDv7, so primary-key order = creation order (push order). */
  opId: string;
  entity: OutboxEntity;
  action: string;
  payload: unknown;
  /** ISO device clock when the op was created. */
  clientTs: string;
  attempts: number;
  lastError: { code: string; message: string } | null;
}

export interface OutboxFailedRow extends OutboxRow {
  /** ISO time the op was parked. */
  failedAt: string;
}

/*
 * DEV row shapes are owned by M2 (OrderDto, PaymentDto, InvoiceDto in @diyaf/shared). Only the
 * indexed fields are pinned here; M2 narrows these types without a schema change.
 */
interface DevRow {
  id: string;
  [field: string]: unknown;
}
export interface LocalShift extends DevRow {
  deviceId: string;
  status: 'open' | 'closed';
  businessDate: string;
}
export interface LocalCashMovement extends DevRow {
  shiftId: string;
}
export interface LocalOrder extends DevRow {
  shiftId: string;
  status: string;
  tableId: string | null;
  businessDate: string;
  ticketNo: number;
}
export interface LocalOrderLine extends DevRow {
  orderId: string;
  lineNo: number;
}
export interface LocalPayment extends DevRow {
  orderId: string;
  invoiceId: string;
  shiftId: string;
}
export interface LocalInvoice extends DevRow {
  orderId: string;
  shiftId: string;
  deviceId: string;
  counter: number;
  invoiceNumber: string;
  businessDate: string;
}

// ─────────────────────────────── schema ───────────────────────────────

/** REF stores, one per pull entity key (booleans such as isActive are not indexable in IDB). */
export const REF_SCHEMA: Record<PullEntityKey, string> = {
  tenant: 'id',
  branches: 'id',
  devices: 'id',
  users: 'id, branchId, role',
  stations: 'id',
  categories: 'id',
  items: 'id, categoryId, stationId, sku',
  modifierGroups: 'id',
  modifiers: 'id, groupId',
  itemModifierGroups: 'id, itemId, groupId',
  areas: 'id',
  tables: 'id, areaId',
};

const DEV_SCHEMA = {
  shifts: 'id, status, businessDate, deviceId',
  cashMovements: 'id, shiftId',
  orders: 'id, status, shiftId, tableId, businessDate, [shiftId+ticketNo]',
  orderLines: 'id, orderId, [orderId+lineNo]',
  payments: 'id, orderId, invoiceId, shiftId',
  // Unique (deviceId, counter) and invoiceNumber: a reused counter aborts the sale transaction.
  invoices: 'id, orderId, shiftId, businessDate, &[deviceId+counter], &invoiceNumber',
  outbox: 'opId, entity',
  outboxFailed: 'opId, entity, failedAt',
  meta: 'key',
};

export const REF_STORE_NAMES = Object.keys(REF_SCHEMA) as PullEntityKey[];

export class DiyafDb extends Dexie {
  // REF
  tenant!: EntityTable<TenantDto, 'id'>;
  branches!: EntityTable<BranchDto, 'id'>;
  devices!: EntityTable<DeviceDto, 'id'>;
  users!: EntityTable<StaffDto, 'id'>;
  stations!: EntityTable<StationDto, 'id'>;
  categories!: EntityTable<CategoryDto, 'id'>;
  items!: EntityTable<ItemDto, 'id'>;
  modifierGroups!: EntityTable<ModifierGroupDto, 'id'>;
  modifiers!: EntityTable<ModifierDto, 'id'>;
  itemModifierGroups!: EntityTable<ItemModifierGroupDto, 'id'>;
  areas!: EntityTable<AreaDto, 'id'>;
  // The `tables` store can't be a property (Dexie's own `db.tables` lists all stores): see diningTables.
  // DEV
  shifts!: EntityTable<LocalShift, 'id'>;
  cashMovements!: EntityTable<LocalCashMovement, 'id'>;
  orders!: EntityTable<LocalOrder, 'id'>;
  orderLines!: EntityTable<LocalOrderLine, 'id'>;
  payments!: EntityTable<LocalPayment, 'id'>;
  invoices!: EntityTable<LocalInvoice, 'id'>;
  outbox!: EntityTable<OutboxRow, 'opId'>;
  outboxFailed!: EntityTable<OutboxFailedRow, 'opId'>;
  meta!: EntityTable<MetaRow, 'key'>;

  constructor(name = DB_NAME, legacyName: string | null = LEGACY_DB_NAME) {
    super(name);
    this.version(1).stores({ ...REF_SCHEMA, ...DEV_SCHEMA });
    if (legacyName) {
      // Runs before any other query on every open; must stay cheap after the first time.
      this.on('ready', (vipDb) => migrateLegacyMeta(vipDb, legacyName), true);
    }
  }

  /** The REF store for dining tables (PullResponse key `tables`). */
  get diningTables(): EntityTable<TableDto, 'id'> {
    return this.table('tables');
  }

  /** Untyped access to a REF store by its pull key (used by the pull apply loop). */
  refTable<K extends PullEntityKey>(key: K): Table<PullEntities[K][number], string> {
    return this.table(key);
  }

  refTables(): Table[] {
    return REF_STORE_NAMES.map((k) => this.table(k));
  }
}

/**
 * Copy the M0 `diyaf-meta` rows (deviceToken, deviceInfo → device) into the new `meta` store, once.
 * Never overwrites a key that already exists in the new database. Crash-safe: the marker is
 * written in the same transaction as the copy, and a crash before it simply repeats the copy.
 */
async function migrateLegacyMeta(vipDb: Dexie, legacyName: string): Promise<void> {
  const meta = vipDb.table<MetaRow, string>('meta');
  if (await meta.get('legacyMigrated')) return;
  let rows: MetaRow[] = [];
  try {
    if (await Dexie.exists(legacyName)) {
      const old = new Dexie(legacyName);
      try {
        await old.open(); // dynamic mode: opens whatever schema is there, without upgrading
        if (old.tables.some((t) => t.name === 'meta')) {
          rows = await old.table<MetaRow, string>('meta').toArray();
        }
      } finally {
        old.close();
      }
    }
  } catch {
    // An unreadable legacy DB must never block the app; the device can be re-registered.
  }
  await vipDb.transaction('rw', meta, async () => {
    for (const row of rows) {
      const key = row.key === 'deviceInfo' ? 'device' : row.key;
      if ((await meta.get(key)) === undefined) await meta.put({ key, value: row.value });
    }
    await meta.put({ key: 'legacyMigrated', value: true });
  });
  if (rows.length) {
    // Fire and forget: a tab still running the old build would block (not fail) the delete.
    void Dexie.delete(legacyName).catch(() => undefined);
  }
}

export const db = new DiyafDb();

// ─────────────────────────────── meta helpers ───────────────────────────────

export async function getMeta<K extends MetaKey>(key: K): Promise<MetaMap[K] | undefined> {
  return (await db.meta.get(key))?.value as MetaMap[K] | undefined;
}
export async function setMeta<K extends MetaKey>(key: K, value: MetaMap[K]): Promise<void> {
  await db.meta.put({ key, value });
}
export async function delMeta(key: MetaKey): Promise<void> {
  await db.meta.delete(key);
}

/**
 * Forget the device's server binding: token, device info, cursor and every REF row (staff PIN
 * hashes included), atomically. DEV stores, the outbox and the invoice chain are kept: they may
 * hold unsynced fiscal data.
 */
export async function clearDeviceBinding(): Promise<void> {
  await db.transaction('rw', [...db.refTables(), db.meta], async () => {
    await Promise.all(db.refTables().map((t) => t.clear()));
    await db.meta.bulkDelete(['deviceToken', 'device', 'pullCursor', 'lastPulledAt'] as MetaKey[]);
  });
}

/**
 * Stores whose rows belong to the currently bound device and would be orphaned by a re-bind:
 * outbox ops must be pushed with that device's token (push requires deviceId = auth.deviceId),
 * and DEV rows carry its deviceId and invoice chain.
 * Until M2 defines a per-row "synced" marker, ANY row in these stores blocks a re-bind (the safe
 * choice: a fully synced device that must re-register is cleared via browser storage reset).
 */
export const BIND_BLOCKING_STORES = [
  'outbox',
  'outboxFailed',
  'invoices',
  'payments',
  'orders',
  'orderLines',
  'shifts',
  'cashMovements',
] as const;

/** Thrown by bindDevice/assertCanBindDevice when local data belongs to another device binding. */
export class UnsyncedDataError extends Error {
  readonly code = 'UNSYNCED_DATA';
  constructor(
    public readonly counts: Partial<Record<(typeof BIND_BLOCKING_STORES)[number], number>>,
  ) {
    super('This device has unsynced data; sync before re-registering');
    this.name = 'UnsyncedDataError';
  }
}

async function blockingCounts(): Promise<UnsyncedDataError['counts'] | null> {
  const counts: UnsyncedDataError['counts'] = {};
  let any = false;
  for (const name of BIND_BLOCKING_STORES) {
    const n = await db.table(name).count();
    if (n > 0) {
      counts[name] = n;
      any = true;
    }
  }
  return any ? counts : null;
}

/**
 * Pre-flight check for the registration screen, so the server device is not created when the
 * local bind would be refused. bindDevice re-checks atomically.
 */
export async function assertCanBindDevice(): Promise<void> {
  await db.transaction('r', [...BIND_BLOCKING_STORES], async () => {
    const counts = await blockingCounts();
    if (counts) throw new UnsyncedDataError(counts);
  });
}

/**
 * Bind this browser to a newly registered device. Clears REF data and the cursor (the new device
 * may belong to another branch) and stores the server's invoice chain for the new device.
 * Refuses (UnsyncedDataError, nothing written) while any BIND_BLOCKING_STORES row exists; this
 * also covers a revoked device whose binding was cleared but whose outbox/DEV rows were kept.
 */
export async function bindDevice(
  token: string,
  device: DeviceInfo,
  invoiceChain?: InvoiceChain,
): Promise<void> {
  await db.transaction('rw', [...db.refTables(), db.meta, ...BIND_BLOCKING_STORES], async () => {
    const counts = await blockingCounts();
    if (counts) throw new UnsyncedDataError(counts);
    await Promise.all(db.refTables().map((t) => t.clear()));
    await db.meta.bulkDelete(['pullCursor', 'lastPulledAt'] as MetaKey[]);
    await db.meta.bulkPut([
      { key: 'deviceToken', value: token },
      { key: 'device', value: device },
      ...(invoiceChain ? [{ key: 'invoiceChain', value: invoiceChain }] : []),
    ]);
  });
}
