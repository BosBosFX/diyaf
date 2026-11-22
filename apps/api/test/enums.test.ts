import * as shared from '@diyaf/shared';
import { describe, expect, it } from 'vitest';
import * as e from '../src/db/schema/_enums';

describe('schema enum lists mirror @diyaf/shared', () => {
  it.each([
    ['ROLES'],
    ['DEVICE_TYPES'],
    ['ORDER_TYPES'],
    ['ORDER_STATUSES'],
    ['KITCHEN_STATUSES'],
    ['PAYMENT_METHODS'],
    ['INVOICE_TYPES'],
    ['MODIFIER_SELECTIONS'],
    ['TENANT_STATUSES'],
    ['PLATFORM_AUDIT_ACTIONS'],
  ] as const)('%s', (name) => {
    expect([...e[name]]).toEqual([...shared[name]]);
  });
});
