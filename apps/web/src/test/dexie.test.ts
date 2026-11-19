import Dexie from 'dexie';
import { PULL_ENTITY_KEYS } from '@diyaf/shared';
import { DiyafDb, REF_SCHEMA, type LocalInvoice, type OutboxRow } from '../db/dexie';

let n = 0;
const names = () => {
  n++;
  return { name: `diyaf-t${n}`, legacy: `diyaf-meta-t${n}` };
};

/** Recreate the M0 database exactly as apps/web/src/db/meta.ts declared it. */
async function seedLegacy(name: string, rows: { key: string; value: unknown }[]) {
  const old = new Dexie(name);
  old.version(1).stores({ meta: 'key' });
  await old.table('meta').bulkPut(rows);
  old.close();
}

const metaValue = async (d: DiyafDb, key: string) => (await d.meta.get(key))?.value;

const outboxRow = (opId: string): OutboxRow => ({
  opId,
  entity: 'order',
  action: 'settle',
  payload: { orderId: 'o1' },
  clientTs: '2026-11-19T10:00:00.000Z',
  attempts: 0,
  lastError: null,
});

/** Only the indexed fields matter to these schema tests. */
const invoice = (id: string, counter: number): LocalInvoice =>
  ({
    id,
    orderId: `o-${id}`,
    shiftId: 's1',
    deviceId: 'd1',
    counter,
    invoiceNumber: `P01-${String(counter).padStart(6, '0')}`,
    businessDate: '2026-11-19',
  }) as unknown as LocalInvoice;

describe('Dexie schema', () => {
  it('has one REF store per pull entity key plus the DEV, outbox and meta stores', async () => {
    const { name } = names();
    const d = new DiyafDb(name, null);
    await d.open();
    const stores = d.tables.map((t) => t.name).sort();
    expect(Object.keys(REF_SCHEMA).sort()).toEqual([...PULL_ENTITY_KEYS].sort());
    expect(stores).toEqual(
      [
        ...PULL_ENTITY_KEYS,
        'shifts',
        'cashMovements',
        'orders',
        'orderLines',
        'payments',
        'invoices',
        'outbox',
        'outboxFailed',
        'meta',
      ].sort(),
    );
    expect(d.table('outbox').schema.primKey.name).toBe('opId');
    expect(d.table('items').schema.idxByName.categoryId).toBeDefined();
    expect(d.table('modifiers').schema.idxByName.groupId).toBeDefined();
    expect(d.table('itemModifierGroups').schema.idxByName.itemId).toBeDefined();
    expect(d.table('tables').schema.idxByName.areaId).toBeDefined();
    d.close();
  });

  it('migrates the M0 deviceToken (and deviceInfo → device) from diyaf-meta', async () => {
    const { name, legacy } = names();
    await seedLegacy(legacy, [
      { key: 'deviceToken', value: 'dvt_old' },
      { key: 'deviceInfo', value: { id: 'd1', code: 'P01', name: 'Till', type: 'pos' } },
    ]);
    const d = new DiyafDb(name, legacy);
    expect(await metaValue(d, 'deviceToken')).toBe('dvt_old');
    expect(await metaValue(d, 'device')).toEqual({
      id: 'd1',
      code: 'P01',
      name: 'Till',
      type: 'pos',
    });
    expect(await metaValue(d, 'deviceInfo')).toBeUndefined();
    d.close();
    await vi.waitFor(async () => expect(await Dexie.exists(legacy)).toBe(false));
  });

  it('migrates only once: a forgotten token is not resurrected on the next open', async () => {
    const { name, legacy } = names();
    await seedLegacy(legacy, [{ key: 'deviceToken', value: 'dvt_old' }]);
    const d = new DiyafDb(name, legacy);
    expect(await metaValue(d, 'deviceToken')).toBe('dvt_old');
    await d.meta.delete('deviceToken');
    d.close();
    // Even if the legacy DB is still around (e.g. its delete was blocked by an old tab)
    await seedLegacy(legacy, [{ key: 'deviceToken', value: 'dvt_old' }]);
    const again = new DiyafDb(name, legacy);
    expect(await metaValue(again, 'deviceToken')).toBeUndefined();
    again.close();
  });

  it('never overwrites a newer value with a legacy one', async () => {
    const { name, legacy } = names();
    const d = new DiyafDb(name, null);
    await d.meta.put({ key: 'deviceToken', value: 'dvt_new' });
    d.close();
    await seedLegacy(legacy, [{ key: 'deviceToken', value: 'dvt_old' }]);
    const again = new DiyafDb(name, legacy);
    expect(await metaValue(again, 'deviceToken')).toBe('dvt_new');
    again.close();
  });

  it('opens normally when there is no legacy database', async () => {
    const { name, legacy } = names();
    const d = new DiyafDb(name, legacy);
    expect(await metaValue(d, 'legacyMigrated')).toBe(true);
    expect(await Dexie.exists(legacy)).toBe(false);
    d.close();
  });

  it('rejects a reused invoice counter and rolls back the whole sale transaction', async () => {
    const { name } = names();
    const d = new DiyafDb(name, null);
    await d.invoices.add(invoice('i1', 1));
    await expect(
      d.transaction('rw', [d.invoices, d.outbox, d.meta], async () => {
        await d.outbox.add(outboxRow('01900000-0000-7000-8000-000000000001'));
        await d.meta.put({ key: 'invoiceChain', value: { lastCounter: 1, lastHash: 'x' } });
        await d.invoices.add({ ...invoice('i2', 1), invoiceNumber: 'P01-dup' });
      }),
    ).rejects.toThrow();
    expect(await d.outbox.count()).toBe(0);
    expect(await d.meta.get('invoiceChain')).toBeUndefined();
    expect(await d.invoices.count()).toBe(1);
    d.close();
  });

  it('a later schema version keeps unsynced outbox, DEV rows and meta', async () => {
    const { name } = names();
    const v1 = new DiyafDb(name, null);
    await v1.outbox.add(outboxRow('01900000-0000-7000-8000-000000000001'));
    await v1.invoices.add(invoice('i1', 1));
    await v1.meta.put({ key: 'invoiceChain', value: { lastCounter: 1, lastHash: 'h1' } });
    v1.close();

    // How a future M2 version would be declared: same stores + a new index, nothing dropped.
    class V2 extends DiyafDb {
      constructor() {
        super(name, null);
        this.version(2).stores({ outbox: 'opId, entity, attempts' });
      }
    }
    const v2 = new V2();
    await v2.open();
    expect(v2.verno).toBe(2);
    expect(await v2.outbox.count()).toBe(1);
    expect(await v2.invoices.count()).toBe(1);
    expect((await v2.meta.get('invoiceChain'))?.value).toEqual({ lastCounter: 1, lastHash: 'h1' });
    expect(await v2.outbox.where('attempts').equals(0).count()).toBe(1);
    v2.close();
  });
});
