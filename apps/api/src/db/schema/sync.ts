import { index, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, inCheck, ts } from './_common';
import { SYNC_OP_STATUSES } from './_enums';
import { devices, tenants } from './tenancy';

export const syncOps = pgTable(
  'sync_ops',
  {
    deviceId: uuid()
      .notNull()
      .references(() => devices.id),
    opId: uuid().notNull(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    entity: text().notNull(),
    action: text().notNull(),
    status: text().notNull(),
    errorCode: text(),
    result: jsonb(),
    clientTs: ts().notNull(),
    receivedAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.deviceId, t.opId] }),
    inCheck('sync_ops_status_check', t.status, SYNC_OP_STATUSES),
    index('sync_ops_tenant_received_idx').on(t.tenantId, t.receivedAt),
  ],
);
