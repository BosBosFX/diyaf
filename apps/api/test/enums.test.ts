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
    // M16 (§21.6)
    ['PLATFORM_AUDIT_TARGET_TYPES'],
    ['AI_ADAPTERS'],
    ['AI_REASONING_EFFORTS'],
    ['AI_USAGE_KINDS'],
    ['AI_USAGE_OUTCOMES'],
    ['AI_INSIGHT_STATUSES'],
    ['AI_ERROR_KINDS'],
  ] as const)('%s', (name) => {
    expect([...e[name]]).toEqual([...shared[name]]);
  });
});

describe('gateway error kinds mirror AI_ERROR_KINDS', () => {
  it('AiErrorKind (ai-gateway FIXED_MESSAGES keys) equals AI_ERROR_KINDS', async () => {
    const { FIXED_MESSAGES } = await import('@diyaf/ai-gateway');
    expect(Object.keys(FIXED_MESSAGES).sort()).toEqual([...shared.AI_ERROR_KINDS].sort());
  });
});
