import Dexie, { type EntityTable } from 'dexie';

// Minimal, isolated store for M0.4. offline-sync-engineer replaces this with the
// full schema in M1.3 (keep the `meta` key/value contract: key 'deviceToken').
interface MetaRow {
  key: string;
  value: unknown;
}

class MetaDb extends Dexie {
  meta!: EntityTable<MetaRow, 'key'>;
  constructor() {
    super('diyaf-meta');
    this.version(1).stores({ meta: 'key' });
  }
}

const db = new MetaDb();

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
export async function delMeta(key: string): Promise<void> {
  await db.meta.delete(key);
}
