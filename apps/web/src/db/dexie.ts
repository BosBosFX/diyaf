import Dexie, { type EntityTable, type Table } from 'dexie';
import type {
  AccessBlockedCode,
  AreaDto,
  BranchDto,
  CashMovementDto,
  DeviceDto,
  DeviceType,
  ItemModifierGroupDto,
  ModifierDto,
  ModifierGroupDto,
  InvoiceDto,
  OrderDto,
  OrderLineWithModifiers,
  PaymentDto,
  PullCategoryDto,
  PullEntities,
  PullItemDto,
  PullEntityKey,
  ShiftDto,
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
  /** sync/push.ts fallback lock (no navigator.locks). */
  pushLease: PushLease;
  /** ISO time of the last push that got a response. */
  lastPushedAt: string;
  /** Set once the M0 `diyaf-meta` database was copied in. */
  legacyMigrated: true;
  /**
   * M3 blind count (decision #90): the FIRST count revealed for the open shift. Written by
   * shiftRepo.previewClose, deleted by closeShift. Survives reloads so a recount after the reveal
   * always needs the manager PIN.
   */
  closeReveal: CloseReveal;
  /**
   * M14 (§20.4, #159): the server answered 403 TENANT_SUSPENDED / BRANCH_INACTIVE. Written and
   * cleared only by sync/access-blocked.ts; restored on boot so a reload while blocked shows the
   * gate offline. Not a schema change (meta is a key/value store).
   */
  accessBlocked: AccessBlockedMeta;
}

export interface AccessBlockedMeta {
  code: AccessBlockedCode;
  /** ISO time the block was first seen (device clock). */
  at: string;
}

export interface CloseReveal {
  shiftId: string;
  /** Halalas: the count entered before the expected cash was first shown. */
  firstCount: number;
  revealedAt: string;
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
  /** Failed push attempts (not_processed answers and transport errors). */
  attempts: number;
  lastError: { code: string; message: string } | null;
  /**
   * Times the server answered `not_processed` with this op at the head of the queue (a healthy
   * server choking on this op). At PUSH_POISON_LIMIT the op is parked in outboxFailed.
   */
  headFailures?: number;
}

export interface OutboxFailedRow extends OutboxRow {
  /** ISO time the op was parked. */
  failedAt: string;
}

/*
 * DEV rows (ARCHITECTURE §5.4.13): the shared DTOs, stored as-is (Dexie row = push payload = read
 * API shape, decision #43). Order line modifiers are embedded in the `orderLines` row. Only
 * this device's rows are ever stored here.
 */
export type LocalShift = ShiftDto;
export type LocalCashMovement = CashMovementDto;
export type LocalOrder = OrderDto;
export type LocalOrderLine = OrderLineWithModifiers;
export type LocalPayment = PaymentDto;
export type LocalInvoice = InvoiceDto;

