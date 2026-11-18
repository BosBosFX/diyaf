import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { branches, tenants } from './tenancy';

/** UUIDv7 primary key, generated in app code (no DB default). */
export function id() {
  return uuid().primaryKey();
}
export function tenantId() {
  return uuid()
    .notNull()
    .references((): AnyPgColumn => tenants.id);
}
export function branchId() {
  return uuid()
    .notNull()
    .references((): AnyPgColumn => branches.id);
}
export function ts() {
  return timestamp({ withTimezone: true, mode: 'date' });
}
export function createdAt() {
  return ts().notNull().defaultNow();
}
export function updatedAt() {
  return ts()
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
}
export function version() {
  return integer().notNull().default(1);
}
export function deletedAt() {
  return ts();
}
export function changeSeq() {
  return bigint({ mode: 'number' }).notNull();
}
/** Money in integer halalas. */
export function money() {
  return bigint({ mode: 'number' });
}
export function bool(def: boolean) {
  return boolean().notNull().default(def);
}

/** STD columns: id, tenant_id, created_at, updated_at, version, deleted_at. */
export function std() {
  return {
    id: id(),
    tenantId: tenantId(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    version: version(),
    deletedAt: deletedAt(),
  };
}
/** STD without deleted_at (invoice_counters, refresh_tokens style). */
export function stdNoDelete() {
  return {
    id: id(),
    tenantId: tenantId(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    version: version(),
  };
}

export const live = (t: { deletedAt: AnyPgColumn }): SQL => sql`${t.deletedAt} IS NULL`;

export function inCheck(name: string, col: AnyPgColumn, values: readonly string[]) {
  const list = sql.join(
    values.map((v) => sql`${sql.raw(`'${v}'`)}`),
    sql`, `,
  );
  return check(name, sql`${col} IN (${list})`);
}

/** REF tables: (tenant_id, change_seq) index for the sync pull. */
export function changeSeqIndex(
  table: string,
  t: { tenantId: AnyPgColumn; changeSeq: AnyPgColumn },
) {
  return index(`${table}_tenant_change_seq_idx`).on(t.tenantId, t.changeSeq);
}
