import { classify, createAdapterFailure, toErrorInfo } from './errors';
import { defaultSleep, retryDelayMs } from './retry';
import type {
  AdapterCallContext,
  AdapterEvent,
  AiGateway,
  CreateAiGateway,
  GatewayErrorInfo,
  GatewayEvent,
  GatewayVerifyResult,
  ProviderAdapter,
  ProviderCredentials,
  TokenUsage,
} from './types';

const DEFAULTS = {
  retries: 2,
  firstByteTimeoutMs: 20_000,
  idleTimeoutMs: 30_000,
  totalTimeoutMs: 90_000,
  verifyTimeoutMs: 20_000,
};

type AbortKind = 'timeout' | 'cancelled';

/** Marker thrown by our own timers/abort so it is never confused with a provider error. */
class GatewayAbort extends Error {
  constructor(readonly kind: AbortKind) {
    super(kind);
  }
}

/**
 * In-process gateway (§21.1.3): credentials → adapter → retries/timeouts → exactly one terminal
 * event. Stateless per call; never logs keys, prompts or provider text.
 */
export const createAiGateway: CreateAiGateway = (opts): AiGateway => {
  const retries = opts.retries ?? DEFAULTS.retries;
  const firstByteMs = opts.firstByteTimeoutMs ?? DEFAULTS.firstByteTimeoutMs;
  const idleMs = opts.idleTimeoutMs ?? DEFAULTS.idleTimeoutMs;
  const totalMs = opts.totalTimeoutMs ?? DEFAULTS.totalTimeoutMs;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? defaultSleep;
  const random = opts.random ?? Math.random;
  const { registry, logger } = opts;

  /** Resolves credentials and the adapter, or a not_configured failure. */
  async function prepare(
    providerId: string,
  ): Promise<{ adapter: ProviderAdapter; credentials: ProviderCredentials } | GatewayErrorInfo> {
    let credentials: ProviderCredentials | null;
    try {
      credentials = await opts.credentials.resolve(providerId);
    } catch {
      return toErrorInfo(createAdapterFailure('not_configured').info);
    }
    if (!credentials) return toErrorInfo(createAdapterFailure('not_configured').info);
    const adapter = registry.get(credentials.adapter);
    if (!adapter || (adapter.info.needsKey && !credentials.apiKey))
      return toErrorInfo(createAdapterFailure('not_configured').info);
    return { adapter, credentials };
  }

  async function* stream(
    req: Parameters<AiGateway['stream']>[0],
    callOpts?: Parameters<AiGateway['stream']>[1],
  ): AsyncGenerator<GatewayEvent> {
    const t0 = now();
    const latency = () => Math.max(0, now() - t0);
    const caller = callOpts?.signal;
    // Overall abort: the caller's signal or the total timeout. Never retried.
    const overall = new AbortController();
    let overallKind: AbortKind | null = null;
    const abortOverall = (kind: AbortKind) => {
      if (overallKind === null) {
        overallKind = kind;
        overall.abort(new GatewayAbort(kind));
      }
    };
    const onCallerAbort = () => abortOverall('cancelled');
    if (caller?.aborted) abortOverall('cancelled');
    else caller?.addEventListener('abort', onCallerAbort, { once: true });
    const totalTimer = setTimeout(() => abortOverall('timeout'), totalMs);

    let attempts = 0;
    let started = false;
    try {
      const prep = await Promise.race([
        prepare(req.providerId),
        new Promise<'aborted'>((resolve) => {
          if (overall.signal.aborted) resolve('aborted');
          else overall.signal.addEventListener('abort', () => resolve('aborted'), { once: true });
        }),
      ]);
      if (prep === 'aborted') {
        yield failed(createAdapterFailure(overallKind ?? 'cancelled').info, null, latency(), 1);
        return;
      }
      if ('kind' in prep) {
        logger.warn(
          { providerId: req.providerId, requestId: req.requestId, kind: prep.kind },
          'ai.gateway.not_configured',
        );
        yield { type: 'failed', error: prep, usage: null, latencyMs: latency(), attempts: 1 };
        return;
      }
      const { adapter, credentials } = prep;

      for (;;) {
        attempts++;
        // Per-attempt abort: step timers abort only this attempt (so a first-byte timeout can be retried).
        const actl = new AbortController();
        let attemptKind: AbortKind | null = null;
        const abortAttempt = (kind: AbortKind) => {
          if (attemptKind === null) {
            attemptKind = kind;
            actl.abort(new GatewayAbort(kind));
          }
        };
        const onOverall = () => abortAttempt(overallKind ?? 'cancelled');
        if (overall.signal.aborted) onOverall();
        else overall.signal.addEventListener('abort', onOverall, { once: true });
        let stepTimer: ReturnType<typeof setTimeout> | undefined;
        const arm = (ms: number) => {
          clearTimeout(stepTimer);
          stepTimer = setTimeout(() => abortAttempt('timeout'), ms);
        };
        const aborted = new Promise<never>((_, reject) => {
          const fire = () => reject(new GatewayAbort(attemptKind ?? 'cancelled'));
          if (actl.signal.aborted) fire();
          else actl.signal.addEventListener('abort', fire, { once: true });
        });
        aborted.catch(() => undefined);
        const ctx: AdapterCallContext = { credentials, signal: actl.signal, logger };
        let iterator: AsyncIterator<AdapterEvent> | undefined;
        let failure: ReturnType<typeof classify> | null = null;
        try {
          arm(firstByteMs);
          iterator = adapter.stream(req, ctx)[Symbol.asyncIterator]();
          for (;;) {
            const r = await Promise.race([iterator.next(), aborted]);
            if (r.done) throw createAdapterFailure('unavailable'); // ended without a terminal event
            const ev = r.value;
            if (ev.type === 'text_delta' || ev.type === 'tool_call') {
              arm(idleMs);
              started = true;
              yield ev;
              continue;
            }
            clearTimeout(stepTimer);
            logger.info(
              {
                adapter: credentials.adapter,
                providerId: req.providerId,
                requestId: req.requestId,
                attempts,
                latencyMs: latency(),
                providerRequestId: ev.providerRequestId,
                inputTokens: ev.usage.inputTokens,
                cachedInputTokens: ev.usage.cachedInputTokens,
                outputTokens: ev.usage.outputTokens,
              },
              'ai.gateway.completed',
            );
            yield { ...ev, latencyMs: latency(), attempts };
            return;
          }
        } catch (e) {
          failure = e instanceof GatewayAbort ? createAdapterFailure(e.kind) : classify(e);
          // our own abort wins over whatever the SDK reported for it
          if (attemptKind !== null) failure = createAdapterFailure(attemptKind);
        } finally {
          clearTimeout(stepTimer);
          overall.signal.removeEventListener('abort', onOverall);
          if (!actl.signal.aborted) actl.abort(new GatewayAbort('cancelled'));
          if (iterator?.return) void Promise.resolve(iterator.return()).catch(() => undefined);
        }

        const info = failure.info;
        const canRetry = info.retryable && !started && attempts <= retries && overallKind === null;
        const delay = canRetry ? retryDelayMs(info, attempts, random) : null;
        logger.warn(
          {
            providerId: req.providerId,
            requestId: req.requestId,
            kind: info.kind,
            httpStatus: info.httpStatus,
            providerRequestId: info.providerRequestId,
            attempts,
            latencyMs: latency(),
            willRetry: delay !== null,
          },
          'ai.gateway.error',
        );
        if (delay === null) {
          yield failed(info, failure.usage, latency(), attempts);
          return;
        }
        await sleep(delay, overall.signal);
        if (overallKind !== null) {
          yield failed(createAdapterFailure(overallKind).info, null, latency(), attempts);
          return;
        }
      }
    } finally {
      clearTimeout(totalTimer);
      caller?.removeEventListener('abort', onCallerAbort);
      if (!overall.signal.aborted) overall.abort(new GatewayAbort('cancelled'));
    }
  }

  function failed(
    info: Parameters<typeof toErrorInfo>[0],
    usage: TokenUsage | null,
    latencyMs: number,
    attempts: number,
  ): GatewayEvent {
    return { type: 'failed', error: toErrorInfo(info), usage, latencyMs, attempts };
  }

  async function verify(
    input: Parameters<AiGateway['verify']>[0],
    callOpts?: Parameters<AiGateway['verify']>[1],
  ): Promise<GatewayVerifyResult> {
    const t0 = now();
    const latency = () => Math.max(0, now() - t0);
    const ctl = new AbortController();
    const onAbort = () => ctl.abort(new GatewayAbort('cancelled'));
    if (callOpts?.signal?.aborted) onAbort();
    else callOpts?.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(
      () => ctl.abort(new GatewayAbort('timeout')),
      DEFAULTS.verifyTimeoutMs,
    );
    try {
      const prepared = await prepare(input.providerId);
      if ('kind' in prepared) return { ok: false, error: prepared, latencyMs: latency() };
      const { adapter, credentials } = prepared;
      const ctx: AdapterCallContext = { credentials, signal: ctl.signal, logger };
      const aborted = new Promise<never>((_, reject) => {
        ctl.signal.addEventListener('abort', () => reject(ctl.signal.reason), { once: true });
      });
      aborted.catch(() => undefined);
      await Promise.race([adapter.verify(input.model, ctx), aborted]);
      return { ok: true, error: null, latencyMs: latency() };
    } catch (e) {
      const f = e instanceof GatewayAbort ? createAdapterFailure(e.kind) : classify(e);
      logger.warn(
        {
          providerId: input.providerId,
          kind: f.info.kind,
          httpStatus: f.info.httpStatus,
          latencyMs: latency(),
        },
        'ai.gateway.verify_failed',
      );
      return { ok: false, error: toErrorInfo(f.info), latencyMs: latency() };
    } finally {
      clearTimeout(timer);
      callOpts?.signal?.removeEventListener('abort', onAbort);
    }
  }

  return { stream, verify, adapters: () => registry.list() };
};
