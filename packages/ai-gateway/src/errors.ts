import type {
  AdapterFailure as AdapterFailureShape,
  AiErrorKind,
  GatewayErrorInfo,
  TokenUsage,
} from './types';

/** FIXED English message per kind (#177). Never the provider's text: it may echo part of an API key. */
export const FIXED_MESSAGES: Record<AiErrorKind, string> = {
  auth: 'The provider rejected the credentials.',
  permission: 'The provider denied access to this model or feature.',
  rate_limited: 'The provider is rate limiting requests.',
  quota_exhausted: 'The provider account has no remaining quota.',
  unavailable: 'The provider is temporarily unavailable.',
  timeout: 'The provider did not answer in time.',
  content_filtered: 'The provider stopped the answer for safety reasons.',
  refusal: 'The model declined to answer.',
  context_too_long: 'The request is too long for the model.',
  bad_request: 'The provider rejected the request.',
  model_not_found: 'The model does not exist for these credentials.',
  not_configured: 'The AI provider is not configured.',
  cancelled: 'The request was cancelled.',
  unknown: 'The provider call failed.',
};

const RETRYABLE: ReadonlySet<AiErrorKind> = new Set(['rate_limited', 'unavailable', 'timeout']);
export const isRetryableKind = (kind: AiErrorKind): boolean => RETRYABLE.has(kind);

export class AdapterFailureError extends Error implements AdapterFailureShape {
  readonly name = 'AdapterFailure' as const;
  readonly info: AdapterFailureShape['info'];
  readonly usage: TokenUsage | null;
  constructor(info: AdapterFailureShape['info'], usage: TokenUsage | null = null) {
    super(FIXED_MESSAGES[info.kind]);
    this.info = info;
    this.usage = usage;
  }
}

export function createAdapterFailure(
  kind: AiErrorKind,
  extra: Partial<Omit<AdapterFailureShape['info'], 'kind'>> = {},
  usage: TokenUsage | null = null,
): AdapterFailureShape {
  return new AdapterFailureError(
    {
      kind,
      retryable: extra.retryable ?? isRetryableKind(kind),
      httpStatus: extra.httpStatus ?? null,
      providerRequestId: extra.providerRequestId ?? null,
      retryAfterMs: extra.retryAfterMs ?? null,
    },
    usage,
  );
}

export function isAdapterFailure(e: unknown): e is AdapterFailureShape {
  return (
    e instanceof Error &&
    e.name === 'AdapterFailure' &&
    typeof (e as { info?: { kind?: unknown } }).info?.kind === 'string'
  );
}

export function toErrorInfo(f: AdapterFailureShape['info']): GatewayErrorInfo {
  return { ...f, message: FIXED_MESSAGES[f.kind] };
}

/** Retry-After (seconds) or retry-after-ms from a Headers-like object; null when absent/unparseable. */
function retryAfterOf(headers: unknown): number | null {
  if (!headers || typeof headers !== 'object') return null;
  const get = (name: string): string | null => {
    const h = headers as { get?: (n: string) => string | null } & Record<string, unknown>;
    if (typeof h.get === 'function') return h.get(name);
    const v = h[name];
    return typeof v === 'string' ? v : null;
  };
  const ms = get('retry-after-ms');
  if (ms !== null && /^\d+(\.\d+)?$/.test(ms.trim())) return Math.round(Number(ms));
  const s = get('retry-after');
  if (s !== null && /^\d+(\.\d+)?$/.test(s.trim())) return Math.round(Number(s) * 1000);
  return null;
}

/**
 * Classifies anything thrown by an adapter or an SDK into a failure. Duck-typed (name, status,
 * code, headers, requestID), so the gateway needs no provider import. The provider's message is
 * never read.
 */
export function classify(e: unknown): AdapterFailureShape {
  if (isAdapterFailure(e)) return e;
  const err = (e ?? {}) as {
    name?: unknown;
    status?: unknown;
    code?: unknown;
    headers?: unknown;
    requestID?: unknown;
    request_id?: unknown;
  };
  const name = typeof err.name === 'string' ? err.name : '';
  const status = typeof err.status === 'number' ? err.status : null;
  const code = typeof err.code === 'string' ? err.code : '';
  const providerRequestId =
    typeof err.requestID === 'string'
      ? err.requestID
      : typeof err.request_id === 'string'
        ? err.request_id
        : null;
  const extra = { httpStatus: status, providerRequestId, retryAfterMs: retryAfterOf(err.headers) };

  if (name === 'AbortError' || name === 'APIUserAbortError')
    return createAdapterFailure('cancelled', extra);
  if (name === 'APIConnectionTimeoutError') return createAdapterFailure('timeout', extra);
  if (name === 'APIConnectionError') return createAdapterFailure('unavailable', extra);
  if (status === null) return createAdapterFailure('unknown', extra);
  if (status === 401) return createAdapterFailure('auth', extra);
  if (status === 403) return createAdapterFailure('permission', extra);
  if (status === 404) return createAdapterFailure('model_not_found', extra);
  if (status === 408) return createAdapterFailure('timeout', extra);
  if (status === 429)
    return createAdapterFailure(
      code === 'insufficient_quota' ? 'quota_exhausted' : 'rate_limited',
      extra,
    );
  if (status === 400 || status === 413 || status === 422)
    return createAdapterFailure(
      code === 'context_length_exceeded' || status === 413 ? 'context_too_long' : 'bad_request',
      extra,
    );
  if (status >= 500) return createAdapterFailure('unavailable', extra);
  return createAdapterFailure('unknown', extra);
}