/** Cross-tab push mutex used only where the Web Locks API is unavailable (insecure origins). */
export interface PushLease {
  owner: string;
  /** Epoch ms after which the lease may be taken over. */
  until: number;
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
  categories!: EntityTable<PullCategoryDto, 'id'>;
  items!: EntityTable<PullItemDto, 'id'>;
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
 * Stores that block a re-bind (decision #57): outbox ops must be pushed with the bound device's
 * token (push requires deviceId = auth.deviceId). Empty outboxes prove every DEV row is on the
 * server, so DEV rows alone never block; bindDevice clears them.
 */
export const BIND_BLOCKING_STORES = ['outbox', 'outboxFailed'] as const;

/** DEV stores: this device's own rows, cleared by a re-bind once the outboxes are empty. */
export const DEV_STORE_NAMES = [
  'shifts',
  'cashMovements',
  'orders',
  'orderLines',
  'payments',
  'invoices',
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
 * may belong to another branch), the previous binding's DEV rows (all on the server, since the
 * outboxes are empty) and ticketSeq, and stores the server's invoice chain for the new device
 * (no chain → the next invoice starts a fresh chain at counter 1 / DEFAULT_PIH).
 * Refuses (UnsyncedDataError, nothing written) while any outbox/outboxFailed row exists; this
 * also covers a revoked device whose binding was cleared but whose outbox was kept.
 */
export async function bindDevice(
  token: string,
  device: DeviceInfo,
  invoiceChain?: InvoiceChain,
): Promise<void> {
  const devTables = DEV_STORE_NAMES.map((n) => db.table(n));
  await db.transaction(
    'rw',
    [...db.refTables(), db.meta, ...BIND_BLOCKING_STORES, ...devTables],
    async () => {
      const counts = await blockingCounts();
      if (counts) throw new UnsyncedDataError(counts);
      await Promise.all([...db.refTables(), ...devTables].map((t) => t.clear()));
      await db.meta.bulkDelete([
        'pullCursor',
        'lastPulledAt',
        'ticketSeq',
        'invoiceChain',
        'lastPushedAt',
      ] as MetaKey[]);
      await db.meta.bulkPut([
        { key: 'deviceToken', value: token },
        { key: 'device', value: device },
        ...(invoiceChain ? [{ key: 'invoiceChain', value: invoiceChain }] : []),
      ]);
    },
  );
}

// ─────────────────────────────── reset this device (§14.6, #119) ───────────────────────────────

/** Thrown by assertCanResetDevice/resetDeviceData while a shift is open on this device. */
export class DeviceResetBlockedError extends Error {
  readonly code = 'OPEN_SHIFT';
  constructor(readonly shiftId: string) {
    super('A shift is open on this device; close it (Z report) before resetting the device');
    this.name = 'DeviceResetBlockedError';
  }
}

/** Every meta key survives a reset except these (all of them but `legacyMigrated`). */
const RESET_KEEP_META: readonly MetaKey[] = ['legacyMigrated'];

/** The guard shared by the pre-flight and the reset (must run inside a transaction over both stores). */
async function assertResettable(): Promise<void> {
  const counts = await blockingCounts();
  if (counts) throw new UnsyncedDataError(counts);
  const open = await db.shifts.where('status').equals('open').first();
  if (open) throw new DeviceResetBlockedError(open.id);
}

/** Read-only pre-flight with the same checks as resetDeviceData. Throws UnsyncedDataError | DeviceResetBlockedError. */
export async function assertCanResetDevice(): Promise<void> {
  await db.transaction('r', [...BIND_BLOCKING_STORES, db.shifts], assertResettable);
}

/**
 * One rw transaction over every store: throws UnsyncedDataError (outbox/outboxFailed non-empty) or
 * DeviceResetBlockedError (a shifts row with status 'open'), writing nothing. Otherwise clears every REF
 * store, every DEV store, outbox, outboxFailed, and every meta key except `legacyMigrated`
 * (deviceToken, device, pullCursor, lastPulledAt, invoiceChain, ticketSeq, pushLease, lastPushedAt, closeReveal).
 * Returns the binding that was removed (null if none).
 *
 * Safe for fiscal data: empty outboxes prove every invoice of this device is on the server (#57),
 * and the next binding starts a new device code, so its counter/PIH chain starts afresh (#67).
 */
export async function resetDeviceData(): Promise<{ device: DeviceInfo | null }> {
  return db.transaction('rw', db.tables, async () => {
    await assertResettable();
    const device = ((await db.meta.get('device'))?.value as DeviceInfo | undefined) ?? null;
    const metaKeys = (await db.meta.toCollection().primaryKeys()).filter(
      (k) => !RESET_KEEP_META.includes(k as MetaKey),
    );
    await Promise.all(db.tables.filter((t) => t.name !== 'meta').map((t) => t.clear()));
    await db.meta.bulkDelete(metaKeys);
    return { device };
  });
}
