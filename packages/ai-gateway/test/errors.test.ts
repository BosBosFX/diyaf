import { describe, expect, it } from 'vitest';
import { classify, createAdapterFailure, FIXED_MESSAGES, isAdapterFailure } from '../src/errors';

const apiError = (
  status: number | undefined,
  extra: Record<string, unknown> = {},
  name = 'APIError',
) =>
  Object.assign(new Error('Incorrect API key provided: sk-proj-abc***xyz'), {
    name,
    status,
    ...extra,
  });

describe('classify', () => {
  it.each([
    [401, {}, 'auth'],
    [403, {}, 'permission'],
    [404, {}, 'model_not_found'],
    [429, {}, 'rate_limited'],
    [429, { code: 'insufficient_quota' }, 'quota_exhausted'],
    [400, {}, 'bad_request'],
    [400, { code: 'context_length_exceeded' }, 'context_too_long'],
    [422, {}, 'bad_request'],
    [500, {}, 'unavailable'],
    [503, {}, 'unavailable'],
    [529, {}, 'unavailable'],
  ] as const)('status %s %j → %s', (status, extra, kind) => {
    const f = classify(apiError(status, extra));
    expect(f.info.kind).toBe(kind);
    expect(f.info.httpStatus).toBe(status);
    expect(f.message).toBe(FIXED_MESSAGES[kind]);
    expect(f.message).not.toContain('sk-');
  });

  it('SDK class names, aborts and unknown values', () => {
    expect(classify(apiError(undefined, {}, 'APIConnectionError')).info).toMatchObject({
      kind: 'unavailable',
      retryable: true,
    });
    expect(classify(apiError(undefined, {}, 'APIConnectionTimeoutError')).info.kind).toBe(
      'timeout',
    );
    expect(classify(apiError(undefined, {}, 'APIUserAbortError')).info.kind).toBe('cancelled');
    expect(classify(Object.assign(new Error('x'), { name: 'AbortError' })).info.kind).toBe(
      'cancelled',
    );
    expect(classify('weird').info.kind).toBe('unknown');
    expect(classify(null).info.kind).toBe('unknown');
  });

  it('reads Retry-After (seconds) and retry-after-ms, and the request id', () => {
    const f = classify(
      apiError(429, { headers: new Headers({ 'retry-after': '3' }), requestID: 'req_abc' }),
    );
    expect(f.info).toMatchObject({
      kind: 'rate_limited',
      retryAfterMs: 3000,
      providerRequestId: 'req_abc',
    });
    expect(
      classify(apiError(429, { headers: new Headers({ 'retry-after-ms': '250' }) })).info
        .retryAfterMs,
    ).toBe(250);
    expect(
      classify(
        apiError(429, { headers: new Headers({ 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }) }),
      ).info.retryAfterMs,
    ).toBeNull();
  });

  it('is idempotent on AdapterFailure; retryable only for the three kinds', () => {
    const f = createAdapterFailure('timeout');
    expect(classify(f)).toBe(f);
    expect(isAdapterFailure(f)).toBe(true);
    expect(isAdapterFailure(new Error('x'))).toBe(false);
    for (const k of Object.keys(FIXED_MESSAGES) as (keyof typeof FIXED_MESSAGES)[])
      expect(createAdapterFailure(k).info.retryable).toBe(
        ['rate_limited', 'unavailable', 'timeout'].includes(k),
      );
  });
});
